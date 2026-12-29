/**
 * Runs the Playwright suites of a desktop app that send real mail, which
 * otherwise need a public chatmail server.
 *
 *   tests/live-mail/run.sh app-suites <deltecho2|delta-echo-desk> [options of Playwright]
 *
 * Two of the tests still go to the internet, for the list of apps and for an
 * account at the usual chatmail server. Without a direct connection, leave them
 * out with --grep-invert "app from picker|contact invite link".
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const [app = 'deltecho2', ...options] = process.argv.slice(2);
const { IMAP_PORT = '1143', SMTP_PORT = '1587' } = process.env;
const server = new URLSearchParams({
  p: 'test',
  v: '1',
  ih: '127.0.0.1',
  ip: IMAP_PORT,
  is: 'plain',
  sh: '127.0.0.1',
  sp: SMTP_PORT,
  ss: 'plain',
});

// Every suite expects an app without profiles
for (const suite of ['basic', 'group', 'qrcode']) {
  const data = mkdtempSync(join(tmpdir(), 'dte-suite-'));
  const { status } = spawnSync(
    'pnpm',
    [
      'exec',
      'playwright',
      'test',
      `${suite}-tests.spec.ts`,
      '--trace',
      'off',
      '--reporter=list',
      ...options,
    ],
    {
      cwd: join(root, app, 'packages/e2e-tests'),
      stdio: 'inherit',
      env: { ...process.env, CI: 'true', DATA_DIR: data, E2E_MAIL_SERVER: server.toString() },
    }
  );
  rmSync(data, { recursive: true, force: true });
  if (status !== 0) process.exitCode = 1;
}
