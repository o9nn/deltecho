/**
 * Someone writes to Deep Tree Echo with Delta Chat, over a real mail server.
 *
 * Starts the daemon as it would run in production, plus a separate Delta Chat
 * core for each person, and checks what arrives.
 *
 * Run it with tests/live-mail/run.sh, which provides the mail server.
 */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import {
  bot,
  check,
  cleanups,
  dir,
  isAnswerTo,
  mailServer,
  root,
  runTest,
  startModel,
  startPerson,
  waitFor,
} from './world.mjs';

async function startDaemon(modelUrl) {
  const daemon = spawn(
    process.execPath,
    [join(root, 'deep-tree-echo-orchestrator/dist/bin/daemon.js')],
    {
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        NO_COLOR: 'true',
        DEEP_TREE_ECHO_STATE_DIR: join(dir, 'state'),
        DEEP_TREE_ECHO_LLM_ENDPOINT: modelUrl,
        DEEP_TREE_ECHO_MILTER_SOCKET: join(dir, 'milter.sock'),
        IPC_SOCKET_PATH: join(dir, 'ipc.sock'),
        WEBHOOK_PORT: '3199',
        DELTACHAT_EMAIL: bot,
        DELTACHAT_PASSWORD: 'test',
        DELTACHAT_SETTINGS: JSON.stringify(mailServer),
      },
    }
  );
  let log = '';
  daemon.stdout.on('data', (data) => (log += data));
  daemon.stderr.on('data', (data) => (log += data));
  const stop = async () => {
    if (daemon.exitCode !== null) return daemon.exitCode;
    const exited = new Promise((done) => daemon.once('exit', done));
    daemon.kill('SIGTERM');
    return exited;
  };
  cleanups.push(async () => {
    await stop();
    if (process.exitCode) console.error(log.slice(-6000));
  });
  await waitFor('the daemon', () => {
    if (daemon.exitCode !== null) throw new Error(`Daemon exited\n${log.slice(-3000)}`);
    return log.includes('Daemon running');
  });
  return { stop, log: () => log };
}

await runTest(async () => {
  const modelUrl = await startModel();
  console.log('First run');
  let daemon = await startDaemon(modelUrl);

  const ada = await startPerson('ada');
  const first = await ada('My cat is called Turing');
  check(isAnswerTo(first.text, 'My cat is called Turing'), 'Ada gets a reply from the model');
  check(first.isBot, 'the reply is marked as automatic');

  const second = await ada('What is my cat called?');
  check(second.text.includes('Turing'), 'the model is shown what Ada said before');
  check(second.showPadlock, 'the reply is end-to-end encrypted');

  const bob = await startPerson('bob');
  const other = await bob('What is my cat called?');
  check(!other.text.includes('Turing'), 'Bob does not learn what Ada said');

  const help = await ada('/help');
  check(help.text.includes('/status'), 'commands are answered');

  check((await daemon.stop()) === 0, 'the daemon shuts down cleanly');

  console.log('After a restart');
  daemon = await startDaemon(modelUrl);
  const third = await ada('Remind me, what is the name of my cat?');
  check(third.text.includes('Turing'), 'the conversation continues');
  check(!daemon.log().includes(' ERROR '), 'nothing was logged as an error');
});
