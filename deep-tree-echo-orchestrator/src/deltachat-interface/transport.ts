import { spawn } from 'child_process';
import * as net from 'net';
import { createInterface } from 'readline';
import type { Readable, Writable } from 'stream';
import { getLogger } from 'deep-tree-echo-core';

const log = getLogger('deep-tree-echo-orchestrator/DeltaChatTransport');

/**
 * Where the Delta Chat core is reached.
 *
 * `deltachat-rpc-server` only speaks JSON-RPC over stdin and stdout, so by
 * default the orchestrator runs it as a child process. A socket is used when
 * another process bridges one to the server.
 */
export interface TransportConfig {
  /** Unix socket bridged to an RPC server */
  socketPath?: string;
  /** Host of a TCP port bridged to an RPC server */
  host?: string;
  /** TCP port bridged to an RPC server */
  port?: number;
  /** Path of the deltachat-rpc-server binary (default: the bundled one, then PATH) */
  rpcServerPath?: string;
  /** Directory where the server keeps accounts and messages */
  accountsPath?: string;
  /** Connection timeout in ms */
  timeout?: number;
}

/**
 * A line-based connection. `onClose` fires exactly once, however it ends.
 */
export interface Transport {
  send(line: string): void;
  close(): Promise<void>;
}

interface TransportHandlers {
  onLine: (line: string) => void;
  onClose: (reason: string) => void;
}

export async function openTransport(
  config: TransportConfig,
  handlers: TransportHandlers
): Promise<Transport> {
  return config.socketPath || config.port
    ? openSocket(config, handlers)
    : spawnServer(config, handlers);
}

function relay(input: Readable, output: Writable, onLine: (line: string) => void) {
  createInterface({ input }).on('line', (line) => {
    if (line.trim()) onLine(line);
  });
  // A write can fail after the other side has gone. The close handler reports it.
  output.on('error', (error) => log.debug('Write failed:', error));
  return (line: string) => {
    output.write(`${line}\n`);
  };
}

function once(callback: (reason: string) => void): (reason: string) => void {
  let called = false;
  return (reason) => {
    if (!called) {
      called = true;
      callback(reason);
    }
  };
}

async function openSocket(
  { socketPath, host = '127.0.0.1', port, timeout = 30000 }: TransportConfig,
  { onLine, onClose }: TransportHandlers
): Promise<Transport> {
  const socket = socketPath ? net.connect(socketPath) : net.connect(port!, host);

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('Connection timeout'));
    }, timeout);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  const closed = once(onClose);
  socket.on('error', (error) => closed(error.message));
  socket.on('close', () => closed('socket closed'));

  return {
    send: relay(socket, socket, onLine),
    close: async () => {
      socket.destroy();
    },
  };
}

async function spawnServer(
  { rpcServerPath, accountsPath }: TransportConfig,
  { onLine, onClose }: TransportHandlers
): Promise<Transport> {
  const binary = rpcServerPath ?? (await findServerBinary());
  const child = spawn(binary, [], {
    env: {
      ...process.env,
      RUST_LOG: process.env.RUST_LOG ?? 'warn',
      ...(accountsPath && { DC_ACCOUNTS_PATH: accountsPath }),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', (error) =>
      reject(new Error(`Could not start ${binary}: ${error.message}`))
    );
  });
  log.info(`Started ${binary} (pid ${child.pid})`);

  const closed = once(onClose);
  const exited = new Promise<void>((resolve) => {
    child.once('exit', (code, signal) => {
      closed(`RPC server exited (${signal ?? code})`);
      resolve();
    });
  });
  child.on('error', (error) => closed(error.message));
  createInterface({ input: child.stderr }).on('line', (line) => log.debug(`[core] ${line}`));

  return {
    send: relay(child.stdout, child.stdin, onLine),
    // The server shuts down cleanly when its stdin closes. Insist if it does not.
    close: async () => {
      child.stdin.end();
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(timer);
    },
  };
}

/**
 * Prefer the binary shipped with @deltachat/stdio-rpc-server, whose version
 * matches this code, over whatever is on PATH.
 */
async function findServerBinary(): Promise<string> {
  try {
    const { getRPCServerPath } = await import('@deltachat/stdio-rpc-server');
    return await getRPCServerPath();
  } catch (error) {
    log.debug('No bundled RPC server, looking on PATH:', error);
    return 'deltachat-rpc-server';
  }
}
