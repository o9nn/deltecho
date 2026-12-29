/**
 * The orchestrator and its services, used from outside the way a desktop app, a
 * mail server or a webhook would. Only the language model is a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFromEnv } from '../../src/config-from-env.js';
import { IPCMessageType, IPCServer } from '../../src/ipc/server.js';
import { Orchestrator } from '../../src/orchestrator.js';
import { TaskScheduler, TaskStatus } from '../../src/scheduler/task-scheduler.js';

let dir: string;
const cleanups: Array<() => unknown> = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dte-e2e-'));
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  rmSync(dir, { recursive: true, force: true });
});

async function waitFor(condition: () => boolean, timeout = 5000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Sends lines to a socket and collects what comes back */
async function talk(path: string) {
  const socket = net.connect(path);
  let received = '';
  socket.setEncoding('utf8').on('data', (data) => (received += data));
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('error', reject));
  cleanups.push(() => socket.destroy());
  return { send: (text: string) => socket.write(text), received: () => received };
}

describe('Orchestrator', () => {
  let prompts: string[];
  let environment: Record<string, string>;

  beforeEach(async () => {
    prompts = [];
    const model = http.createServer((request, response) => {
      let body = '';
      request.on('data', (data) => (body += data));
      request.on('end', () => {
        prompts.push(body);
        response.end(JSON.stringify({ choices: [{ message: { content: 'A reply' } }] }));
      });
    });
    await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => model.close());

    environment = {
      DEEP_TREE_ECHO_STATE_DIR: dir,
      DEEP_TREE_ECHO_LLM_ENDPOINT: `http://127.0.0.1:${(model.address() as AddressInfo).port}/`,
      DEEP_TREE_ECHO_LMTP_SOCKET: join(dir, 'lmtp.sock'),
      DEEP_TREE_ECHO_MILTER_SOCKET: join(dir, 'milter.sock'),
      IPC_SOCKET_PATH: join(dir, 'ipc.sock'),
      LUCY_BASE_URL: 'http://127.0.0.1:1',
      WEBHOOK_PORT: '38917',
      DEEP_TREE_ECHO_ENABLE_PERCEPTION: 'false',
    };
  });

  async function start(more: Record<string, string> = {}): Promise<Orchestrator> {
    const orchestrator = new Orchestrator(configFromEnv({ ...environment, ...more }));
    cleanups.push(() => orchestrator.stop());
    await orchestrator.start();
    return orchestrator;
  }

  it('starts its services and stops them again', async () => {
    const orchestrator = await start();
    expect(orchestrator.isRunning()).toBe(true);
    expect(orchestrator.getDeltaChatInterface()?.isConnected()).toBe(true);
    expect(orchestrator.getDovecotInterface()?.isRunning()).toBe(true);
    expect(orchestrator.getDove9Integration()?.isRunning()).toBe(true);
    expect((await fetch('http://127.0.0.1:38917/health')).status).toBe(200);

    await orchestrator.stop();
    expect(orchestrator.isRunning()).toBe(false);
    expect(orchestrator.getDeltaChatInterface()?.isConnected()).toBe(false);
    await expect(fetch('http://127.0.0.1:38917/health')).rejects.toThrow();
    await expect(talk(join(dir, 'ipc.sock'))).rejects.toThrow();
  });

  it('answers while the triadic loop of Dove9 runs', async () => {
    const orchestrator = await start();
    const step = () =>
      orchestrator.getDove9Integration()?.getCognitiveState()?.triadic?.currentStep;
    const first = step();
    await waitFor(() => step() !== first);

    expect(await orchestrator.respond({ text: 'Hello', conversationId: 1 })).toBe('A reply');
    expect(prompts.join()).toContain('Hello');
  });

  it('reads mail that a mail server delivers', async () => {
    await start();
    const lmtp = await talk(join(dir, 'lmtp.sock'));
    const steps: Array<[RegExp, string]> = [
      [/^220/m, 'LHLO example.org'],
      [/^250 /m, 'MAIL FROM:<ada@example.org>'],
      [/(^250 [^]*){2}/m, 'RCPT TO:<echo@localhost>'],
      [/(^250 [^]*){3}/m, 'DATA'],
      [/^354/m, 'From: ada@example.org\r\nSubject: Teapots\r\n\r\nDo you like tea?\r\n.'],
    ];
    for (const [expected, reply] of steps) {
      await waitFor(() => expected.test(lmtp.received()));
      lmtp.send(`${reply}\r\n`);
    }
    await waitFor(() => prompts.some((prompt) => prompt.includes('Do you like tea?')));
    expect(prompts.join()).toContain('Teapots');
  });
});

