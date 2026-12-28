import * as fs from 'fs';
import * as path from 'path';

/**
 * Make a Unix socket path ready to listen on: create its directory and remove a
 * socket left behind by an earlier run.
 *
 * @throws if something other than a socket is in the way
 */
export function prepareSocketPath(socketPath: string): void {
  fs.mkdirSync(path.dirname(socketPath), { recursive: true });

  const existing = fs.lstatSync(socketPath, { throwIfNoEntry: false });
  if (!existing) return;
  if (!existing.isSocket()) {
    throw new Error(`${socketPath} exists and is not a socket`);
  }
  fs.unlinkSync(socketPath);
}
