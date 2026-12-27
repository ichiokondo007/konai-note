import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { watch } from '../../src/main/watch.ts';

/** watch with the events and the clock in the test's hands. */
function fake(sep = '/') {
  const told: string[][] = [];
  let lost = 0;
  let send: ((name: string) => void) | null = null;
  let fail = (): void => {};
  let timers: { run: () => void; ms: number }[] = [];
  const stop = watch('/proj', (paths) => told.push(paths), () => { lost++; }, {
    sep,
    source: (root, onName, onLost) => {
      assert.equal(root, '/proj');
      send = onName;
      fail = onLost;
      return () => { send = null; };
    },
    later: (run, ms) => {
      const timer = { run, ms };
      timers.push(timer);
      return () => { timers = timers.filter((t) => t !== timer); };
    },
  });
  return {
    told,
    stop,
    event: (...names: string[]) => names.forEach((name) => send!(name)),
    waiting: () => timers.map((t) => t.ms),
    timeUp: () => timers.splice(0).forEach((t) => t.run()),
    listening: () => send !== null,
    fail: () => fail(),
    lost: () => lost,
  };
}

test('watch: what comes in 150 ms is told once, each path once', () => {
  const w = fake();
  w.event('docs/b.md', 'a.md', 'docs/b.md', 'docs/b.md');
  assert.deepEqual([w.told, w.waiting()], [[], [150]]);
  w.timeUp();
  assert.deepEqual(w.told, [['docs/b.md', 'a.md']]);
  w.event('a.md');
  assert.deepEqual(w.waiting(), [150]);
  w.timeUp();
  assert.deepEqual(w.told, [['docs/b.md', 'a.md'], ['a.md']]);
});

test('watch: nothing under .git or node_modules, and no temporary file of a save', () => {
  const w = fake();
  w.event('.git', '.git/index', 'sub/.git/HEAD', 'node_modules/y/z', 'pkg/node_modules/m', 'docs/.konai-note-1b2c.tmp', '.konai-note-3.tmp', '');
  assert.deepEqual([w.told, w.waiting()], [[], []]);
  // The list shows node_modules itself, and names that only look like these.
  w.event('node_modules', '.gitignore', '.github/x', 'node_modules2/a', 'konai-note-1.tmp', '.konai-note-1.md');
  w.timeUp();
  assert.deepEqual(w.told, [['node_modules', '.gitignore', '.github/x', 'node_modules2/a', 'konai-note-1.tmp', '.konai-note-1.md']]);
});

test('watch: paths are told with /, whatever the OS separates them with', () => {
  const w = fake('\\');
  w.event('docs\\deep\\b.md', '.git\\index', 'node_modules\\y');
  w.timeUp();
  assert.deepEqual(w.told, [['docs/deep/b.md']]);
  // Elsewhere a \ is a letter of the name.
  const other = fake('/');
  other.event('a\\b.md');
  other.timeUp();
  assert.deepEqual(other.told, [['a\\b.md']]);
});

test('watch: nothing is told after it is stopped, not even what had come before', () => {
  const w = fake();
  w.event('a.md');
  w.stop();
  assert.equal(w.listening(), false);
  assert.deepEqual(w.waiting(), []);
  assert.deepEqual(w.told, []);
});

test('watch: that the changes are not heard of any more is told once', () => {
  const w = fake();
  w.event('a.md');
  w.fail();
  w.fail();
  assert.equal(w.lost(), 1);
  // What came before is still told.
  w.timeUp();
  assert.deepEqual(w.told, [['a.md']]);
});

test('watch: nothing is lost that is not wanted any more', () => {
  const w = fake();
  w.stop();
  w.fail();
  assert.equal(w.lost(), 0);
});

test('watch: a folder that is not there cannot be followed, and that is told', () => {
  let lost = 0;
  watch(path.join(os.tmpdir(), 'konai-note-none', 'none'), () => assert.fail('told something'), () => { lost++; })();
  assert.equal(lost, 1);
});

for (const [how, take] of Object.entries({
  deleted: (root: string) => fs.rm(root, { recursive: true }),
  moved: (root: string) => fs.rename(root, `${root}-moved`),
})) {
  test(`watch: the folder itself is ${how}`, { skip: process.platform === 'win32' }, async (t: TestContext) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-watch-'));
    t.after(() => Promise.all([root, `${root}-moved`].map((dir) => fs.rm(dir, { recursive: true, force: true }))));
    let lost = 0;
    t.after(watch(root, () => {}, () => { lost++; }));
    await sleep(100);
    await take(root);
    for (let i = 0; i < 100 && lost === 0; i++) await sleep(20);
    assert.equal(lost, 1);
  });
}

// The real notices of the OS. Not on Windows, where CI does not lean on them (docs/e2e.md). How many notices a few
// writes make depends on how busy the computer is: that they are gathered is checked above.
test('watch: the real file system', { skip: process.platform === 'win32' }, async (t: TestContext) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-watch-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const dir of ['.git', 'node_modules/y', 'docs']) await fs.mkdir(path.join(root, dir), { recursive: true });
  const told: string[][] = [];
  const stop = watch(root, (paths) => told.push(paths), () => assert.fail('lost'));
  t.after(stop);
  const write = (rel: string) => fs.writeFile(path.join(root, rel), 'x');
  const toldOf = (rel: string) => told.filter((paths) => paths.includes(rel));
  const comes = async (rel: string) => { for (let i = 0; i < 100 && !toldOf(rel).length; i++) await sleep(20); };

  await write('a.md');
  await comes('a.md');
  assert.ok(toldOf('a.md').length > 0);

  for (const rel of ['.git/x', 'node_modules/y/z']) await write(rel);
  await sleep(500);
  assert.deepEqual(told.flat().filter((p) => p !== 'a.md'), []);

  for (let i = 0; i < 3; i++) await write('docs/b.md');
  await comes('docs/b.md');
  assert.ok(toldOf('docs/b.md').length > 0);
  for (const paths of told) assert.equal(new Set(paths).size, paths.length);

  stop();
  told.length = 0;
  await write('a.md');
  await sleep(500);
  assert.deepEqual(told, []);
});
