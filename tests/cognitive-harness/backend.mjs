/**
 * The orchestrator behind the browser tests of the cognitive harness: the real
 * one, with its IPC socket, scheduler, webhook server, Dove9 and a Delta Chat
 * core. The page asks for things over HTTP, and they are done the way that a
 * desktop app, a webhook sender or a person would do them.
 *
 * Two things are stand-ins. The language model answers with what it was asked,
 * and checks that requests are what OpenAI and Claude accept. The mail account
 * has no server, so what is sent stays in the outbox. See tests/live-mail for
 * real mail.
 *
 * Needs `pnpm build`.
 */
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { startDeltaChat } = await import(
  createRequire(join(root, 'package.json')).resolve('@deltachat/stdio-rpc-server')
);
const { Orchestrator } = await import(
  join(root, 'deep-tree-echo-orchestrator/dist/orchestrator.js')
);
const { configFromEnv } = await import(
  join(root, 'deep-tree-echo-orchestrator/dist/config-from-env.js')
);

const ADDRESS = 'echo@harness.localhost';
/** Longer than any answer here takes */
const TIMEOUT_MS = 20_000;

async function readBody(request) {
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) body += chunk;
  return body;
}

const listen = (server) =>
  new Promise((done, failed) => {
    server.once('error', failed).listen(0, '127.0.0.1', () => done(server.address().port));
  });

// ── The language model ───────────────────────────────────────────────────────

/** What is wrong with a request, by the rules of the API it is for */
function problemsWith(path, headers, body) {
  const problems = [];
  const wrong = (condition, problem) => condition && problems.push(problem);
  const claude = path.endsWith('/messages');
  wrong(typeof body.model !== 'string' || !body.model, 'no model');
  wrong(!Number.isInteger(body.max_tokens) || body.max_tokens < 1, 'no max_tokens');
  wrong(!Array.isArray(body.messages) || !body.messages.length, 'no messages');
  const roles = claude ? ['user', 'assistant'] : ['system', 'user', 'assistant'];
  for (const { role, content } of body.messages ?? []) {
    wrong(!roles.includes(role), `role ${role}`);
    wrong(!content?.length, `empty ${role} message`);
  }
  if (claude) {
    wrong(!headers['anthropic-version'], 'no anthropic-version');
    wrong(!headers['x-api-key'], 'no x-api-key');
    // Current models reject these
    for (const name of ['temperature', 'top_p', 'top_k']) wrong(name in body, name);
  }
  return problems;
}

const FAILURES = { 'wrong-key': 401, 'busy-key': 429 };
/** A key that starts with this gets this many refusals before an answer */
const BUSY_AT_FIRST = /^busy-(\d+)-/;

