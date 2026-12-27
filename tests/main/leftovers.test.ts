import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLeftovers, isLeftover, MIN_AGE_MS } from '../../src/main/leftovers.ts';
import { list, tmpBeside } from '../../src/main/projectFs.ts';

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-left-'));
after(() => fs.rm(base, { recursive: true, force: true }));

const own = (): string => path.basename(tmpBeside('/x/a.md'));

test('isLeftover: only an old file with exactly the name this app gives', () => {
  for (let i = 0; i < 20; i++) assert.ok(isLeftover(own(), true, MIN_AGE_MS));
  assert.ok(!isLeftover(own(), true, MIN_AGE_MS - 1));
  // The clock was put back.
  assert.ok(!isLeftover(own(), true, -MIN_AGE_MS));
  assert.ok(!isLeftover(own(), false, MIN_AGE_MS));
  const name = own();
  const id = name.slice('.konai-note-'.length, -'.tmp'.length);
  for (const other of [
    '.konai-note-.tmp', '.konai-note-x.tmp', `${name}.md`, `a${name}`, `${name}\n`, name.toUpperCase(), name.slice(1),
    `.konai-note-${id.slice(1)}.tmp`, `.konai-note-${id.replaceAll('-', '')}.tmp`, `.konai-note-${id.slice(0, 14)}1${id.slice(15)}.tmp`,
  ]) assert.ok(!isLeftover(other, true, MIN_AGE_MS), other);
});

test('leftovers: the old ones go to the trash, once, and nothing else is touched', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const [old, young, folder, stuck] = [own(), own(), own(), own()];
  await fs.mkdir(path.join(base, 'docs', folder), { recursive: true });
  for (const name of [old, young, stuck, 'a.md']) await fs.writeFile(path.join(base, 'docs', name), 'x');
  const then = new Date(Date.now() - 2 * MIN_AGE_MS);
  for (const name of [old, folder, stuck, 'a.md']) await fs.utimes(path.join(base, 'docs', name), then, then);
  const asked: string[] = [];
  const gone: string[][] = [];
  const clear = createLeftovers({
    trash: async (abs) => {
      asked.push(path.basename(abs));
      if (abs.endsWith(stuck)) throw new Error('no trash here');
      await fs.rm(abs);
    },
    onGone: (paths) => gone.push(paths),
  });
  for (let i = 0; i < 2; i++) await clear(base, await list(base, 'docs'));
  assert.deepEqual(asked.sort(), [old, stuck].sort());
  assert.deepEqual(gone, [[`docs/${old}`]]);
  assert.equal(errors.mock.callCount(), 1);
  assert.deepEqual((await fs.readdir(path.join(base, 'docs'))).sort(), [young, folder, stuck, 'a.md'].sort());
});

test('leftovers: a link with such a name is left alone', async (t) => {
  const name = own();
  const target = path.join(base, 'target.md');
  await fs.writeFile(target, 'x');
  const then = new Date(Date.now() - 2 * MIN_AGE_MS);
  await fs.utimes(target, then, then);
  try {
    await fs.symlink(target, path.join(base, name));
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    return t.skip('no right to make symlinks');
  }
  await fs.lutimes(path.join(base, name), then, then);
  await createLeftovers({ trash: async () => assert.fail('trashed'), onGone: () => assert.fail('told') })(base, await list(base, ''));
});
