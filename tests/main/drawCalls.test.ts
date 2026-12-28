import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Drawing, Opening } from '../../src/core/api.ts';
import { EMPTY_DRAWING, pictureOf } from '../../src/core/drawings.ts';
import { createDrawCalls } from '../../src/main/drawCalls.ts';
import { listDrawings } from '../../src/main/drawingFiles.ts';
import type { Found } from '../../src/main/konaiDraw.ts';

const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-calls-')));
after(() => fs.rm(base, { recursive: true, force: true }));
let n = 0;

const program = { command: '/x/konai-draw', args: [] };
const ready: Found = { kind: 'ready', program, slow: false };

/** A project and what is around the calls, in the test's hands. Each answer of konai-draw is given by the test, or by auto. */
async function stage(files: string[] = []) {
  const root = path.join(base, String(++n));
  await fs.mkdir(path.join(root, 'asset/konai'), { recursive: true });
  for (const rel of files) await fs.writeFile(path.join(root, rel), EMPTY_DRAWING);
  /** What has happened, in its order. */
  const log: string[] = [];
  const bench = {
    root, log, chosen: '/x/konai-draw' as string | null, found: ready, how: 'opened' as Opening, keepFails: false, dialogFails: false,
    /** Resolves what is waited for; null: it is not held. */
    held: null as Promise<void> | null,
    all: [] as Drawing[],
  };
  /** As the real ones: they answer at once when they are stopped. */
  const answer = async <T>(signal: AbortSignal | undefined, value: T): Promise<T | { kind: 'stopped' }> => {
    if (signal?.aborted) return { kind: 'stopped' };
    const stopped = new Promise<{ kind: 'stopped' }>((resolve) => { signal?.addEventListener('abort', () => resolve({ kind: 'stopped' })); });
    return Promise.race([(bench.held ?? Promise.resolve()).then(() => value), stopped]);
  };
  const calls = createDrawCalls({
    draw: {
      find: async ({ again = false } = {}) => {
        log.push(`find ${again}`);
        await bench.held;
        return bench.found as typeof ready & { kind: 'ready' };
      },
      look: async (file, signal) => {
        log.push(`look ${file}`);
        return answer(signal, bench.found);
      },
      open: async (file, signal) => {
        log.push(`open ${file}`);
        const how = await answer(signal, bench.how);
        return typeof how === 'string' ? how : how.kind;
      },
    },
    root: () => root,
    pictures: () => ({
      get all() { return bench.all; },
      lookAtAll: async () => { log.push('all'); },
      lookSoon: async () => {
        bench.all = (await listDrawings(root)).map((drawing) => ({ drawing, picture: pictureOf(drawing)!, state: 'empty', making: false }));
        log.push('listed');
      },
    }),
    chooseFile: async () => {
      log.push('dialog');
      if (bench.dialogFails) throw new Error('no dialog');
      return bench.chosen;
    },
    keep: async (file) => {
      log.push(`keep ${file}`);
      if (bench.keepFails) throw new Error('not written');
    },
    onLooking: () => { log.push('looking'); },
  });
  return { bench, calls, log };
}

/** stage where look gives found. */
async function stageWith(found: Found) {
  const b = await stage();
  b.bench.found = found;
  return b;
}

test('a chosen konai-draw goes into the settings by the path that was chosen, and the pictures are made; an old one, too', async () => {
  for (const [found, kind, slow] of [[ready, 'ready', false], [{ kind: 'old', program, slow: true }, 'old', true]] as const) {
    const { bench, calls, log } = await stageWith(found);
    assert.deepEqual(await calls.chooseKonaiDraw(), { kind, slow, isKept: true });
    assert.deepEqual(log, ['dialog', 'looking', `look ${bench.chosen}`, `keep ${bench.chosen}`, 'all']);
  }
});

test('what is no konai-draw, or gives no answer, or was not chosen, changes nothing', async () => {
  for (const found of [{ kind: 'none' }, { kind: 'installer' }, { kind: 'otherApp' }, { kind: 'inFolder' }, { kind: 'notExecutable' }, { kind: 'noAnswer', program, slow: true }] as Found[]) {
    const { calls, log } = await stageWith(found);
    assert.deepEqual(await calls.chooseKonaiDraw(), { kind: found.kind, slow: found.kind === 'noAnswer', isKept: false });
    assert.deepEqual(log, ['dialog', 'looking', 'look /x/konai-draw'], found.kind);
  }
  const { bench, calls, log } = await stageWith(ready);
  bench.chosen = null;
  assert.equal(await calls.chooseKonaiDraw(), null);
  assert.deepEqual(log, ['dialog']);
});

test('settings that cannot be written: that is said, and the choice holds even so; another failure is an error', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const { bench, calls, log } = await stageWith(ready);
  bench.keepFails = true;
  assert.deepEqual(await calls.chooseKonaiDraw(), { kind: 'ready', slow: false, isKept: false });
  assert.equal(log.at(-1), 'all');
  assert.match(String(logged.mock.calls[0]?.arguments[0]), /not written/);
  bench.dialogFails = true;
  await assert.rejects(calls.chooseKonaiDraw(), /no dialog/);
});

