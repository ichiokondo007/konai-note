// Runs the smoke steps against one throwaway profile. KONAI_NOTE_STEPS picks some of them (all by default).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The page loads out/app.js, so build it first: a stale bundle must not pass the smoke test.
const built = spawnSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });
if (built.status !== 0) process.exit(1);

const electron = createRequire(import.meta.url)('electron');
const profile = mkdtempSync(join(tmpdir(), 'konai-note-smoke-'));
let failed = false;
for (const step of (process.env.KONAI_NOTE_STEPS || 'roundtrip').split(',')) {
  console.log(`--- ${step} ---`);
  // Headless: no window appears on the desktop, and the real mouse and keyboard cannot disturb the test.
  const res = spawnSync(electron, ['--ozone-platform=headless', 'scripts/smoke/main.cjs'], {
    env: { ...process.env, KONAI_NOTE_STEP: step, KONAI_NOTE_PROFILE: profile },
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
rmSync(profile, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
