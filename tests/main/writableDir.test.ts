import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writableDir } from '../../src/main/writableDir.ts';

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-dir-'));
after(() => fs.rm(base, { recursive: true, force: true }));

test('writableDir: the folder itself, also one that is not there yet; nothing is left in it', async () => {
  await fs.mkdir(path.join(base, 'docs'));
  await fs.writeFile(path.join(base, 'file'), '');
  assert.equal(await writableDir(base, 'docs'), 'docs');
  assert.equal(await writableDir(base, ''), '');
  assert.equal(await writableDir(base, 'docs/gone/deep'), 'docs/gone/deep');
  // A file stands where the folder was.
  if (process.platform !== 'win32') assert.equal(await writableDir(base, 'file/x'), '');
  await assert.rejects(writableDir(base, '../x'), { message: 'outside the project' });
  assert.deepEqual([await fs.readdir(base), await fs.readdir(path.join(base, 'docs'))], [['docs', 'file'], []]);
});

const locks = process.platform !== 'win32' && process.getuid?.() !== 0;
test('writableDir: goes up from a folder that takes no files', { skip: !locks && 'a read-only folder stops no one here' }, async () => {
  const root = path.join(base, 'locked');
  await fs.mkdir(path.join(root, 'a', 'b'), { recursive: true });
  await fs.chmod(path.join(root, 'a', 'b'), 0o555);
  assert.equal(await writableDir(root, 'a/b'), 'a');
  assert.equal(await writableDir(root, 'a/b/gone'), 'a');
  await fs.chmod(root, 0o555);
  await fs.chmod(path.join(root, 'a'), 0o555);
  assert.equal(await writableDir(root, 'a/b'), 'a/b');
  for (const dir of [root, path.join(root, 'a'), path.join(root, 'a', 'b')]) await fs.chmod(dir, 0o755);
});
