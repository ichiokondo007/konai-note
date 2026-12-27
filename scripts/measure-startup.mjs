// Measures how long a built app takes to start: `npm run measure-startup -- <program> <folder or note>`, five times,
// headless, with one throwaway profile. Not a test: the numbers are written down in docs/startup.md.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const RUNS = 5;
const TIMEOUT_MS = 60000;
/** Before each start: one right after another, a laptop gets hot and slow, and no one starts it like that. */
const REST_MS = 10000;
const [program, opened, ...flags] = process.argv.slice(2);
if (!opened) {
  console.error('npm run measure-startup -- <program> <folder or note>');
  process.exit(1);
}
const temp = mkdtempSync(join(os.tmpdir(), 'konai-note-startup-'));

/** What the app says of itself, and the time from here, with what comes before its process (an AppImage is mounted first). */
function run() {
  return new Promise((done, failed) => {
    const from = performance.now();
    const app = spawn(resolve(program), [...flags, '--ozone-platform=headless', `--user-data-dir=${join(temp, 'profile')}`, resolve(opened)], {
      env: { ...process.env, KONAI_NOTE_TIMING: '1' }, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => app.kill(), TIMEOUT_MS);
    let out = '';
    let times = null;
    app.stdout.setEncoding('utf8').on('data', (text) => {
      out += text;
      const said = /^startup (\d+)\r?\n/m.exec(out);
      if (!said || times) return;
      times = { app: Number(said[1]), all: Math.round(performance.now() - from) };
      app.kill();
    });
    app.on('error', failed);
    app.on('close', () => {
      clearTimeout(timer);
      if (times) done(times);
      else failed(new Error(`it did not say its time: ${out}`));
    });
  });
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
try {
  console.log(`${os.cpus()[0].model}, ${os.type()} ${os.release()}, load ${os.loadavg()[0].toFixed(1)}, headless: ${program} ${opened}`);
  const all = [];
  for (let i = 0; i < RUNS; i++) {
    await sleep(REST_MS);
    all.push(await run());
  }
  for (const [name, what] of [['app', 'from the start of its process'], ['all', 'from the command']]) {
    const values = all.map((times) => times[name]);
    console.log(`${what}: ${values.join(', ')} ms; median ${median(values)} ms`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
