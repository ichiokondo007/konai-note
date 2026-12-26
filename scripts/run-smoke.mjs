// Runs the smoke steps against one throwaway profile. KONAI_NOTE_STEPS picks some of them (all by default).
import { spawnSync } from 'node:child_process';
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
  files: () => [[project('files', { 'docs/api.md': '# API\n', 'deep/inner/old.md': '', 'slow/a.md': '', 'top.md': '' })]],
};

function run(step, index, args) {
  // Headless: no window appears on the desktop, and the real mouse and keyboard cannot disturb the test.
  const res = spawnSync(electron, ['--ozone-platform=headless', 'scripts/smoke/main.cjs', ...args], {
    env: {
      ...process.env,
      KONAI_NOTE_STEP: step, KONAI_NOTE_RUN: String(index), KONAI_NOTE_PROFILE: profile, KONAI_NOTE_TEMP: temp,
      // A delete is not asked about; and on Linux the trash is a throwaway one, so that the person's own stays clean.
      KONAI_NOTE_CONFIRM: 'yes', XDG_DATA_HOME: join(temp, 'data'),
    },
    encoding: 'utf8',
    timeout: 300000,
  });
  // A killed Electron exits 0: a step that ran out of time must still fail.
  if (res.error || res.signal) {
    console.log(`FAIL ${step} step did not finish — ${res.error?.message ?? res.signal}`);
    failed = true;
  }
  const lines = (res.stdout ?? '').split('\n').filter((l) => /^(ok|FAIL) /.test(l));
  console.log(lines.join('\n'));
  if (lines.length === 0) {
    console.log(`FAIL ${step} reported nothing — ${(res.stderr ?? '').trim().slice(-500)}`);
    failed = true;
  }
  if (res.status !== 0) failed = true;
}

for (const step of (process.env.KONAI_NOTE_STEPS || Object.keys(STEPS).join()).split(',')) {
  console.log(`--- ${step} ---`);
  STEPS[step]().forEach((args, index) => run(step, index, args));
}
for (const dir of [profile, temp]) rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