function createModel() {
  /** The requests of this session, for tests to look at */
  const requests = [];
  const refused = new Map();
  const server = http.createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', '*, Authorization');
    if (request.method === 'OPTIONS') return response.end();
    const path = new URL(request.url, 'http://localhost').pathname;
    const key = request.headers['x-api-key'] ?? request.headers.authorization?.slice(7);
    if (FAILURES[key]) {
      response.statusCode = FAILURES[key];
      return response.end(JSON.stringify({ error: { message: key } }));
    }
    const refusals = Number(BUSY_AT_FIRST.exec(key)?.[1] ?? 0);
    if ((refused.get(key) ?? 0) < refusals) {
      refused.set(key, (refused.get(key) ?? 0) + 1);
      response.writeHead(529, { 'Retry-After': '0' });
      return response.end('{}');
    }
    if (path.endsWith('/models')) {
      return response.end(JSON.stringify({ data: [{ id: 'gpt-harness' }] }));
    }

    const body = JSON.parse(await readBody(request));
    const problems = problemsWith(path, request.headers, body);
    requests.push({ path, body, problems });
    if (requests.length > 200) requests.shift();
    if (problems.length) {
      response.statusCode = 400;
      return response.end(JSON.stringify({ error: { message: problems.join(', ') } }));
    }

    const text = `You said: ${body.messages.at(-1).content}`;
    const usage = { input: JSON.stringify(body.messages).length >> 2, output: text.length >> 2 };
    if (path.endsWith('/messages')) {
      return response.end(
        JSON.stringify({
          model: body.model,
          stop_reason: 'end_turn',
          // Current models start with their thoughts
          content: [
            { type: 'thinking', thinking: '' },
            { type: 'text', text },
          ],
          usage: { input_tokens: usage.input, output_tokens: usage.output },
        })
      );
    }
    if (body.stream) {
      response.setHeader('Content-Type', 'text/event-stream');
      for (const word of text.split(/(?<= )/)) {
        response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: word } }] })}\n\n`);
      }
      const last = { choices: [{ delta: {}, finish_reason: 'stop' }] };
      return response.end(`data: ${JSON.stringify(last)}\n\ndata: [DONE]\n\n`);
    }
    response.end(
      JSON.stringify({
        model: body.model,
        choices: [{ message: { content: text }, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: usage.input,
          completion_tokens: usage.output,
          total_tokens: usage.input + usage.output,
        },
      })
    );
  });
  return { server, requests };
}

// ── IPC, as a desktop app uses it ────────────────────────────────────────────

class IpcClient {
  #socket;
  #waiting = new Map();
  #events = [];
  #count = 0;

  constructor(path) {
    this.#socket = net.connect(path);
    let buffer = '';
    this.#socket.setEncoding('utf8').on('data', (data) => {
      const lines = (buffer + data).split('\n');
      buffer = lines.pop();
      for (const line of lines) this.#receive(JSON.parse(line));
    });
    this.ready = new Promise((done, failed) =>
      this.#socket.once('connect', done).once('error', failed)
    );
  }

  #receive({ id, type, payload }) {
    const waiting = this.#waiting.get(id);
    if (!waiting) return this.#events.push(payload);
    this.#waiting.delete(id);
    if (type === 'response_error') waiting.failed(new Error(payload.error));
    else waiting.done(payload);
  }

  get connected() {
    return this.#socket.readyState === 'open';
  }

  request(type, payload = {}) {
    const id = `harness-${++this.#count}`;
    return new Promise((done, failed) => {
      const timer = setTimeout(() => failed(new Error(`${type} timed out`)), TIMEOUT_MS);
      const settle = (with_) => (value) => {
        clearTimeout(timer);
        with_(value);
      };
      this.#waiting.set(id, { done: settle(done), failed: settle(failed) });
      this.#socket.write(JSON.stringify({ id, type, payload, timestamp: Date.now() }) + '\n');
    });
  }

  /** The next event for this client */
  async event() {
    const deadline = Date.now() + TIMEOUT_MS;
    while (!this.#events.length) {
      if (Date.now() > deadline) throw new Error('No event came');
      await new Promise((done) => setTimeout(done, 5));
    }
    return this.#events.shift();
  }

  close() {
    this.#socket.destroy();
  }
}

// ── The orchestrator ─────────────────────────────────────────────────────────

/** An account that can write messages, though it has no server to send them */
async function createAccount(accounts) {
  const dc = await startDeltaChat(accounts, { muteStdErr: true });
  const account = await dc.rpc.addAccount();
  await dc.rpc.batchSetConfig(account, {
    addr: ADDRESS,
    configured_addr: ADDRESS,
    mail_pw: 'none',
    configured_mail_pw: 'none',
    displayname: 'Deep Tree Echo',
    bot: '1',
    configured: '1',
  });
  const chats = [];
  for (const name of ['ada', 'bob']) {
    const contact = await dc.rpc.createContact(account, `${name}@harness.localhost`, name);
    chats.push(await dc.rpc.createChatByContactId(account, contact));
  }
  dc.transport.input.on('error', () => {});
  dc.close();
  return { account, chats };
}

