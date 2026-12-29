/**
 * Runs the real orchestrator with every service on, against a stub language
 * model and a real IPC socket.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as net from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { configFromEnv } from '../config-from-env.js';
import { deltaChatConversation, emailConversation, ipcConversation } from '../conversation-id.js';
import { Orchestrator } from '../orchestrator.js';
import { thinkingPace } from '../thinking-pace.js';

let dir: string;
let model: http.Server;
let prompts: string[];
let busy: number;
let running: Orchestrator[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'dte-'));
  prompts = [];
  busy = 0;
  running = [];
  model = http.createServer((request, response) => {
    let body = '';
    request.on('data', (data) => (body += data));
    request.on('end', () => {
      if (busy-- > 0) return void response.writeHead(529, { 'Retry-After': '0' }).end();
      prompts.push(body);
      response.end(
        JSON.stringify({ choices: [{ message: { content: `reply ${prompts.length}` } }] })
      );
    });
  });
  await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
});

afterEach(async () => {
  await Promise.all(running.map((orchestrator) => orchestrator.stop()));
  model.close();
  rmSync(dir, { recursive: true, force: true });
});

async function start(env: Record<string, string> = {}): Promise<Orchestrator> {
  const orchestrator = new Orchestrator(
    configFromEnv({
      DEEP_TREE_ECHO_STATE_DIR: dir,
      DEEP_TREE_ECHO_LLM_ENDPOINT: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1/chat/completions`,
      IPC_SOCKET_PATH: join(dir, 'ipc.sock'),
      DEEP_TREE_ECHO_MILTER_SOCKET: join(dir, 'run', 'milter.sock'),
      LUCY_BASE_URL: 'http://127.0.0.1:1',
      WEBHOOK_PORT: '0',
      DEEP_TREE_ECHO_ENABLE_PERCEPTION: 'false',
      ...env,
    })
  );
  running.push(orchestrator);
  await orchestrator.start();
  return orchestrator;
}

function request(type: string, payload: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(join(dir, 'ipc.sock'));
    let reply = '';
    socket.on('error', reject);
    socket.on('data', (data) => {
      reply += data;
      if (reply.includes('\n')) {
        socket.end();
        resolve(JSON.parse(reply).payload);
      }
    });
    socket.write(JSON.stringify({ id: '1', type, payload, timestamp: 0 }) + '\n');
  });
}

describe('Orchestrator', () => {
  it('starts everything and keeps conversations apart, across restarts', async () => {
    const first = await start();
    expect(first.getDeltaChatInterface()?.isConnected()).toBe(true);
    expect(first.getDovecotInterface()?.isRunning()).toBe(true);

    const say = (message: string, chatId: number | string) =>
      request('cognitive_quick_process', { message, chatId });
    expect(await say('My secret is a teapot', 'ada')).toEqual({ response: 'reply 1' });
    await say('hello', 'bob');
    expect(prompts[1]).not.toContain('teapot');

    await first.stop();
    running = [];
    await start();
    await say('and?', 'ada');
    await say('and?', 'bob');
    expect(prompts[2]).toContain('teapot');
    expect(prompts[3]).not.toContain('teapot');
  });

  it.each(['BASIC', 'SYS6', 'MEMBRANE', 'CORESELF', 'DOVE9'])(
    'answers with the model in %s mode',
    async (mode) => {
      const orchestrator = await start({
        DEEP_TREE_ECHO_TIER_MODE: mode,
        DEEP_TREE_ECHO_LLM_API_KEY: 'k',
      });
      const ask = () => orchestrator.respond({ text: 'What is a teapot?', conversationId: 1 });
      expect(await ask()).toMatch(/^reply/);
      // It does not give up when the model is busy for a moment
      busy = 1;
      expect(await ask()).toMatch(/^reply/);
      expect(busy).toBeLessThan(1);
    }
  );

  it('answers through Dove9 from what this conversation said, and no other', async () => {
    const orchestrator = await start({ DEEP_TREE_ECHO_TIER_MODE: 'DOVE9' });
    const say = async (text: string, conversationId: number) => {
      prompts = [];
      expect(await orchestrator.respond({ text, conversationId })).toMatch(/reply/);
      expect(orchestrator.getDove9Integration()?.getMetrics()?.processedMessages).toBeGreaterThan(
        0
      );
      return prompts.join();
    };
    expect(await say('My secret is a teapot', 1)).toContain('teapot');
    expect(await say('hello', 2)).not.toContain('teapot');
    expect(await say('and?', 1)).toContain('teapot');
  });

  it('apologises when Dove9 fails', async () => {
    const orchestrator = await start({ DEEP_TREE_ECHO_TIER_MODE: 'DOVE9' });
    const system = orchestrator.getDove9Integration()!.getDove9System()!;
    const answer = orchestrator.respond({ text: 'hello', conversationId: 1 });
    system.once('mail_received', ({ process }: { process: { id: string } }) =>
      setImmediate(() => system.emit('process_failed', { processId: process.id, error: 'no' }))
    );
    expect(await answer).toMatch(/sorry/);
  });

  it('runs without a mail socket it cannot create', async () => {
    writeFileSync(join(dir, 'blocked'), '');
    const orchestrator = await start({
      DEEP_TREE_ECHO_MILTER_SOCKET: join(dir, 'blocked', 'milter.sock'),
    });
    expect(orchestrator.isRunning()).toBe(true);
    expect(orchestrator.getDovecotInterface()?.isRunning()).toBe(false);
  });

  it('stops what it started when a required service fails', async () => {
    writeFileSync(join(dir, 'ipc.sock'), 'not a socket');
    await expect(start()).rejects.toThrow('not a socket');
    expect(running[0].getDeltaChatInterface()?.isConnected()).toBe(false);
    expect(existsSync(join(dir, 'run', 'milter.sock'))).toBe(false);
    running = [];
  });
});

describe('conversation ids', () => {
  it('never coincide between people or channels', () => {
    const ids = [
      deltaChatConversation(1, 10),
      deltaChatConversation(2, 10),
      emailConversation('ada@example.org'),
      emailConversation('bob@example.org'),
      ipcConversation(10),
      ipcConversation('ada'),
      ipcConversation('bob'),
      ipcConversation(),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every(Number.isSafeInteger)).toBe(true);
    expect(emailConversation(' Ada@Example.org')).toBe(emailConversation('ada@example.org'));
  });
});

describe('thinkingPace', () => {
  it('allows one thought per interval, however many ask', () => {
    let now = 0;
    const pace = thinkingPace(1000, () => now);
    expect([pace(), pace(), pace()]).toEqual([true, false, false]);
    now = 1000;
    expect([pace(), pace()]).toEqual([true, false]);
  });
});
