/**
 * Deep Tree Echo answers from inside a desktop app, over a real mail server.
 *
 * Starts an app as it was built, sets the bot up in its settings the way a
 * person would, and has someone write to it.
 *
 * Run it with
 *   tests/live-mail/run.sh desktop <deltecho2|delta-echo-desk> <browser|electron|packaged>
 * where `packaged` is what `pnpm pack:desktop <app> --linux --dir` makes. Electron needs a display, for example that of xvfb-run.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import http from 'node:http';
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
const PAGE_ADDRESS = '127.0.0.2';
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

/** A web page, and one that tries to lead the bot to this computer */
async function startPages() {
  const secret = http.createServer((_request, response) => response.end('secret'));
  await new Promise((done) => secret.listen(0, '127.0.0.1', done));
  let reached = 0;
  secret.on('connection', () => reached++);
  const inside = `127.0.0.1:${secret.address().port}`;
  const pages = http.createServer((request, response) => {
    if (request.url === '/trap') {
      response.writeHead(302, { Location: `http://${inside}/` });
      return response.end();
    }
    response.setHeader('Content-Type', 'text/html');
    response.end(`<body style="background: teal; font-size: 80px">A page
      <img src="http://${inside}/"><script>
        fetch('http://${inside}/').catch(() => {});
        new WebSocket('ws://${inside}/');
      </script>`);
  });
  await new Promise((done) => pages.listen(0, PAGE_ADDRESS, done));
  cleanups.push(() => [secret, pages].forEach((server) => server.close()));
  return {
    page: `http://${PAGE_ADDRESS}:${pages.address().port}`,
    inside,
    timesReached: () => reached,
  };
}

async function openElectron() {
  const target = join(root, app, 'packages/target-electron');
  const packaged = join(target, 'dist/linux-unpacked/deltachat-desktop');
  const electron = await _electron.launch({
    ...(edition === 'packaged'
      ? { executablePath: packaged, args: ['--no-sandbox'] }
      : {
          executablePath: createRequire(join(target, 'package.json'))('electron'),
          args: [target, '--no-sandbox'],
        }),
    env: { ...process.env, HOME: dir, DC_TEST_DIR: dir, DC_TEST_PAGE_ADDRESS: PAGE_ADDRESS },
  });
  cleanups.push(() => electron.close());
  return electron.firstWindow();
}

await runTest(async () => {
  await createAccount(join(dir, 'accounts'));
  const modelUrl = await startModel();
  const page = await (edition === 'browser' ? openBrowser() : openElectron());

  // Noise that does not come from the bot: the sign-in page itself, a lookup
  // that falls back to `en`, a feature the browser edition of Delta Chat lacks,
  // React's advice about Delta Chat's composer in development builds, and the
  // addresses that the bot is meant to refuse
  const expected =
    /401 \(Unauthorized\)|en-US\.json|notifyWebxdcMessageChanged|Warning: Cannot update during|sandbox_bundle|screenshot command/;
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
  await page.getByLabel('Enable Web Automation').click();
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

  if (edition !== 'browser') {
    const { page, inside, timesReached } = await startPages();
    const picture = await bob(`/screenshot ${page}`);
    check(picture.viewType === 'Image' && picture.dimensionsWidth > 0, 'Bob gets a picture');
    if (process.env.SCREENSHOT) copyFileSync(picture.file, `${process.env.SCREENSHOT}.page.png`);
    for (const address of [`http://${inside}`, `${page}/trap`, 'file:///etc/passwd']) {
      const refusal = await bob(`/screenshot ${address}`);
      check(refusal.text.includes("couldn't take a picture"), `but not of ${address}`);
    }
    check(timesReached() === 0, 'and pages do not reach this computer');
  }

  check(problems.length === 0, `the app reported no errors${problems.map((p) => `\n${p}`)}`);
});
