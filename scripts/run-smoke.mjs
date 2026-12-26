// Runs the smoke steps against one throwaway profile. KONAI_NOTE_STEPS picks some of them (all by default);
// KONAI_NOTE_SHOTS=<folder> saves pictures of the window there.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// The page loads out/app.js, so build it first: a stale bundle must not pass the smoke test.
const built = spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
if (built.status !== 0) process.exit(1);

const electron = createRequire(import.meta.url)('electron');
const profile = mkdtempSync(join(tmpdir(), 'konai-note-smoke-'));
// Not in the OS's temporary folder: Linux has no trash for what is there.
const temp = mkdtempSync(resolve('out', 'smoke-project-'));
let failed = false;

/** Writes files (path → content) under a new folder in temp, and gives the folder. */
function project(name, files) {
  const dir = join(temp, name);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** A note with a bit of everything, to look at in the pictures. */
const NOTE = `# 計画

書きながら **形を整える** ためのノートです。[API](docs/api.md) も見る。

- 一覧から新しいノートを作る
- 名前を変える

| 作業 | 状態 |
| --- | --- |
| 新規 | 済み |
| 削除 | 確認中 |

\`\`\`ts
const x = 1;
\`\`\`
`;

/** A PNG of one pixel. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

// Each step prepares its files and says how often the app is started, with what arguments each time. What is
// checked in each run is in scripts/smoke/main.cjs.
const STEPS = {
  roundtrip: () => [[]],
  open: () => {
    const dir = project('open', {
      'docs/api.md': '# API\n',
      'asset/a.png': PIXEL,
      'asset/図 #1 100%.png': PIXEL,
      'src/x.ts': 'const x = 1;\n',
      'bin.dat': Buffer.from([1, 0, 2]),
      // 「日本」 in Shift_JIS.
      'sjis.md': Buffer.from([0x93, 0xfa, 0x96, 0x7b]),
      'big.md': 'x'.repeat(5 * 1024 * 1024 + 1),
      'plan.konai': '{}',
      'node_modules/m/index.js': '',
      '.env': 'A=1\n',
      'mixed.md': 'one\r\n\r\ntwo\n\nthree\r\n',
      'asset/broken.png': 'not a picture',
      '.git/HEAD': 'ref: refs/heads/main\n',
    });
    project('.', { 'outside.png': PIXEL });
    return [[dir], [join(dir, 'docs', 'api.md')], []];
  },
  files: () => [[project('files', { 'docs/api.md': '# API\n', 'deep/inner/old.md': '', 'slow/a.md': '', 'top.md': NOTE })]],
};

/** The Electron that is running. */
let child = null;
let stopped = false;

/** Resolves when the app has ended. */
function run(step, index, args) {
  // Headless: no window appears on the desktop, and the real mouse and keyboard cannot disturb the test.
  child = spawn(electron, ['--ozone-platform=headless', 'scripts/smoke/main.cjs', ...args], {
    env: {
      ...process.env,
      KONAI_NOTE_STEP: step, KONAI_NOTE_RUN: String(index), KONAI_NOTE_PROFILE: profile, KONAI_NOTE_TEMP: temp,
      // A delete is not asked about, and the person's own trash stays clean: on Linux the real one is told to be
      // here; Windows has no such setting, so there another takes its place, except on CI, which uses the real one.
      KONAI_NOTE_CONFIRM: 'yes', XDG_DATA_HOME: join(temp, 'data'),
      ...(process.platform === 'win32' && !process.env.CI ? { KONAI_NOTE_TRASH: join(temp, 'trash') } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 300000,
  });
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
  return new Promise((resolve) => {
    const ended = (status, signal, error) => {
      if (stopped) return resolve();
      // A killed Electron exits 0: a step that ran out of time must still fail.
      if (error || signal) {
        console.log(`FAIL ${step} step did not finish — ${error?.message ?? signal}`);
        failed = true;
      }
      const lines = out.split('\n').filter((l) => /^(ok|FAIL) /.test(l));
      console.log(lines.join('\n'));
      if (lines.length === 0) {
        console.log(`FAIL ${step} reported nothing — ${err.trim().slice(-500)}`);
        failed = true;
      }
      if (status !== 0) failed = true;
      resolve();
    };
    child.on('error', (error) => ended(null, null, error));
    child.on('close', (status, signal) => ended(status, signal));
  });
}

// Not left to end this process at once: the folders are removed first.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopped = true;
    child?.kill();
  });
}

try {
  for (const step of (process.env.KONAI_NOTE_STEPS || Object.keys(STEPS).join()).split(',')) {
    if (stopped) break;
    console.log(`--- ${step} ---`);
    for (const [index, args] of STEPS[step]().entries()) if (!stopped) await run(step, index, args);
  }
} finally {
  // The app may still be letting go of its files.
  for (const dir of [profile, temp]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(stopped ? 130 : failed ? 1 : 0);
