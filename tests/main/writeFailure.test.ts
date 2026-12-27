import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { write } from '../../src/main/projectFs.ts';
import { writableDir } from '../../src/main/writableDir.ts';
import { orWhyNot, writeFailure } from '../../src/main/writeFailure.ts';

const failure = (code: string, syscall: string): Error => Object.assign(new Error(code), { code, syscall });

test('writeFailure: what the page has words for', () => {
  for (const platform of ['linux', 'win32'] as const) {
    assert.equal(writeFailure(failure('ENOSPC', 'write'), platform), 'diskFull');
    assert.equal(writeFailure(failure('EDQUOT', 'write'), platform), 'diskFull');
    assert.equal(writeFailure(failure('EACCES', 'access'), platform), 'readOnly');
    assert.equal(writeFailure(failure('EPERM', 'access'), platform), 'readOnly');
    assert.equal(writeFailure(failure('EACCES', 'open'), platform), 'noPermission');
    assert.equal(writeFailure(failure('EROFS', 'open'), platform), 'noPermission');
    assert.equal(writeFailure(failure('EIO', 'write'), platform), null);
    assert.equal(writeFailure(new Error('outside the project'), platform), null);
    assert.equal(writeFailure('EACCES', platform), null);
  }
});

test('writeFailure: on Windows, a rename is refused while another program holds the file', () => {
  assert.equal(writeFailure(failure('EPERM', 'rename'), 'win32'), null);
  assert.equal(writeFailure(failure('EPERM', 'rename'), 'linux'), 'noPermission');
});

test('orWhyNot: the result, the reason, or the failure itself', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(await orWhyNot(Promise.resolve(false)), false);
  assert.equal(await orWhyNot(Promise.reject(failure('ENOSPC', 'write'))), 'diskFull');
  await assert.rejects(orWhyNot(Promise.reject(new Error('x'))), { message: 'x' });
});

/** A disk of 256 KB in memory, in a namespace of its own: for that, no one must be root. */
const ownDisk = (dir: string, code: string) => spawnSync('unshare', ['-Urm', 'sh', '-c', 'mount -t tmpfs -o size=256k none "$1" && exec "$2" --input-type=module -e "$3"', 'sh', dir, process.execPath, code], { encoding: 'utf8' });
// On GitHub Actions it must be there: a check that is left out is not seen.
const noDisk = process.platform !== 'linux' ? 'only on Linux' : process.env.GITHUB_ACTIONS !== 'true' && spawnSync('unshare', ['-Urm', 'true']).status !== 0 && 'no namespace of its own can be made here';

test('a full disk: that is said, and the note is as it was', { skip: noDisk }, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-full-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const src = (name: string) => JSON.stringify(new URL(`../../src/main/${name}.ts`, import.meta.url).href);
  const { status, stdout, stderr } = ownDisk(dir, `
    import fs from 'node:fs';
    import { write } from ${src('projectFs')};
    import { orWhyNot } from ${src('writeFailure')};
    const dir = ${JSON.stringify(dir)};
    console.error = () => {};
    await write(dir, 'a.md', 'old');
    const longer = 'new'.repeat(100000);
    const why = await orWhyNot(write(dir, 'a.md', longer));
    console.log(JSON.stringify([why, fs.readFileSync(dir + '/a.md', 'utf8'), fs.readdirSync(dir)]));
  `);
  assert.equal(status, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), ['diskFull', 'old', ['a.md']]);
});

test('Windows: a folder whose permissions refuse to write: that is said, the note is as it was, and another folder is found', { skip: process.platform !== 'win32' }, async (t) => {
  t.mock.method(console, 'error', () => {});
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-denied-'));
  const docs = path.join(root, 'docs');
  const icacls = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('icacls', [docs, ...args], { encoding: 'utf8' });
    assert.equal(status, 0, stdout + stderr);
  };
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(docs);
  await fs.writeFile(path.join(docs, 'a.md'), 'old');
  // Fails for an administrator in Git Bash: that lets its programs write whatever the permissions say. PowerShell does not.
  // For everyone (*S-1-1-0). First what a tick at "Write" under "Deny" in the folder's properties does; then what
  // docs/e2e.md says to type: no new file in the folder itself, so that other programs can still write into the note.
  for (const refused of ['(OI)(CI)(WD,AD,WEA,WA)', '(WD)']) {
    icacls('/deny', `*S-1-1-0:${refused}`);
    try {
      assert.equal(await orWhyNot(write(root, 'docs/a.md', 'new')), 'noPermission', refused);
      assert.equal(await writableDir(root, 'docs'), '', refused);
      assert.equal(await fs.readFile(path.join(docs, 'a.md'), 'utf8'), 'old', refused);
      if (refused === '(WD)') await fs.writeFile(path.join(docs, 'a.md'), 'theirs');
    } finally {
      icacls('/remove:d', '*S-1-1-0');
    }
  }
  assert.deepEqual([await fs.readFile(path.join(docs, 'a.md'), 'utf8'), await fs.readdir(docs)], ['theirs', ['a.md']]);
});
