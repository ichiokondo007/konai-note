// Linux only, with the real notices of the OS: elsewhere nothing uses it.
import { test as testOf } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import { watchFolders } from '../../src/main/watchFolders.ts';

const test = (name: string, run: (t: TestContext) => Promise<void>, skip = false) => testOf(`watchFolders: ${name}`, { skip: skip || process.platform !== 'linux' }, run);

/** What was done is known to the OS at once: it is heard, and what is new looked at, in the next few turns, however busy the computer is. */
async function heard(): Promise<void> {
  for (let i = 0; i < 50; i++) await nextTurn();
}

/** A folder with these folders in it, in one that is removed when the test is over. */
function project(t: TestContext, ...dirs: string[]): string {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'konai-note-folders-'));
  t.after(() => {
    // Node 24 does not remove one that may not be read.
    for (const entry of fs.readdirSync(path.join(temp, 'proj'), { withFileTypes: true })) {
      if (entry.isDirectory()) fs.chmodSync(path.join(temp, 'proj', entry.name), 0o700);
    }
    fs.rmSync(temp, { recursive: true, force: true });
  });
  for (const dir of ['', ...dirs]) fs.mkdirSync(path.join(temp, 'proj', dir), { recursive: true });
  return path.join(temp, 'proj');
}

function follow(t: TestContext, root: string) {
  const told = new Set<string>();
  let lost = 0;
  let standing = 0;
  const stop = watchFolders(root, {
    ignored: (parts) => parts.includes('.git') || parts.slice(0, -1).includes('node_modules'),
    onName: (name) => told.add(name),
    onLost: () => { lost++; },
    onStanding: () => { standing++; },
  });
  t.after(stop);
  return {
    told,
    stop,
    lost: () => lost,
    standing: () => standing,
    /** What is told of a file that is written now. */
    write: async (rel: string): Promise<string[]> => {
      told.clear();
      fs.writeFileSync(path.join(root, rel), 'x');
      await heard();
      return [...told];
    },
  };
}

/** Counts the watchers that are open, and calls atStart with how many there were before each new one. */
function countWatchers(t: TestContext, atStart: (dir: string, before: number) => void = () => {}): () => string[] {
  const open: string[] = [];
  const { watch } = fs;
  t.mock.method(fs, 'watch', (dir: string, listener: () => void) => {
    atStart(dir, open.length);
    const watcher = watch(dir, listener);
    open.push(dir);
    const close = watcher.close.bind(watcher);
    let closed = false;
    watcher.close = () => {
      if (!closed) open.splice(open.indexOf(dir), 1);
      closed = true;
      close();
    };
    return watcher;
  });
  return () => open.toSorted();
}

const failure = (code: string) => Object.assign(new Error(`${code} on purpose`), { code });

test('a folder that is moved is told by its new name, and only by that', async (t) => {
  const root = project(t, 'a/b', 'd');
  const w = follow(t, root);
  fs.renameSync(path.join(root, 'a'), path.join(root, 'd', 'c'));
  await heard();
  assert.deepEqual([...w.told], ['a', 'd/c', 'd/c/b']);
  assert.deepEqual(await w.write('d/c/n.md'), ['d/c/n.md']);
  assert.deepEqual(await w.write('d/c/b/n.md'), ['d/c/b/n.md']);
});

test('renames one after the other: the folders are told where they have come to', async (t) => {
  const root = project(t, 'a/in-a', 'b/in-b');
  const w = follow(t, root);
  const move = (from: string, to: string) => fs.renameSync(path.join(root, from), path.join(root, to));
  // a and b change places, by many ways.
  for (const [from, to] of [['a', 'x'], ['x', 'y'], ['b', 'a'], ['y', 'z'], ['z', 'b']]) move(from, to);
  await heard();
  for (const dir of ['a', 'b', 'a/in-b', 'b/in-a']) assert.deepEqual(await w.write(`${dir}/n.md`), [`${dir}/n.md`]);
});

