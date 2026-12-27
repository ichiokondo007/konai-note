// Measures how long a built app takes to start: `npm run measure-startup -- <program> <folder or note>`, five times,
// headless, with one throwaway profile. Its page is looked at from outside (outside.mjs): the app has nothing in it for
// this. Not a test: the numbers are written down in docs/startup.md.
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { startOutside } from './outside.mjs';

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

const isFile = statSync(opened).isFile();

/** The time from the command until the note can be typed in, or the list is there when it is a folder. */
async function run() {
  const from = performance.now();
  const app = startOutside(resolve(program), [...flags, resolve(opened)], { profile: join(temp, 'profile'), ms: TIMEOUT_MS });
  try {
    await app.until(({ tree, content }) => (isFile ? content !== null : tree.length > 0));
    return Math.round(performance.now() - from);
  } finally {
    await app.end();
  }
}

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
try {
  console.log(`${os.cpus()[0].model}, ${os.type()} ${os.release()}, load ${os.loadavg()[0].toFixed(1)}, headless: ${program} ${opened}`);
  const all = [];
  for (let i = 0; i < RUNS; i++) {
    await sleep(REST_MS);
    all.push(await run());
  }
  console.log(`from the command: ${all.join(', ')} ms; median ${median(all)} ms`);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
