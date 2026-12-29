/**
 * Reads the .env file, if there is one, in the folder that the daemon or `pnpm`
 * was started from. What is already set in the environment wins.
 *
 * Imported before everything else, because some modules read their settings
 * when they are loaded.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';

const folders = new Set([process.cwd(), process.env.INIT_CWD ?? process.cwd()]);
for (const folder of folders) {
  const file = join(folder, '.env');
  if (existsSync(file)) loadEnvFile(file);
}