test('nothing is told of a folder that was moved out, and all of one that comes in', async (t) => {
  const root = project(t, 'a/b');
  const out = path.join(root, '..', 'out');
  const watchers = countWatchers(t);
  const w = follow(t, root);
  fs.renameSync(path.join(root, 'a'), out);
  await heard();
  assert.deepEqual(watchers(), [root]);
  w.told.clear();
  fs.writeFileSync(path.join(out, 'n.md'), 'x');
  fs.writeFileSync(path.join(out, 'b', 'n.md'), 'x');
  await heard();
  assert.deepEqual([...w.told], []);
  fs.renameSync(out, path.join(root, 'in'));
  await heard();
  assert.deepEqual([...w.told].sort(), ['in', 'in/b', 'in/b/n.md', 'in/n.md']);
  assert.deepEqual(await w.write('in/b/n.md'), ['in/b/n.md']);
});

test('what is made in a new folder before it is watched is told', async (t) => {
  const root = project(t);
  const w = follow(t, root);
  fs.mkdirSync(path.join(root, 'a/b/c'), { recursive: true });
  fs.writeFileSync(path.join(root, 'a/b/c/n.md'), 'x');
  await heard();
  assert.deepEqual([...w.told], ['a', 'a/b', 'a/b/c', 'a/b/c/n.md']);
});

test('no watcher is in .git or node_modules, and a link is not followed', async (t) => {
  const root = project(t, '.git/objects', 'node_modules/y', 'pkg/node_modules/z', '../out/deep');
  const out = path.join(root, '..', 'out');
  fs.writeFileSync(path.join(out, 'n.md'), 'x');
  fs.symlinkSync(out, path.join(root, 'link'));
  fs.symlinkSync(path.join(out, 'n.md'), path.join(root, 'link.md'));
  fs.symlinkSync('none', path.join(root, 'broken'));
  // It leads round in a circle.
  fs.symlinkSync('.', path.join(root, 'pkg', 'self'));
  const watchers = countWatchers(t);
  const w = follow(t, root);
  assert.deepEqual(watchers(), ['', 'link', 'link.md', 'pkg', 'pkg/self'].map((dir) => path.join(root, dir)));
  assert.deepEqual([w.standing(), w.lost()], [1, 0]);
  // What it leads to has changed: the link is told. Not what is deeper there.
  fs.writeFileSync(path.join(out, 'new.md'), 'x');
  await heard();
  assert.deepEqual([...w.told], ['link']);
  w.told.clear();
  fs.writeFileSync(path.join(out, 'n.md'), 'y');
  await heard();
  assert.ok(w.told.has('link.md'));
  w.told.clear();
  fs.writeFileSync(path.join(out, 'deep', 'n.md'), 'x');
  await heard();
  assert.deepEqual([...w.told], []);
});

test('a folder that may not be read is left out until it may be', async (t) => {
  const root = project(t, 'shut/in', 'b');
  const shut = path.join(root, 'shut');
  fs.chmodSync(shut, 0);
  const w = follow(t, root);
  assert.deepEqual([w.standing(), w.lost()], [1, 0]);
  fs.mkdirSync(path.join(root, 'later'), { mode: 0 });
  await heard();
  assert.deepEqual([...w.told], ['later']);
  assert.deepEqual(await w.write('b/n.md'), ['b/n.md']);
  fs.chmodSync(shut, 0o700);
  await heard();
  assert.deepEqual(await w.write('shut/in/n.md'), ['shut/in/n.md']);
  assert.equal(w.lost(), 0);
  // The superuser may read all.
}, process.getuid?.() === 0);

test('the folder itself is deleted and made again at once', async (t) => {
  const root = project(t, 'a');
  const w = follow(t, root);
  fs.rmSync(root, { recursive: true });
  fs.mkdirSync(root);
  await heard();
  assert.equal(w.lost(), 1);
});

/** So many notices the OS keeps for a program that does not come to take them. What comes after them is gone without a word. */
const KEPT = process.platform === 'linux' ? Number(fs.readFileSync('/proc/sys/fs/inotify/max_queued_events', 'utf8')) : 0;

