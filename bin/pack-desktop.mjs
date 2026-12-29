#!/usr/bin/env node
/**
 * Turns a built desktop app into something to install.
 *
 *   pnpm pack:desktop <deltecho2|delta-echo-desk> [options of electron-builder]
 *
 * for example `pnpm pack:desktop deltecho2 --linux AppImage deb`. Without
 * options it makes the usual packages for this computer. They end up in
 * <app>/packages/target-electron/dist. Run `pnpm build` first.
 *
 * electron-builder needs a plain node_modules folder, which pnpm does not have.
 * So this copies the app, with only what it needs to run, to <app>/pack/app and
 * packages that.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [app, ...options] = process.argv.slice(2);
const target = join(root, String(app), 'packages/target-electron');
if (!app || !existsSync(target)) {
  console.error('Usage: pnpm pack:desktop <deltecho2|delta-echo-desk> [electron-builder options]');
  process.exit(1);
}
if (!existsSync(join(target, 'html-dist/main.html'))) {
  console.error('The app is not built yet. Run `pnpm build` first.');
  process.exit(1);
}

function run(command, args, cwd = root, env = {}) {
  const { status, error } = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    // Windows only finds pnpm.cmd through a shell
    shell: process.platform === 'win32' && command === 'pnpm',
  });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

// The configuration refers to ../../_locales
const stage = join(root, app, 'pack/app');
const output = join(target, 'dist');
rmSync(output, { recursive: true, force: true });
rmSync(stage, { recursive: true, force: true });
// `pnpm deploy` rewrites the lockfile, which the next install then rejects
const lockfile = join(root, 'pnpm-lock.yaml');
const locked = readFileSync(lockfile);
process.on('exit', () => writeFileSync(lockfile, locked));
run('pnpm', [...['--filter', `./${app}/packages/target-electron`], ...['deploy', '--prod', stage]]);
for (const folder of ['html-dist', 'bundle_out', 'build', 'images']) {
  if (existsSync(join(target, folder))) {
    cpSync(join(target, folder), join(stage, folder), { recursive: true });
  }
}

const require = createRequire(join(target, 'package.json'));
run(process.execPath, [join(stage, 'build/gen-electron-builder-config.js')], stage);
run(
  process.execPath,
  [
    require.resolve('electron-builder/cli.js'),
    ...['--projectDir', stage, '--config', join(stage, 'electron-builder.json5')],
    // Its dependencies are not installed there, only what the app needs
    `-c.electronVersion=${require('electron/package.json').version}`,
    `-c.directories.output=${output}`,
    ...['-c.npmRebuild=false', '--publish', 'never'],
    ...options,
  ],
  stage,
  {
    // Where the hooks in build/ find electron-builder
    NODE_PATH: join(target, 'node_modules'),
    // electron-builder takes the package manager from here, and leaves the mail
    // core out of the app if it takes it for npm
    npm_config_user_agent: 'pnpm',
  }
);

// Both apps are called DeltaChat, and are released side by side
for (const file of readdirSync(output)) {
  if (/\.(AppImage|deb|dmg|exe)$/.test(file)) {
    renameSync(join(output, file), join(output, `${app}-${file}`));
  }
}