test('stopWaiting: all that is waited for answers at once and does nothing any more; what is asked after it is not stopped', async () => {
  const { bench, calls, log } = await stageWith(ready);
  await fs.writeFile(path.join(bench.root, 'asset/konai/a.konai'), EMPTY_DRAWING);
  let go = (): void => {};
  bench.held = new Promise((resolve) => { go = resolve; });
  const all = Promise.all([calls.konaiDraw(true), calls.openDrawing('asset/konai/a.konai'), calls.chooseKonaiDraw()]);
  while (log.length < 5) await new Promise((resolve) => { setTimeout(resolve, 5); });
  calls.stopWaiting();
  assert.deepEqual(await all, ['stopped', 'stopped', null]);
  const later = calls.konaiDraw(false);
  go();
  assert.equal(await later, 'ready');
  assert.ok(!log.some((one) => one.startsWith('keep')), String(log));
  // Before konai-draw was asked, too: the file is looked at first.
  const early = calls.openDrawing('asset/konai/a.konai');
  const before = log.length;
  calls.stopWaiting();
  assert.equal(await early, 'stopped');
  assert.equal(log.length, before);
});

test('chosen again while the first is looked at: that goes on until another file is chosen, and only the last one counts', async () => {
  const { bench, calls, log } = await stageWith(ready);
  let go = (): void => {};
  bench.held = new Promise((resolve) => { go = resolve; });
  const looks = async (n: number): Promise<void> => {
    while (log.filter((one) => one.startsWith('look ')).length < n) await new Promise((resolve) => { setTimeout(resolve, 5); });
  };
  const first = calls.chooseKonaiDraw();
  await looks(1);
  bench.chosen = null;
  assert.equal(await calls.chooseKonaiDraw(), null);
  bench.chosen = '/y/konai-draw';
  const second = calls.chooseKonaiDraw();
  assert.equal(await first, null);
  await looks(2);
  go();
  assert.deepEqual(await second, { kind: 'ready', slow: false, isKept: true });
  assert.deepEqual(log.filter((one) => one.startsWith('keep')), ['keep /y/konai-draw']);
  // One that was cancelled ends no other.
  bench.held = new Promise((resolve) => { go = resolve; });
  bench.chosen = '/z/konai-draw';
  const third = calls.chooseKonaiDraw();
  await looks(3);
  bench.chosen = null;
  await calls.chooseKonaiDraw();
  go();
  assert.equal((await third)?.kind, 'ready');
  assert.equal(log.filter((one) => one.startsWith('keep')).at(-1), 'keep /z/konai-draw');
});

test('openDrawing: one start at a time for each drawing; after stopWaiting it is asked for anew', async () => {
  const { bench, calls, log } = await stage(['asset/konai/a.konai', 'asset/konai/b.konai']);
  let go = (): void => {};
  bench.held = new Promise((resolve) => { go = resolve; });
  const opens = (): string[] => log.filter((one) => one.startsWith('open')).map((one) => path.basename(one)).sort();
  const until = async (n: number): Promise<void> => { while (opens().length < n) await new Promise((resolve) => { setTimeout(resolve, 5); }); };
  const [a, b] = ['asset/konai/a.konai', 'asset/konai/b.konai'] as const;
  const all = Promise.all([calls.openDrawing(a), calls.openDrawing(a), calls.openDrawing(b)]);
  await until(2);
  const late = calls.openDrawing(a);
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.deepEqual(opens(), ['a.konai', 'b.konai']);
  calls.stopWaiting();
  const anew = calls.openDrawing(a);
  assert.deepEqual([...await all, await late], ['stopped', 'stopped', 'stopped', 'stopped']);
  await until(3);
  go();
  assert.equal(await anew, 'opened');
  assert.equal(await calls.openDrawing(a), 'opened');
  assert.deepEqual(opens(), ['a.konai', 'a.konai', 'a.konai', 'b.konai']);
});

test('openDrawing: only a drawing right in asset/konai/, and konai-draw gets the file itself', async (t) => {
  const { bench, calls, log } = await stage(['asset/konai/a.konai', 'asset/b.konai', 'asset/konai/run.sh', 'x.sh']);
  for (const rel of ['', 'x.sh', 'asset/b.konai', 'asset/konai/run.sh', 'asset/konai', 'asset/konai/gone.konai', '../a.konai', 'asset/konai/../../x.sh', path.join(bench.root, 'asset/konai/a.konai')]) {
    await assert.rejects(calls.openDrawing(rel), Error, rel);
  }
  assert.deepEqual(log, []);
  for (const how of ['opened', 'none', 'old', 'noAnswer', 'failed'] as const) {
    bench.how = how;
    assert.equal(await calls.openDrawing('asset/konai/a.konai'), how);
    assert.equal(log.at(-1), `open ${path.join(bench.root, 'asset', 'konai', 'a.konai')}`);
  }
  try {
    await fs.symlink('../../x.sh', path.join(bench.root, 'asset/konai/linked.konai'), 'file');
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    return t.skip('no right to make symlinks');
  }
  await assert.rejects(calls.openDrawing('asset/konai/linked.konai'));
});

test('newDrawing: it is in the list before the answer; one that is taken is, too, and nothing is made', async () => {
  const { bench, calls, log } = await stage(['asset/konai/Taken.konai']);
  const made = { kind: 'made', drawing: 'asset/konai/図 1.konai', picture: null };
  assert.deepEqual(await calls.newDrawing('図 1'), made);
  assert.deepEqual(log, ['listed']);
  assert.ok(bench.all.some(({ drawing }) => drawing === made.drawing));
  assert.equal(await fs.readFile(path.join(bench.root, made.drawing), 'utf8'), EMPTY_DRAWING);
  // It is known by now.
  assert.deepEqual(await calls.newDrawing('taken'), { kind: 'taken', drawing: 'asset/konai/Taken.konai', picture: null });
  assert.deepEqual(log, ['listed']);
  for (const name of ['', 'a/b', '../a', 'CON', 'a.']) await assert.rejects(calls.newDrawing(name), Error, name);
  assert.deepEqual((await fs.readdir(path.join(bench.root, 'asset/konai'))).sort(), ['Taken.konai', '図 1.konai']);
});