test('more has changed at once than the OS keeps notices of: that anything may be another is told, and new folders are followed', async (t) => {
  const root = project(t, 'a/b');
  const watchers = countWatchers(t);
  const w = follow(t, root);
  // Each file makes two notices or more.
  for (let i = 0; i < KEPT / 2 + 100; i++) fs.writeFileSync(path.join(root, 'a', String(i)), 'x');
  fs.mkdirSync(path.join(root, 'new'));
  await heard();
  assert.deepEqual([w.told.has('new'), w.told.has(''), w.standing(), w.lost()], [false, true, 1, 0]);
  assert.deepEqual(watchers(), ['', 'a', 'a/b', 'new'].map((dir) => path.join(root, dir)));
  assert.deepEqual(await w.write('new/n.md'), ['new/n.md']);
  assert.deepEqual(await w.write('a/b/n.md'), ['a/b/n.md']);
  // Before the files are removed: those notices would be in the way of the next test's.
  w.stop();
}, KEPT > 20000);

test('the same after a folder was moved: what is written in it then counts, too', async (t) => {
  const root = project(t, 'a');
  const w = follow(t, root);
  fs.renameSync(path.join(root, 'a'), path.join(root, 'b'));
  for (let i = 0; i < KEPT / 2 + 100; i++) fs.writeFileSync(path.join(root, 'b', String(i)), 'x');
  fs.mkdirSync(path.join(root, 'c'));
  await heard();
  assert.deepEqual([w.told.has('c'), w.told.has(''), w.lost()], [false, true, 0]);
  assert.deepEqual(await w.write('c/n.md'), ['c/n.md']);
  assert.deepEqual(await w.write('b/n.md'), ['b/n.md']);
  // Before the files are removed: those notices would be in the way of the next test's.
  w.stop();
}, KEPT > 20000);

test('what a link leads to is replaced: the link is told, also when that changes later', async (t) => {
  const root = project(t, 'real', '../out/dir');
  const out = path.join(root, '..', 'out');
  const file = path.join(out, 'n.md');
  fs.writeFileSync(file, 'x');
  fs.symlinkSync(file, path.join(root, 'link.md'));
  fs.symlinkSync(path.join(out, 'dir'), path.join(root, 'link'));
  const watchers = countWatchers(t);
  const w = follow(t, root);
  const all = watchers();
  /** What is told of what is done. */
  const toldOf = async (run: () => void): Promise<string[]> => {
    w.told.clear();
    run();
    await heard();
    return [...w.told];
  };
  for (let i = 0; i < 3; i++) {
    // As a save does.
    assert.deepEqual(await toldOf(() => {
      fs.writeFileSync(`${file}.tmp`, 'new');
      fs.renameSync(`${file}.tmp`, file);
    }), ['link.md']);
    assert.deepEqual(await toldOf(() => fs.writeFileSync(file, 'later')), ['link.md']);
    assert.deepEqual(await toldOf(() => {
      fs.rmSync(path.join(out, 'dir'), { recursive: true });
      fs.mkdirSync(path.join(out, 'dir'));
    }), ['link']);
    assert.deepEqual(await toldOf(() => fs.writeFileSync(path.join(out, 'dir', `${i}.md`), 'x')), ['link']);
  }
  assert.deepEqual(watchers(), all);
});

test('what a link leads to is gone: it is not tried for ever, and told when it is there again', async (t) => {
  const root = project(t, 'real', '../out');
  const inside = path.join(root, 'real', 'n.md');
  const outside = path.join(root, '..', 'out', 'o.md');
  for (const file of [inside, outside]) fs.writeFileSync(file, 'x');
  fs.symlinkSync('real/n.md', path.join(root, 'in.md'));
  fs.symlinkSync(outside, path.join(root, 'out.md'));
  let tries = 0;
  countWatchers(t, () => { tries++; });
  const w = follow(t, root);
  fs.rmSync(inside);
  fs.rmSync(outside);
  await heard();
  assert.deepEqual([...w.told].sort(), ['in.md', 'out.md', 'real/n.md']);
  tries = 0;
  // Out of the project no one tells that it is there again, so it is looked for once more, a moment later.
  fs.writeFileSync(outside, 'again');
  w.told.clear();
  await sleep(400);
  assert.deepEqual([...w.told], ['out.md']);
  assert.ok(tries > 0 && tries <= 4, `${tries} tries`);
  tries = 0;
  await sleep(600);
  assert.equal(tries, 0);
  // In it, whenever that is.
  assert.deepEqual((await w.write('real/n.md')).sort(), ['in.md', 'real/n.md']);
  assert.deepEqual((await w.write('real/n.md')).sort(), ['in.md', 'real/n.md']);
  assert.equal(w.lost(), 0);
});

