/**
 * Someone writes to Deep Tree Echo with Delta Chat, over a real mail server.
 *
 * Starts the daemon as it would run in production, plus a separate Delta Chat
 * core for each person, and checks what arrives. Only the language model is a
 * stand-in: it replies with what it was asked, so that the test can see it.
 *
 * Run it with tests/live-mail/run.sh, which provides the mail server.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { startDeltaChat } = await import(
  createRequire(join(root, 'package.json')).resolve('@deltachat/stdio-rpc-server')
);

const { IMAP_PORT = '1143', SMTP_PORT = '1587' } = process.env;
const PLAIN = '3';
const mailServer = {
  mail_server: '127.0.0.1',
  mail_port: IMAP_PORT,
  mail_security: PLAIN,
  send_server: '127.0.0.1',
  send_port: SMTP_PORT,
  send_security: PLAIN,
};
const run = Date.now().toString(36);
const bot = `echo-${run}@localhost.test`;
const dir = mkdtempSync(join(tmpdir(), 'dte-live-'));
const cleanups = [];

function check(condition, message) {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`  ok  ${message}`);
}

async function waitFor(what, probe, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await probe();
    if (result) return result;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** A model that replies with the user messages it was shown */
async function startModel() {
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (data) => (body += data));
    request.on('end', () => {
      const said = JSON.parse(body)
        .messages.filter(({ role }) => role === 'user')
        .map(({ content }) => content);
      const content = `I was told: ${said.join(' | ')}`;
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  cleanups.push(() => server.close());
  return `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
}

async function startDaemon(modelUrl) {
  const daemon = spawn(
    process.execPath,
    [join(root, 'deep-tree-echo-orchestrator/dist/bin/daemon.js')],
    {
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        NO_COLOR: 'true',
        DEEP_TREE_ECHO_STATE_DIR: join(dir, 'state'),
        DEEP_TREE_ECHO_LLM_ENDPOINT: modelUrl,
        DEEP_TREE_ECHO_MILTER_SOCKET: join(dir, 'milter.sock'),
        IPC_SOCKET_PATH: join(dir, 'ipc.sock'),
        WEBHOOK_PORT: '3199',
        DELTACHAT_EMAIL: bot,
        DELTACHAT_PASSWORD: 'test',
        DELTACHAT_SETTINGS: JSON.stringify(mailServer),
      },
    }
  );
  let log = '';
  daemon.stdout.on('data', (data) => (log += data));
  daemon.stderr.on('data', (data) => (log += data));
  const stop = async () => {
    if (daemon.exitCode !== null) return daemon.exitCode;
    const exited = new Promise((done) => daemon.once('exit', done));
    daemon.kill('SIGTERM');
    return exited;
  };
  cleanups.push(async () => {
    await stop();
    if (process.exitCode) console.error(log.slice(-6000));
  });
  await waitFor('the daemon', () => {
    if (daemon.exitCode !== null) throw new Error(`Daemon exited\n${log.slice(-3000)}`);
    return log.includes('Daemon running');
  });
  return { stop, log: () => log };
}

async function startPerson(name) {
  const dc = await startDeltaChat(join(dir, name), { muteStdErr: true });
  cleanups.push(() => dc.close());
  const account = await dc.rpc.addAccount();
  await dc.rpc.batchSetConfig(account, {
    addr: `${name}-${run}@localhost.test`,
    mail_pw: 'test',
    displayname: name,
    ...mailServer,
  });
  await dc.rpc.configure(account);
  const contact = await dc.rpc.createContact(account, bot, null);
  const chat = await dc.rpc.createChatByContactId(account, contact);

  return async function ask(text) {
    const seen = new Set(await dc.rpc.getMessageIds(account, chat, false, false));
    seen.add(await dc.rpc.miscSendTextMessage(account, chat, text));
    return waitFor(`a reply to ${name}`, async () => {
      for (const id of await dc.rpc.getMessageIds(account, chat, false, false)) {
        if (seen.has(id)) continue;
        const message = await dc.rpc.getMessage(account, id);
        if (!message.isInfo && message.fromId === contact) return message;
      }
    });
  };
}

try {
  const modelUrl = await startModel();
  console.log('First run');
  let daemon = await startDaemon(modelUrl);

  const ada = await startPerson('ada');
  const first = await ada('My cat is called Turing');
  check(first.text.includes('My cat is called Turing'), 'Ada gets a reply from the model');
  check(first.isBot, 'the reply is marked as automatic');

  const second = await ada('What did I just tell you?');
  check(second.text.includes('Turing'), 'the model is shown what Ada said before');
  check(second.showPadlock, 'the reply is end-to-end encrypted');

  const bob = await startPerson('bob');
  const other = await bob('What do you know about cats?');
  check(!other.text.includes('Turing'), 'Bob does not learn what Ada said');

  const help = await ada('/help');
  check(help.text.includes('/status'), 'commands are answered');

  check((await daemon.stop()) === 0, 'the daemon shuts down cleanly');

  console.log('After a restart');
  daemon = await startDaemon(modelUrl);
  const third = await ada('Do you remember?');
  check(third.text.includes('Turing'), 'the conversation continues');
  check(!daemon.log().includes(' ERROR '), 'nothing was logged as an error');
  console.log('PASSED');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  for (const cleanup of cleanups.reverse()) await cleanup();
  rmSync(dir, { recursive: true, force: true });
}
