/**
 * Deep Tree Echo answers from inside the Tauri edition of a desktop app.
 *
 * Playwright cannot drive Tauri, so the bot is set up in the files that the app
 * keeps its account and settings in. Then someone writes to it.
 *
 * Build the app with `cargo build --features tauri/custom-protocol` in
 * <app>/packages/target-tauri/src-tauri, and run this with
 *   xvfb-run -a tests/live-mail/run.sh tauri <deltecho2|delta-echo-desk>
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  check,
  cleanups,
  createBotAccount,
  dir,
  isAnswerTo,
  root,
  runTest,
  startModel,
  startPerson,
} from './world.mjs';

const app = process.argv[2] ?? 'deltecho2';

function startApp() {
  let log = '';
  const tauri = spawn(join(root, app, 'target/debug/deltachat-tauri'), {
    env: {
      ...process.env,
      HOME: dir,
      XDG_DATA_HOME: dir,
      XDG_CONFIG_HOME: dir,
      DELTACHAT_LOCALE_DIR: join(root, app, '_locales'),
    },
  });
  tauri.stdout.on('data', (data) => (log += data));
  tauri.stderr.on('data', (data) => (log += data));
  const stop = () =>
    new Promise((done) => {
      if (tauri.exitCode !== null || tauri.signalCode) return done();
      tauri.once('exit', done);
      tauri.kill();
    });
  cleanups.push(async () => {
    await stop();
    if (process.exitCode) console.error(log.slice(-6000));
  });
  return { stop };
}

await runTest(async () => {
  const data = join(dir, 'chat.delta.desktop.tauri');
  mkdirSync(data);
  await createBotAccount(join(data, 'accounts'));
  writeFileSync(
    join(data, 'config.json'),
    JSON.stringify({
      deepTreeEchoBotEnabled: true,
      deepTreeEchoBotApiKey: 'test-key',
      deepTreeEchoBotApiEndpoint: await startModel(),
    })
  );

  const first = startApp();
  const ada = await startPerson('ada');
  const greeting = await ada('My cat is called Turing');
  check(isAnswerTo(greeting.text, 'My cat is called Turing'), 'Ada gets a reply from the model');
  check(greeting.showPadlock, 'the reply is end-to-end encrypted');

  await first.stop();
  startApp();
  const later = await ada('What is my cat called?');
  check(later.text.includes('Turing'), 'the conversation outlasts a restart');
});