test('a link that is looked for again for two reasons at once gets one watcher', async (t) => {
  const root = project(t, 'real');
  fs.symlinkSync('real/n.md', path.join(root, 'in.md'));
  const watchers = countWatchers(t);
  const w = follow(t, root);
  // Its time has come, and there is a notice.
  const end = performance.now() + 300;
  while (performance.now() < end);
  fs.writeFileSync(path.join(root, 'real', 'n.md'), 'x');
  await heard();
  assert.deepEqual(watchers(), ['', 'in.md', 'real'].map((at) => path.join(root, at)));
  w.stop();
  assert.deepEqual(watchers(), []);
});

for (const code of ['ENAMETOOLONG', 'EIO', 'ENOTCONN', 'ESTALE']) {
  test(`${code}: one folder that cannot be watched is left out, and the rest is followed; not when it is the opened one`, async (t) => {
    const root = project(t, 'a/odd/in', 'b');
    let odd = path.join(root, 'a', 'odd');
    const watchers = countWatchers(t, (dir) => { if (path.resolve(dir) === odd) throw failure(code); });
    const w = follow(t, root);
    assert.deepEqual([w.standing(), w.lost()], [1, 0]);
    assert.deepEqual(watchers(), ['', 'a', 'b'].map((dir) => path.join(root, dir)));
    for (const file of ['n.md', 'a/n.md', 'b/n.md']) assert.deepEqual(await w.write(file), [file]);
    w.stop();
    odd = root;
    const again = follow(t, root);
    assert.deepEqual([again.standing(), again.lost()], [0, 1]);
  });
}

for (const code of ['ENOSPC', 'EMFILE', 'ENFILE', 'ENOMEM']) {
  test(`${code}: there are no more watchers, at the start or later: that is told once, and none is left`, async (t) => {
    const root = project(t, 'a', 'b', 'c');
    const watchers = countWatchers(t, (_dir, before) => { if (before >= 5) throw failure(code); });
    const w = follow(t, root);
    assert.deepEqual([w.standing(), w.lost(), watchers().length], [1, 0, 4]);
    fs.mkdirSync(path.join(root, 'd/e/f'), { recursive: true });
    fs.mkdirSync(path.join(root, 'g'));
    await heard();
    assert.deepEqual([w.lost(), watchers()], [1, []]);
    const again = follow(t, root);
    assert.deepEqual([again.standing(), again.lost(), watchers()], [0, 1, []]);
  });
}

test('others have their turn while many folders are gone through, and nothing is left when it is stopped meanwhile', async (t) => {
  const dirs = Array.from({ length: 40 }, (_, i) => `d${i}`);
  const root = project(t, ...dirs);
  // As in a folder of thousands.
  const watchers = countWatchers(t, () => {
    const end = performance.now() + 1;
    while (performance.now() < end);
  });
  const w = follow(t, root);
  assert.equal(w.standing(), 0);
  const first = watchers().length;
  assert.ok(first > 0 && first < 35, `${first} at once`);
  // A folder that is renamed before its turn is told by its new name all the same.
  fs.renameSync(path.join(root, 'd0'), path.join(root, 'new'));
  while (w.standing() === 0) await nextTurn();
  await heard();
  assert.equal(watchers().length, 41);
  assert.deepEqual(await w.write('new/n.md'), ['new/n.md']);
  w.stop();
  assert.deepEqual(watchers(), []);

  const other = follow(t, root);
  other.stop();
  await heard();
  assert.deepEqual([other.standing(), other.lost(), watchers()], [0, 0, []]);
});
