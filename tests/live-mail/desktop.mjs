/**
 * Deep Tree Echo answers from inside a desktop app, over a real mail server.
 *
 * Starts an app as it was built, sets the bot up in its settings the way a
 * person would, and has someone write to it.
 *
 * Run it with
 *   tests/live-mail/run.sh desktop <deltecho2|delta-echo-desk> <browser|electron>
 * Electron needs a display, for example that of xvfb-run.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import {
  bot,
  check,
  cleanups,
  dir,
  isAnswerTo,
  mailServer,
  root,
  runTest,
  startCore,
  startModel,
  startPerson,
  waitFor,
} from './world.mjs';

const [app = 'deltecho2', edition = 'browser'] = process.argv.slice(2);
const { chromium, _electron } = createRequire(join(root, app, 'packages/e2e-tests/package.json'))(
  '@playwright/test'
);
const WEB_PORT = '3198';
const WEB_PASSWORD = 'test';

/** The app has no sign-in for a mail server without encryption, so do it here */
async function createAccount(accounts) {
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

async function startServer(accounts) {
  const dist = join(root, app, 'packages/target-browser/dist');
  const server = spawn(process.execPath, [join(dist, 'server.js')], {
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      CI: 'true', // plain HTTP
      WEB_PORT,
      WEB_PASSWORD,
      DATA_DIR: join(dir, 'data'),
      DC_ACCOUNTS_DIR: relative(dist, accounts),
    },
  });
  let log = '';
  server.stdout.on('data', (data) => (log += data));
  server.stderr.on('data', (data) => (log += data));
  cleanups.push(() => {
    server.kill();
    if (process.exitCode) console.error(log.slice(-4000));
  });
  await waitFor('the app server', () => {
    if (server.exitCode !== null) throw new Error(`Server exited\n${log.slice(-3000)}`);
    return log.includes(`listening on port ${WEB_PORT}`);
  });
}

async function openBrowser() {
  mkdirSync(join(dir, 'data'));
  await startServer(join(dir, 'accounts'));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  cleanups.push(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`http://localhost:${WEB_PORT}/`);
  await page.locator('input[type=password]').fill(WEB_PASSWORD);
  await page.keyboard.press('Enter');
  return page;
}

async function openElectron() {
  const target = join(root, app, 'packages/target-electron');
  const electron = await _electron.launch({
    executablePath: createRequire(join(target, 'package.json'))('electron'),
    args: [target, '--no-sandbox'],
    env: { ...process.env, HOME: dir, DC_TEST_DIR: dir },
  });
  cleanups.push(() => electron.close());
  return electron.firstWindow();
}

await runTest(async () => {
  await createAccount(join(dir, 'accounts'));
  const modelUrl = await startModel();
  const page = await (edition === 'electron' ? openElectron() : openBrowser());

  // Noise that does not come from the bot: the sign-in page itself, a lookup
  // that falls back to `en`, a feature the browser edition of Delta Chat lacks,
  // and React's advice about Delta Chat's composer in development builds
  const expected =
    /401 \(Unauthorized\)|en-US\.json|notifyWebxdcMessageChanged|Warning: Cannot update during/;
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    const text = `${message.text()} ${message.location().url}`;
    if (message.type() === 'error' && !expected.test(text)) problems.push(text);
  });
  cleanups.push(async () => {
    if (!process.exitCode) return;
    console.error(problems.join('\n'));
    if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
  });

  await page.getByTestId('open-settings-button').click();
  await page.getByTestId('open-bot-settings').click();
  await page.getByLabel('Enable Deep Tree Echo Bot').click();
  await page.getByLabel('API Key:').fill('test-key');
  await page.getByLabel('API Endpoint:').fill(modelUrl);
  check(true, 'the bot is set up in the settings');

  const ada = await startPerson('ada');
  const first = await ada('My cat is called Turing');
  check(isAnswerTo(first.text, 'My cat is called Turing'), 'Ada gets a reply from the model');

  const second = await ada('What is my cat called?');
  check(second.text.includes('Turing'), 'the model is shown what Ada said before');
  check(second.showPadlock, 'the reply is end-to-end encrypted');

  await page.reload();
  await page.getByTestId('open-settings-button').waitFor();
  const third = await ada('Remind me, what is the name of my cat?');
  check(third.text.includes('Turing'), 'the settings and the conversation outlast a reload');

  const bob = await startPerson('bob');
  const other = await bob('What is my cat called?');
  check(!other.text.includes('Turing'), 'Bob does not learn what Ada said');

  check(problems.length === 0, `the app reported no errors${problems.map((p) => `\n${p}`)}`);
});
