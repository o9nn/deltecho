/**
 * What the live tests share: people with a Delta Chat core of their own, and a
 * stand-in for the language model that replies with what it was asked.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { startDeltaChat } = await import(
  createRequire(join(root, 'package.json')).resolve('@deltachat/stdio-rpc-server')
);

const { IMAP_PORT = '1143', SMTP_PORT = '1587' } = process.env;
const PLAIN = '3';
export const mailServer = {
  mail_server: '127.0.0.1',
  mail_port: IMAP_PORT,
  mail_security: PLAIN,
  send_server: '127.0.0.1',
  send_port: SMTP_PORT,
  send_security: PLAIN,
};
/** Tells the addresses of one test run from those of the last */
export const run = Date.now().toString(36);
export const bot = `echo-${run}@localhost.test`;
export const dir = mkdtempSync(join(tmpdir(), 'dte-live-'));
export const cleanups = [];

export function check(condition, message) {
  if (!condition) throw new Error(`FAILED: ${message}`);
  console.log(`  ok  ${message}`);
}

export async function waitFor(what, probe, timeout = 60_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await probe();
    if (result) return result;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/**
 * A model that replies with the user messages it was shown.
 *
 * Set LIVE_MODEL_URL to ask a real one instead, at an OpenAI-compatible
 * chat completions address that needs no key.
 */
export async function startModel() {
  if (process.env.LIVE_MODEL_URL) return process.env.LIVE_MODEL_URL;
  const server = http.createServer((request, response) => {
    // The desktop apps ask from a browser window
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', '*, Authorization');
    if (request.method === 'OPTIONS') return response.end();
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

export async function startCore(accounts) {
  const dc = await startDeltaChat(accounts, { muteStdErr: true });
  const { close } = dc;
  dc.close = () => {
    // It may still ask for the next event after its process is gone
    dc.transport.input.on('error', () => {});
    close();
  };
  return dc;
}

/** The app has no sign-in for a mail server without encryption, so do it here */
export async function createBotAccount(accounts) {
  const dc = await startCore(accounts);
  const account = await dc.rpc.addAccount();
  await dc.rpc.batchSetConfig(account, {
    addr: bot,
    mail_pw: 'test',
    displayname: 'Deep Tree Echo',
    bot: '1',
    ...mailServer,
  });
  await dc.rpc.configure(account);
  dc.close();
}

export async function startPerson(name) {
  const dc = await startCore(join(dir, name));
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

/** Whether a reply is what the model made of a text, and not an apology */
export function isAnswerTo(reply, text) {
  if (!process.env.LIVE_MODEL_URL) return reply.includes(text);
  console.log(`      "${text}" - "${reply.replace(/\s+/g, ' ')}"`);
  return reply.trim() !== '' && !/API|error|language model|not configured/i.test(reply);
}

/** Runs a test and cleans up after it, whether it passed or not */
export async function runTest(test) {
  try {
    await test();
    console.log('PASSED');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup();
    rmSync(dir, { recursive: true, force: true });
  }
}
