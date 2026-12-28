import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import nodeFs, { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fsEvents, watch, type WatchHost } from '../../src/main/watch.ts';

const unheard: WatchHost = { changed: () => {}, lost: () => {}, standing: () => {} };

/** watch with the events and the clock in the test's hands. */
function fake(sep = '/') {
  const told: string[][] = [];
  let lost = 0;
  let send: ((name: string) => void) | null = null;
  let fail = (): void => {};
  let timers: { run: () => void; ms: number }[] = [];
  const stop = watch('/proj', { ...unheard, changed: (paths) => told.push(paths), lost: () => { lost++; } }, {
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
  w.event('.git', '.git/index', 'sub/.git/HEAD', 'node_modules/y/z', 'pkg/node_modules/m', 'docs/.konai-note-1b2c.tmp', '.konai-note-3.tmp');
  assert.deepEqual([w.told, w.waiting()], [[], []]);
  // The list shows node_modules itself, and names that only look like these.
  w.event('node_modules', '.gitignore', '.github/x', 'node_modules2/a', 'konai-note-1.tmp', '.konai-note-1.md');
  w.timeUp();
  assert.deepEqual(w.told, [['node_modules', '.gitignore', '.github/x', 'node_modules2/a', 'konai-note-1.tmp', '.konai-note-1.md']]);
});

test('watch: that anything may have changed is told as it is', () => {
  const w = fake();
  w.event('');
  w.timeUp();
  assert.deepEqual(w.told, [['']]);
});

test('watch: Windows tells no name when there was more than it could keep: any may have changed', (t: TestContext) => {
  let say = (_event: string, _name: string | null): void => {};
  t.mock.method(nodeFs, 'watch', (_root: string, _options: object, listener: typeof say) => {
    say = listener;
    return Object.assign(new EventEmitter(), { close: () => {} });
  });
  const names: string[] = [];
  fsEvents('/proj', (name) => names.push(name), () => assert.fail('lost'), () => {});
  say('rename', 'a.md');
  say('change', null);
  assert.deepEqual(names, ['a.md', '']);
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

test('watch: that all is followed is passed on', () => {
  let standing = 0;
  watch('/proj', { ...unheard, standing: () => { standing++; } }, {
    source: (_root, _onName, _onLost, onStanding) => {
      onStanding();
      return () => {};
    },
  });
  assert.equal(standing, 1);
});

test('watch: a folder that is not there cannot be followed, and that is told', () => {
  let lost = 0;
  watch(path.join(os.tmpdir(), 'konai-note-none', 'none'), {
    changed: () => assert.fail('told something'),
    lost: () => { lost++; },
    standing: () => assert.fail('is followed'),
  })();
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
    t.after(watch(root, { ...unheard, lost: () => { lost++; } }));
    await sleep(100);
    await take(root);
    for (let i = 0; i < 100 && lost === 0; i++) await sleep(20);
    assert.equal(lost, 1);
  });
}

// The real notices of the OS. On Windows, the step `outside` of the smoke test sees them. How many notices a few
// writes make depends on how busy the computer is: that they are gathered is checked above.
test('watch: the real file system', { skip: process.platform === 'win32' }, async (t: TestContext) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-watch-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const dir of ['.git', 'node_modules/y', 'docs']) await fs.mkdir(path.join(root, dir), { recursive: true });
  const told: string[][] = [];
  const stop = watch(root, { ...unheard, changed: (paths) => told.push(paths), lost: () => assert.fail('lost') });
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

/** Git as it is without the settings of this computer. */
function git(dir: string, ...args: string[]): void {
  const settings = { 'user.name': 'a', 'user.email': 'a@example.com', 'commit.gpgsign': 'false', 'core.hooksPath': 'none', 'init.defaultBranch': 'main' };
  execFileSync('git', [...Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}=${value}`]), ...args], { cwd: dir, stdio: 'pipe' });
}

/** On Windows another program (a virus scanner) may hold what is new for a moment. When it works at once, nothing else runs in between. */
async function persist(run: () => void): Promise<void> {
  for (let left = 20; ; left--) {
    try {
      return run();
    } catch (cause) {
      if (left === 0) throw cause;
    }
    await sleep(50);
  }
}

// Node's own watcher on Linux throws at the first one of these where no one can catch it, and is deaf to the folder after
// the others. In the app: the step `outside` of the smoke test.
for (const [what, { before = () => {}, act, places }] of Object.entries<{ before?: (root: string) => void; act: (root: string) => void | Promise<void>; places: string[] }>({
  'a folder is renamed, and a file takes its name at once': {
    act: async (root) => {
      await persist(() => renameSync(path.join(root, 'a'), path.join(root, 'c')));
      writeFileSync(path.join(root, 'a'), 'x');
    },
    places: ['c', 'c/b', 'other', ''],
  },
  'a folder is deleted, and made again at once': {
    act: async (root) => {
      rmSync(path.join(root, 'a'), { recursive: true, maxRetries: 10, retryDelay: 100 });
      await persist(() => mkdirSync(path.join(root, 'a', 'b'), { recursive: true }));
      writeFileSync(path.join(root, 'a', '1.md'), 'new');
    },
    places: ['a', 'a/b', 'other', ''],
  },
  'Git makes a folder a file, and a folder again': {
    before: (root) => {
      git(root, 'init', '-q');
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'a folder');
      git(root, 'checkout', '-q', '-b', 'file');
      git(root, 'rm', '-q', '-r', 'a');
      writeFileSync(path.join(root, 'a'), 'x');
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'a file');
      git(root, 'checkout', '-q', 'main');
    },
    act: (root) => {
      git(root, 'checkout', '-q', 'file');
      git(root, 'checkout', '-q', 'main');
    },
    places: ['a', 'a/b', 'other', ''],
  },
})) {
  test(`watch: ${what}: what is changed later is told`, async (t: TestContext) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-watch-'));
    let stop = (): void => {};
    t.after(() => {
      stop();
      return fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    for (const dir of ['a/b', 'other']) await fs.mkdir(path.join(root, dir), { recursive: true });
    for (const file of ['a/1.md', 'a/b/2.md', 'other/3.md']) await fs.writeFile(path.join(root, file), 'x');
    before(root);
    const told = new Set<string>();
    await new Promise<void>((standing) => {
      stop = watch(root, { changed: (paths) => paths.forEach((p) => told.add(p)), lost: () => assert.fail('lost'), standing });
    });
    await act(root);
    await sleep(500);
    for (const place of places) {
      const file = path.posix.join(place, 'later.md');
      await fs.writeFile(path.join(root, file), 'x');
      for (let i = 0; i < 100 && !told.has(file); i++) await sleep(20);
      assert.ok(told.has(file), `${file} is not among ${[...told].join(', ')}`);
    }
  });
}
