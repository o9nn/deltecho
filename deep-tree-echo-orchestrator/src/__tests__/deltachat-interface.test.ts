/**
 * Runs against the real deltachat-rpc-server, because a mock of its protocol is
 * how calls to methods that do not exist went unnoticed. No network is used.
 */
import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, rmSync } from 'fs';
import * as net from 'net';
import { tmpdir } from 'os';
import { join } from 'path';
import { once } from 'events';
import { DeltaChatInterface } from '../deltachat-interface/index.js';

describe('DeltaChatInterface with a real RPC server', () => {
  let dir: string;
  let dc: DeltaChatInterface;

  // The interface has no use for creating accounts except when logging in
  const rpc = (method: string, params: unknown[] = []) => (dc as any).call(method, params);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'dc-'));
    dc = new DeltaChatInterface({ accountsPath: join(dir, 'nested', 'accounts') });
  });

  afterEach(async () => {
    await dc.disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it('connects, reports the core version and disconnects', async () => {
    const connected = once(dc, 'connected');
    await dc.connect();
    await connected;
    expect(dc.isConnected()).toBe(true);
    expect((await dc.getSystemInfo()).deltachat_core_version).toMatch(/^v\d/);
    await dc.disconnect();
    expect(dc.isConnected()).toBe(false);
  });

  it('receives events and labels them with their account', async () => {
    await dc.connect();
    const received = once(dc, 'event');
    const accountId = await rpc('add_account');
    const [event] = await received;
    expect(event).toMatchObject({ accountId, kind: 'Info' });
  });

  it('supports every chat, contact and message call it exposes', async () => {
    await dc.connect();
    const account = await rpc('add_account');
    expect(await dc.getAllAccounts()).toEqual([
      { id: account, configured: false, displayName: undefined, email: undefined },
    ]);
    await dc.selectAccount(account);

    const contact = await dc.createContact(account, 'alice@example.org', 'Alice');
    expect(await dc.lookupContactByEmail(account, 'alice@example.org')).toBe(contact);
    expect(await dc.getContact(account, contact)).toMatchObject({
      address: 'alice@example.org',
      displayName: 'Alice',
    });

    const chat = await dc.findOrCreateChatForEmail(account, 'alice@example.org');
    expect(await dc.getChat(account, chat)).toMatchObject({ id: chat, chatType: 'Single' });

    const group = await dc.createGroupChat(account, 'Friends');
    await dc.addContactToChat(account, group, contact);
    expect((await dc.getChat(account, group)).chatType).toBe('Group');
    expect((await dc.getAllChats(account)).map((c) => c.id)).toEqual(
      expect.arrayContaining([chat, group])
    );
    expect(Array.isArray(await dc.getMessages(account, chat))).toBe(true);
    await dc.markSeenMessages(account, []);

    // Sending needs a logged-in account, so the core must reject it for that
    // reason and not because the call itself is malformed
    const malformed = /not found|invalid|missing field|argument/i;
    for (const send of [
      dc.sendMessage(account, chat, 'hi'),
      dc.sendMessageWithFile(account, chat, 'hi', join(process.cwd(), 'package.json'), 'a.txt'),
    ]) {
      const failure = await send.then(
        () => '',
        (error: Error) => error.message
      );
      expect(failure).not.toBe('');
      expect(failure).not.toMatch(malformed);
    }
  });

  it('restarts the server when it dies', async () => {
    dc = new DeltaChatInterface({ accountsPath: join(dir, 'a'), reconnectInterval: 10 });
    await dc.connect();
    const again = once(dc, 'connected');
    await (dc as any).transport.close();
    await again;
    expect(await dc.getAllAccounts()).toEqual([]);
  });

  it('does not reconnect once told to disconnect', async () => {
    dc = new DeltaChatInterface({ rpcServerPath: '/nonexistent', reconnectInterval: 10 });
    await expect(dc.connect()).rejects.toThrow('/nonexistent');
    await dc.disconnect();
    expect((dc as any).reconnectTimer).toBeNull();
  });

  it('still speaks to a server behind a socket', async () => {
    const path = join(dir, 'rpc.sock');
    const server = net.createServer((socket) => {
      socket.on('data', (data) => {
        for (const line of data.toString().trim().split('\n')) {
          const { id, method } = JSON.parse(line);
          if (method === 'get_next_event') continue;
          const result = method === 'get_system_info' ? { deltachat_core_version: 'v9' } : [];
          socket.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    dc = new DeltaChatInterface({ socketPath: path, autoReconnect: false });
    await dc.connect();
    expect((await dc.getSystemInfo()).deltachat_core_version).toBe('v9');
    await dc.disconnect();
    server.close();
  });
});