describe('IPC', () => {
  const path = () => join(dir, 'ipc.sock');

  it('answers each of many clients with its own reply', async () => {
    const server = new IPCServer({ socketPath: path(), maxConnections: 20 });
    server.registerHandler(IPCMessageType.REQUEST_COGNITIVE, async ({ delay, text }) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return `You said ${text}`;
    });
    cleanups.push(() => server.stop());
    await server.start();

    const clients = await Promise.all(Array.from({ length: 20 }, () => talk(path())));
    clients.forEach(({ send }, i) =>
      send(
        JSON.stringify({
          id: `request-${i}`,
          type: IPCMessageType.REQUEST_COGNITIVE,
          payload: { delay: (20 - i) * 2, text: i },
          timestamp: Date.now(),
        }) + '\n'
      )
    );
    await waitFor(() => clients.every(({ received }) => received().includes('\n')));

    clients.forEach(({ received }, i) => {
      const reply = JSON.parse(received());
      expect(reply.id).toBe(`request-${i}`);
      expect(JSON.stringify(reply.payload)).toContain(`You said ${i}"`);
    });
  });

  it('turns away clients beyond the limit, and still stops at once', async () => {
    const server = new IPCServer({ socketPath: path(), maxConnections: 1 });
    await server.start();
    const connect = () => {
      // Keeps its own side open when the server hangs up
      const socket = net.connect({ path: path(), allowHalfOpen: true });
      cleanups.push(() => socket.destroy());
      socket.on('error', () => {}).write('something');
      return new Promise((resolve) => socket.resume().once('connect', () => resolve(socket)));
    };
    await connect();
    await connect();
    await waitFor(() => server.getClientCount() === 1);

    const start = Date.now();
    await server.stop();
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('survives nonsense', async () => {
    const server = new IPCServer({ socketPath: path() });
    cleanups.push(() => server.stop());
    await server.start();
    const client = await talk(path());

    client.send('not json\n');
    await waitFor(() => client.received().includes('Invalid JSON'));
    client.send(JSON.stringify({ id: 'p', type: IPCMessageType.PING, timestamp: 0 }) + '\n');
    await waitFor(() => client.received().includes('"id":"p"'));
  });
});

describe('Scheduler', () => {
  let scheduler: TaskScheduler;

  beforeEach(async () => {
    scheduler = new TaskScheduler({ checkInterval: 10 });
    cleanups.push(() => scheduler.stop());
    await scheduler.start();
  });

  it('runs a task again and again until it is cancelled', async () => {
    let runs = 0;
    const id = scheduler.scheduleInterval('count', 20, async () => {
      runs++;
    });
    await waitFor(() => runs >= 3);

    expect(scheduler.cancelTask(id)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const runsWhenCancelled = runs;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(runs).toBe(runsWhenCancelled);
  });

  it('plans the next run from a cron expression', () => {
    const id = scheduler.scheduleTask('midnight', '0 0 0 * * *', async () => {});
    const next = new Date(scheduler.getTask(id)!.nextRun!);
    expect([next.getHours(), next.getMinutes(), next.getSeconds()]).toEqual([0, 0, 0]);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(next.getTime() - Date.now()).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
  });

  it('goes on after a task that fails', async () => {
    const broken = scheduler.scheduleInterval('broken', 10, async () => {
      throw new Error('No luck');
    });
    let ran = false;
    scheduler.scheduleOnce('healthy', 20, async () => {
      ran = true;
    });
    await waitFor(() => ran && scheduler.getTask(broken)!.errorCount > 0);
    expect(scheduler.getTask(broken)).toMatchObject({
      lastError: 'No luck',
      status: TaskStatus.FAILED,
    });
  });
});
