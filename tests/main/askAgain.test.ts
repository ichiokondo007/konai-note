// drawingPictures.ts and konaiDraw.ts together, with the stand-in for konai-draw: one that gave no answer once, as the
// computer was busy, is asked again. The clock is in the test's hands.
import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { markOf } from '../../src/core/pngMark.ts';
import { createDrawingPictures } from '../../src/main/drawingPictures.ts';
import { createKonaiDraw } from '../../src/main/konaiDraw.ts';

const FAKE = path.resolve(import.meta.dirname, '../../scripts/smoke/fakeDraw.cjs');
const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-again-')));
after(() => fs.rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

const MINUTE = 60_000;
const drawn = (...elements: object[]): string => JSON.stringify({ type: 'konai-draw', version: 2, elements, appState: {}, files: {} });

async function until(what: string, test: () => boolean | Promise<boolean>): Promise<void> {
  const limit = performance.now() + MINUTE;
  while (!await test()) {
    assert.ok(performance.now() < limit, `${what}: it does not come`);
    await sleep(5);
  }
}

/** A project with these drawings. how: what the fake does (fakeDraw.cjs), until the test changes it. */
async function bench(t: TestContext, names: string[], how: string) {
  const root = await fs.mkdtemp(path.join(base, 'x'));
  await fs.mkdir(path.join(root, 'asset/konai'), { recursive: true });
  const save = (name: string, text: string): Promise<void> => fs.writeFile(path.join(root, `asset/konai/${name}.konai`), text);
  for (const name of names) await save(name, drawn({ name }));

  let time = 0;
  let timers: { run: () => void; at: number }[] = [];
  const program = { command: process.execPath, args: [FAKE], env: { FAKE_DRAW: how } };
  let asks = 0;
  const draw = createKonaiDraw({
    places: () => [], root: () => root, fixed: program, renderMs: MINUTE,
    // It is read each time that the program is asked, and only then.
    get aboutMs() {
      asks++;
      if (program.env.FAKE_DRAW !== 'hang') return MINUTE;
      // What that takes by the clock of the test.
      time += 30_000;
      return 300;
    },
  });
  t.after(() => draw.end());
  const failures: (string | null)[] = [];
  const start = () => {
    const pictures = createDrawingPictures({
      root, render: draw.render, onDrawings: () => {}, onDrawFailed: (why) => failures.push(why),
      later: (run, ms) => {
        const timer = { run, at: time + ms };
        timers.push(timer);
        return () => { timers = timers.filter((one) => one !== timer); };
      },
      now: () => time,
    });
    t.after(() => pictures.stop());
    return pictures;
  };
  const pictures = start();
  const rested = (): Promise<void> => until('the end', () => pictures.all.length === names.length && pictures.all.every(({ making }) => !making) && timers.length < 2);
  return {
    draw, start, pictures, failures, rested, save,
    asks: () => asks,
    /** From now on it does this. What it said it is, is remembered all the same: its file is as before. */
    now: (how: string) => { program.env.FAKE_DRAW = how; },
    /** Only the clock goes on. */
    pass: (ms: number) => {
      time += ms;
      const due = timers.filter(({ at }) => at <= time);
      timers = timers.filter(({ at }) => at > time);
      for (const { run } of due) run();
    },
    left: () => timers.map(({ at }) => at - time),
    made: async (): Promise<string[]> => {
      const made: string[] = [];
      for (const name of names) if (markOf(await fs.readFile(path.join(root, `asset/${name}.png`)).catch(() => new Uint8Array())) !== null) made.push(name);
      return made;
    },
  };
}

test('no answer at first: it is asked again when it is time, and the pictures are made, with no notice at all', async (t) => {
  const b = await bench(t, ['a', 'b', 'c'], 'hang');
  await b.pictures.lookAtAll();
  await b.rested();
  assert.deepEqual([b.asks(), b.failures, await b.made(), b.left()], [1, ['failed'], [], [MINUTE]]);
  b.now('new');
  b.pass(MINUTE);
  await until('the pictures', async () => (await b.made()).length === 3);
  await b.rested();
  assert.deepEqual([b.asks(), b.failures, b.left()], [2, ['failed', null], []]);
});

test('no answer again: it is asked once for all drawings whose time is up, each time', async (t) => {
  const b = await bench(t, ['a', 'b', 'c'], 'hang');
  await b.pictures.lookAtAll();
  await b.rested();
  for (const [i, minutes] of [1, 2, 4].entries()) {
    assert.deepEqual(b.left(), [minutes * MINUTE]);
    b.pass(minutes * MINUTE);
    await until('the question', () => b.asks() === 2 + i);
    // The others are due at once, and fail without another question.
    for (;;) {
      await b.rested();
      if (b.left()[0] !== 0) break;
      b.pass(0);
      await until('the look', () => b.left().length === 1 && b.left()[0] !== 0);
    }
    assert.equal(b.asks(), 2 + i);
  }
});

test('no answer: a save, or a notice, does not have it asked again', async (t) => {
  const b = await bench(t, ['a', 'b'], 'hang');
  await b.pictures.lookAtAll();
  await b.rested();
  b.now('new');
  for (let i = 0; i < 3; i++) {
    await b.save('a', drawn({ i }));
    b.pictures.changed(['asset/konai/a.konai']);
    b.pass(500);
    await b.pictures.lookAtAll();
    await b.rested();
  }
  assert.deepEqual([b.asks(), await b.made()], [1, []]);
});

test('no answer: a person who asks for the picture has it asked again, each time', async (t) => {
  const b = await bench(t, ['a'], 'hang');
  await b.pictures.lookAtAll();
  await b.rested();
  assert.equal(await b.pictures.redraw('asset/konai/a.konai'), 'failed');
  assert.equal(b.asks(), 2);
  b.now('new');
  assert.equal(await b.pictures.redraw('asset/konai/a.konai'), 'made');
  assert.equal(b.asks(), 3);
});

test('one that is ready, or old, is not asked again: not when it is time, and not for a person', async (t) => {
  for (const how of ['new', 'old']) {
    const b = await bench(t, ['a'], how);
    assert.equal((await b.draw.find()).kind, how === 'new' ? 'ready' : 'old');
    b.now('renderFails');
    await b.pictures.lookAtAll();
    await b.rested();
    b.pass(MINUTE);
    await until('the try', () => b.left()[0] === 2 * MINUTE);
    assert.equal(await b.pictures.redraw('asset/konai/a.konai'), 'failed');
    assert.equal(b.asks(), 1, how);
  }
});

test('stopped while it is asked again: nothing is written, and the answer is there for the next folder', async (t) => {
  const b = await bench(t, ['a'], 'hang');
  await b.pictures.lookAtAll();
  await b.rested();
  b.now('new');
  b.pass(MINUTE);
  await until('the question', () => b.asks() === 2);
  await b.pictures.stop();
  assert.equal((await b.draw.find()).kind, 'ready');
  assert.deepEqual([await b.made(), b.left()], [[], []]);
  await b.start().lookAtAll();
  await until('the picture', async () => (await b.made()).length === 1);
  assert.equal(b.asks(), 2);
});
