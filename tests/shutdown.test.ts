import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { waitForShutdownSignal } from '../src/cli/commands/serve.js';
import { createLogger } from '../src/logger.js';

const PROJECT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CHROMIUM_PATH = '/usr/bin/chromium';
const EXIT_WAIT_MS = 5000;
const POLL_INTERVAL_MS = 50;
/** Launches Chromium as serve does, prints its PID and then idles. */
const LAUNCH_SCRIPT = `
  import { chromiumLauncher } from './src/browser/browser-host.ts';
  const browser = await chromiumLauncher(false)({ chromiumPath: '${CHROMIUM_PATH}', ignoreTlsErrors: false, recycleAfter: 100 });
  console.log(browser.process().pid);
  setInterval(() => undefined, 1000);
`;

test('a repeated shutdown signal is still handled, so it cannot end the process early', async () => {
  const before = process.listeners('SIGINT');
  const waiting = waitForShutdownSignal(createLogger({ level: 'warn', tag: 'test' }));
  const added = process.listeners('SIGINT').filter((listener) => !before.includes(listener));
  try {
    assert.equal(added.length, 1);
    added[0]?.('SIGINT');
    await waiting;
    assert.ok(added.every((listener) => process.listeners('SIGINT').includes(listener)));
    added[0]?.('SIGINT');
  } finally {
    for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      added.forEach((listener) => process.off(name, listener));
    }
  }
});

test('Chromium exits when the process that launched it is killed', { skip: !existsSync(CHROMIUM_PATH) }, async () => {
  const launcher = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', LAUNCH_SCRIPT], { cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(launcher, 'exit');
  const [output] = await once(launcher.stdout, 'data') as [Buffer];
  const chromiumPath = `/proc/${Number(output.toString().trim())}`;
  assert.ok(existsSync(chromiumPath));
  launcher.kill('SIGKILL');
  await exited;
  const deadline = Date.now() + EXIT_WAIT_MS;
  while (existsSync(chromiumPath) && Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);
  }
  assert.equal(existsSync(chromiumPath), false);
});