export async function startBackend() {
  const dir = mkdtempSync(join(os.tmpdir(), 'dte-harness-'));
  const model = createModel();
  const modelUrl = `http://127.0.0.1:${await listen(model.server)}/v1`;
  const { account, chats } = await createAccount(join(dir, 'accounts'));

  const orchestrator = new Orchestrator(
    configFromEnv({
      DEEP_TREE_ECHO_STATE_DIR: dir,
      DELTACHAT_DATA_DIR: join(dir, 'accounts'),
      DEEP_TREE_ECHO_LLM_ENDPOINT: `${modelUrl}/chat/completions`,
      DEEP_TREE_ECHO_TIER_MODE: 'BASIC',
      DEEP_TREE_ECHO_MILTER_SOCKET: join(dir, 'milter.sock'),
      DEEP_TREE_ECHO_ENABLE_PERCEPTION: 'false',
      DEEP_TREE_ECHO_THINKING_INTERVAL_MS: '3600000',
      IPC_SOCKET_PATH: join(dir, 'ipc.sock'),
      LUCY_BASE_URL: 'http://127.0.0.1:1',
      WEBHOOK_PORT: '0',
    })
  );
  await orchestrator.start();
  const { ipcServer, scheduler, webhookServer } = orchestrator;
  const deltachat = orchestrator.getDeltaChatInterface();

  const ipc = new IpcClient(join(dir, 'ipc.sock'));
  await ipc.ready;
  ipcServer.registerHandler('test-channel', async ({ data }) => data);
  ipcServer.registerHandler('test-invoke', async ({ data }) => data);

  const webhooks = [];
  webhookServer.registerEndpoint({
    name: 'Harness',
    path: '/harness',
    eventTypes: [],
    secret: 'harness-secret',
    handler: async (body) => {
      webhooks.push(body);
      return { handled: true };
    },
  });
  const webhookUrl = `http://127.0.0.1:${webhookServer.server.address().port}`;

  const timed = async (work) => {
    const start = performance.now();
    await work();
    return performance.now() - start;
  };

  /** What the page may ask for */
  const methods = {
    modelUrl: () => modelUrl,
    modelRequests: (containing) =>
      model.requests.filter(({ body }) => JSON.stringify(body).includes(containing)),

    async getConnectionStatus() {
      const latency = await timed(() => ipc.request('ping'));
      return { connected: ipc.connected && orchestrator.isRunning(), latency };
    },
    getSchedulerStatus: () => ({
      active: scheduler.isRunning(),
      pendingTasks: scheduler.getAllTasks().filter(({ status }) => status === 'pending').length,
    }),
    scheduleTask(name, cron) {
      const taskId = scheduler.scheduleTask(name, cron, async () => {});
      return { scheduled: scheduler.getTask(taskId)?.nextRun > Date.now(), taskId };
    },
    listTasks: () =>
      scheduler.getAllTasks().map(({ id, name, cronExpression }) => ({
        id,
        name,
        cron: cronExpression ?? '',
      })),
    cancelTask: (taskId) => ({ cancelled: scheduler.cancelTask(taskId) }),
    async dispatchWebhook(event, payload) {
      const body = JSON.stringify({ event, payload });
      const send = (secret) =>
        fetch(`${webhookUrl}/harness`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Webhook-Signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`,
          },
          body,
        });
      const forged = await send('a guess');
      const response = await send('harness-secret');
      return {
        received: response.ok && forged.status === 401,
        handled: webhooks.at(-1)?.event === event,
      };
    },
    async sendMessage(chat, text) {
      const chatId = chats[chat - 1] ?? chat;
      try {
        const messageId = await deltachat.sendMessage(account, chatId, text);
        const stored = await deltachat.getMessage(account, messageId);
        return { sent: stored.text === text && stored.chatId === chatId, messageId };
      } catch {
        // The core refuses chats that do not exist
        return { sent: false, messageId: 0 };
      }
    },
    async getAccountInfo() {
      const [{ id }] = await deltachat.getAllAccounts();
      return deltachat.getAccountInfo(id);
    },
    respond: (text, conversationId) => orchestrator.respond({ text, conversationId }),

    ipcRequest: (type, payload) => ipc.request(type, payload),
    async ipcEvent(eventType, payload) {
      await ipc.request('subscribe', { eventType });
      ipcServer.broadcast(eventType, payload);
      return ipc.event();
    },
    async ipcLatency(count) {
      const times = [];
      for (let i = 0; i < count; i++) times.push(await timed(() => ipc.request('ping')));
      return times;
    },
    ipcThroughput: (count) =>
      timed(() => Promise.all(Array.from({ length: count }, () => ipc.request('ping')))),

    async systemInfo() {
      const { deltachat_core_version: version } = await deltachat.getSystemInfo();
      return { platform: os.platform(), arch: os.arch(), version };
    },
    async nativeModules() {
      const names = ['node:crypto', 'node:fs', 'node:sqlite'];
      const present = await Promise.all(
        names.map((name) =>
          import(name).then(
            () => true,
            () => false
          )
        )
      );
      return names.filter((_, i) => present[i]).map((name) => name.slice(5));
    },
  };

  return {
    /** Answers a POST with `{ method, params }` */
    async handle(request, response) {
      response.setHeader('Content-Type', 'application/json');
      try {
        const { method, params = [] } = JSON.parse(await readBody(request));
        if (!Object.hasOwn(methods, method)) throw new Error(`No method ${method}`);
        const result = await methods[method](...params);
        response.end(JSON.stringify({ result: result ?? null }));
      } catch (error) {
        response.end(JSON.stringify({ error: error.message }));
      }
    },
    async stop() {
      ipc.close();
      await orchestrator.stop();
      model.server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
