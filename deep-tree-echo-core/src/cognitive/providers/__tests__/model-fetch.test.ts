import * as http from 'http';
import type { AddressInfo } from 'net';
import { LLMService } from '../../LLMService';
import { modelFetch } from '../model-fetch';

type Reply = { status: number; headers?: Record<string, string> } | 'silence' | 'hang up';

let server: http.Server;
let url: string;
let replies: Reply[];
let requests: string[];

beforeEach(async () => {
  requests = [];
  server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (data) => (body += data));
    request.on('end', () => {
      requests.push(body);
      const reply = replies.shift() ?? { status: 200 };
      if (reply === 'silence') return;
      if (reply === 'hang up') return void request.socket.destroy();
      response.writeHead(reply.status, reply.headers);
      response.end(JSON.stringify({ choices: [{ message: { content: 'Hello' } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

const ask = (options = {}) =>
  modelFetch(url, { method: 'POST', body: 'question' }, { firstPauseMs: 5, ...options });

it.each<[string, Reply[]]>([
  ['busy', [{ status: 429 }, { status: 529 }]],
  ['broken', [{ status: 500 }, { status: 503 }]],
  ['gone for a moment', ['hang up', 'hang up']],
])('asks again when the server is %s', async (_, first) => {
  replies = first;
  expect((await ask()).status).toBe(200);
  expect(requests).toEqual(['question', 'question', 'question']);
});

it('gives up after two more attempts', async () => {
  replies = Array.from({ length: 5 }, () => ({ status: 503 }));
  expect((await ask()).status).toBe(503);
  expect(requests).toHaveLength(3);
});

it('fails when nobody ever answers', async () => {
  replies = ['hang up', 'hang up', 'hang up'];
  await expect(ask()).rejects.toThrow();
});

it.each([400, 401, 404])('does not repeat a request that is wrong (%i)', async (status) => {
  replies = [{ status }];
  expect((await ask()).status).toBe(status);
  expect(requests).toHaveLength(1);
});

it('waits for as long as the server asks, within reason', async () => {
  replies = [{ status: 429, headers: { 'retry-after': '1' } }];
  const start = Date.now();
  expect((await ask()).status).toBe(200);
  expect(Date.now() - start).toBeGreaterThanOrEqual(950);

  replies = [{ status: 429, headers: { 'retry-after': '3600' } }];
  expect((await ask()).status).toBe(429);
});

it('does not wait for ever', async () => {
  replies = ['silence'];
  await expect(ask({ timeoutMs: 50 })).rejects.toThrow('No answer from the model');
  expect(requests).toHaveLength(1);
});

it('spares people the apology when the model was only busy', async () => {
  replies = [{ status: 429, headers: { 'retry-after': '0' } }];
  const llm = new LLMService();
  llm.setConfig({ apiKey: 'key', apiEndpoint: url });
  expect(await llm.generateResponse('Hi')).toBe('Hello');
});
