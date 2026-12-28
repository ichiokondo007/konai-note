import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Drawing } from '../../src/core/api.ts';
import { drawingContent, EMPTY_DRAWING } from '../../src/core/drawings.ts';
import { markOf, withMark } from '../../src/core/pngMark.ts';
import { createDrawingPictures } from '../../src/main/drawingPictures.ts';

const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-pictures-')));
after(() => fs.rm(base, { recursive: true, force: true }));
let n = 0;

/** A PNG of one pixel; what follows its end tells one from another. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const png = (name: string): Uint8Array => Buffer.concat([PIXEL, Buffer.from(name)]);
const drawn = (what: string, zoom = 1): string => JSON.stringify({ type: 'konai-draw', version: 2, elements: [{ what }], appState: { zoom }, files: {} });
function hashOf(text: string): string {
  const content = drawingContent(text);
  assert.ok(content.kind === 'drawn');
  return createHash('sha256').update(content.content).digest('hex');
}
/** The picture that was made of a drawing with this text. */
const madeOf = (text: string, name = 'before'): Uint8Array => withMark(png(name), hashOf(text));

interface Render { file: string; text: string; signal: AbortSignal; isAnew: boolean; answer(how: Uint8Array | 'none' | 'noAnswer' | 'failed'): void }

/** Waits for what comes of files being read and written, and not for a time. */
async function until(what: string, test: () => boolean | Promise<boolean>): Promise<void> {
  const limit = performance.now() + 20_000;
  while (!await test()) {
    assert.ok(performance.now() < limit, `${what}: it does not come`);
    // Not at once: on Windows a file that is read all the time cannot be replaced.
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
}

/** A project, konai-draw and the clock in the test's hands. auto: what konai-draw gives by itself. */
async function bench(files: Record<string, string | Uint8Array> = {}) {
  const root = path.join(base, String(++n), 'proj');
  await fs.mkdir(path.join(root, 'asset/konai'), { recursive: true });
  const at = (rel: string): string => path.join(root, rel);
  const put = async (rel: string, data: string | Uint8Array): Promise<void> => {
    await fs.mkdir(path.dirname(at(rel)), { recursive: true });
    await fs.writeFile(at(rel), data);
  };
  for (const [rel, data] of Object.entries(files)) await put(rel, data);

  const renders: Render[] = [];
  const lists: Drawing[][] = [];
  const failures: string[] = [];
  /** All that onDrawFailed was given. */
  const said: (string | null)[] = [];
  let timers: { run: () => void; at: number; ms: number }[] = [];
  let time = 0;
  const auto: { how: ((text: string) => Uint8Array | 'none' | 'noAnswer' | 'failed') | null } = { how: null };
  const start = () => createDrawingPictures({
    root,
    render: async (file, signal, isAnew = false) => {
      const text = await fs.readFile(file, 'utf8');
      return new Promise((resolve) => {
        renders.push({ file, text, signal, isAnew, answer: resolve });
        if (auto.how) resolve(auto.how(text));
      });
    },
    onDrawings: (all) => lists.push(all),
    onDrawFailed: (why) => {
      said.push(why);
      if (why !== null) failures.push(why);
    },
    later: (run, ms) => {
      const timer = { run, at: time + ms, ms };
      timers.push(timer);
      return () => { timers = timers.filter((one) => one !== timer); };
    },
    now: () => time,
  });
  const pictures = start();
  const bench = {
    root, put, renders, lists, failures, said, pictures, start, auto,
    remove: (rel: string) => fs.rm(at(rel)),
    /** In how many ms each timer is up that waits for quiet. */
    waiting: () => timers.filter(({ ms }) => ms <= 500).map(({ at }) => at - time),
    /** The same for those that have what has failed tried again. */
    again: () => timers.filter(({ ms }) => ms > 500).map(({ at }) => at - time),
    /** The clock goes on, and no timer is up: what is seen then comes of notices only. */
    skip: (ms: number) => { time += ms; },
    pass: (ms: number) => {
      time += ms;
      const due = timers.filter(({ at }) => at <= time);
      timers = timers.filter(({ at }) => at > time);
      for (const { run } of due) run();
    },
    timeUp: () => bench.pass(Math.max(0, ...bench.waiting())),
    bytes: async (rel: string): Promise<Uint8Array | null> => fs.readFile(at(rel)).catch(() => null),
    markAt: async (rel: string): Promise<string | null> => markOf(await fs.readFile(at(rel)).catch(() => new Uint8Array())),
    render: async (i: number): Promise<Render> => {
      await until(`render ${i}`, () => renders.length > i);
      return renders[i]!;
    },
    /** All is looked at, nothing waits or is drawn, and no notice of what was done until now can come any more. */
    rest: async () => {
      await pictures.lookAtAll();
      await until('rest', () => pictures.all.every(({ making }) => !making));
      time += 60_000;
    },
    /** What the watcher has caused is looked at and drawn: a drawing that is not known is looked for, and no more. */
    looked: async () => {
      await pictures.redraw('');
      await until('the pictures', () => pictures.all.every(({ making }) => !making));
    },
    /** What the watcher tells, and that nothing more comes. */
    change: (...paths: string[]) => {
      pictures.changed(paths);
      bench.timeUp();
    },
  };
  return bench;
}

const D = 'asset/konai/a.konai';
const P = 'asset/a.png';
/** All that was drawn, by the text of the drawing. */
const texts = ({ renders }: { renders: Render[] }): string[] => renders.map(({ text }) => text);

test('three changes in a row are drawn once, with the last content', async () => {
  const b = await bench({ [D]: drawn('0'), [P]: madeOf(drawn('0')) });
  await b.rest();
  for (const what of ['1', '2', '3']) {
    await b.put(D, drawn(what));
    b.pictures.changed([D]);
    assert.deepEqual(b.waiting(), [500]);
  }
  assert.equal(b.renders.length, 0);
  b.timeUp();
  (await b.render(0)).answer(png('new'));
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('3')));
  await b.rest();
  assert.deepEqual(texts(b), [drawn('3')]);
  assert.deepEqual(await b.bytes(P), Buffer.from(madeOf(drawn('3'), 'new')));
  assert.deepEqual(await fs.readdir(path.join(b.root, 'asset')), ['a.png', 'konai']);
});

test('the first picture of a drawing is not put off by a notice that comes while it is drawn', async () => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const first = await b.render(0);
  b.pictures.changed([D]);
  first.answer(png('new'));
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('1')));
  b.timeUp();
  await b.rest();
  assert.equal(b.renders.length, 1);
});

test('changed while it is drawn: the first picture is thrown away, and the last content stays', async () => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const first = await b.render(0);
  await b.put(D, drawn('2'));
  b.change(D);
  first.answer(png('old'));
  const second = await b.render(1);
  assert.equal(await b.bytes(P), null);
  second.answer(png('new'));
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('2')));
  await b.rest();
  assert.deepEqual(texts(b), [drawn('1'), drawn('2')]);
});

test('changed while it is drawn, and that fails: it is drawn again, and no one is told', async () => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const first = await b.render(0);
  await b.put(D, drawn('2'));
  first.answer('failed');
  (await b.render(1)).answer(png('new'));
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('2')));
  assert.deepEqual(b.failures, []);
});

test('gone while it is drawn: nothing is written, and no one is told', async () => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  await b.remove(D);
  render.answer(png('late'));
  await until('the end', () => b.lists.at(-1)!.length === 0);
  assert.deepEqual([await b.bytes(P), b.failures], [null, []]);
});

test('a picture that comes from outside while it is drawn stays: one with the right mark, and one with none', async () => {
  for (const pulled of [madeOf(drawn('1'), 'pulled'), png('a person has made it')]) {
    const b = await bench({ [D]: drawn('0'), [P]: madeOf(drawn('0')) });
    await b.rest();
    await b.put(D, drawn('1'));
    b.change(D);
    const render = await b.render(0);
    await b.put(P, pulled);
    render.answer(png('ours'));
    await b.rest();
    assert.deepEqual(await b.bytes(P), Buffer.from(pulled));
    assert.equal(b.renders.length, 1);
  }
});

test('a picture that comes right before the write stays as well', async (t) => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  const pulled = madeOf(drawn('1'), 'pulled');
  // When the new file is on the disk, beside its place.
  const { writeFile } = fs;
  t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof writeFile>) => {
    await writeFile(...args);
    if (String(args[0]).endsWith('.tmp')) await writeFile(path.join(b.root, P), pulled);
  });
  render.answer(png('ours'));
  await until('the end', () => !b.pictures.all[0]!.making);
  assert.deepEqual(await b.bytes(P), Buffer.from(pulled));
  assert.deepEqual(await fs.readdir(path.join(b.root, 'asset')), ['a.png', 'konai']);
});

test('saved with another place in view only: nothing is drawn', async () => {
  const b = await bench({ [D]: drawn('1', 1), [P]: madeOf(drawn('1')) });
  await b.rest();
  await b.put(D, drawn('1', 3));
  b.change(D);
  await b.rest();
  assert.equal(b.renders.length, 0);
});

test('while note was not running: only what is old by its mark is drawn', async () => {
  const files = {
    // Pulled as a pair, and then only the drawing was changed.
    'asset/konai/changed.konai': drawn('2'), 'asset/changed.png': madeOf(drawn('1')),
    // note was gone before the picture was written.
    'asset/konai/none.konai': drawn('3'),
    // As cloned.
    'asset/konai/right.konai': drawn('4'), 'asset/right.png': madeOf(drawn('4')),
    // Made by a person, or by another version of note.
    'asset/konai/unmarked.konai': drawn('5'), 'asset/unmarked.png': png('own'),
  };
  const b = await bench(files);
  b.auto.how = png;
  await b.rest();
  assert.deepEqual(texts(b), [drawn('2'), drawn('3')]);
  assert.deepEqual([await b.markAt('asset/changed.png'), await b.markAt('asset/none.png')], [hashOf(drawn('2')), hashOf(drawn('3'))]);
  assert.deepEqual(await b.bytes('asset/right.png'), Buffer.from(files['asset/right.png']));
  assert.deepEqual(await b.bytes('asset/unmarked.png'), Buffer.from(png('own')));
  // The next start finds nothing to do.
  const next = b.start();
  await next.lookAtAll();
  assert.deepEqual([next.all.length, next.all.some(({ making }) => making), b.renders.length], [4, false, 2]);
});

test('a picture with no mark: drawn when only its drawing has changed, also when that is seen by lookAtAll', async () => {
  for (const seenBy of ['notice', 'look'] as const) {
    const b = await bench({ [D]: drawn('1'), [P]: png('own') });
    b.auto.how = png;
    await b.rest();
    assert.equal(b.renders.length, 0);
    await b.put(D, drawn('2'));
    if (seenBy === 'notice') b.change(D);
    else void b.pictures.lookAtAll();
    await until('the picture', async () => await b.markAt(P) === hashOf(drawn('2')));
  }
});

test('a picture with no mark: not drawn when both have changed, whichever is seen first', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: png('1') });
  b.auto.how = png;
  await b.rest();
  await b.put(D, drawn('2'));
  await b.put(P, png('2'));
  b.change(D, P);
  await b.rest();
  // The picture first, and looked at while the notices still come: what is seen between is no pair.
  await b.put(P, png('3'));
  b.pictures.changed([P]);
  await b.pictures.lookAtAll();
  await b.put(D, drawn('3'));
  b.change(D);
  await b.rest();
  assert.deepEqual([b.renders.length, await b.bytes(P)], [0, Buffer.from(png('3'))]);
  // From here on they are a pair.
  await b.put(D, drawn('4'));
  b.change(D);
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('4')));
});

test('a picture with no mark: half a drawing in between is no change of it', async () => {
  const b = await bench({ [D]: drawn('1').slice(0, 20), [P]: png('own') });
  for (const text of [drawn('1'), drawn('1').slice(0, 20), drawn('1')]) {
    await b.rest();
    await b.put(D, text);
    b.change(D);
  }
  await b.rest();
  assert.deepEqual([b.renders.length, await b.bytes(P)], [0, Buffer.from(png('own'))]);
});

test('a picture with no mark: a failure does not forget that its drawing has changed', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: png('own') });
  await b.rest();
  b.auto.how = () => 'none';
  await b.put(D, drawn('2'));
  b.change(D);
  await until('the failure', () => b.failures.length === 1);
  b.auto.how = png;
  await b.rest();
  assert.equal(await b.markAt(P), hashOf(drawn('2')));
});

test('an empty drawing, and what is none, are not drawn, and their pictures stay', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')), 'asset/konai/b.konai': 'x', 'asset/b.png': png('b') });
  await b.rest();
  await b.put(D, EMPTY_DRAWING);
  b.change(D);
  await b.rest();
  assert.deepEqual(b.pictures.all, [
    { drawing: D, picture: P, state: 'empty', making: false },
    { drawing: 'asset/konai/b.konai', picture: 'asset/b.png', state: 'notDrawing', making: false },
  ]);
  assert.deepEqual([await b.pictures.redraw(D), await b.pictures.redraw('asset/konai/b.konai')], ['empty', 'notDrawing']);
  assert.deepEqual([await b.bytes(P), await b.bytes('asset/b.png'), b.renders.length], [Buffer.from(madeOf(drawn('1'))), Buffer.from(png('b')), 0]);
});

test('a notice of a folder only, or of nothing, and a watcher that is back: what has changed is found', async () => {
  const b = await bench({ [D]: drawn('0'), [P]: madeOf(drawn('0')) });
  b.auto.how = png;
  await b.rest();
  const ways: [string, () => void][] = [
    ['asset', () => b.change('asset')], ['asset/konai', () => b.change('asset/konai')], ['the project', () => b.change('')], ['nothing', () => b.change()],
    ['the picture', () => b.change(P)], ['back', () => void b.pictures.lookAtAll()],
  ];
  for (const [name, tell] of ways) {
    await b.put(D, drawn(name));
    tell();
    await until(name, async () => await b.markAt(P) === hashOf(drawn(name)));
    await b.rest();
  }
  // A picture that is gone is made again.
  await b.remove(P);
  b.change(P);
  await until('the picture', async () => await b.bytes(P) !== null);
});

test('what is no drawing or picture of one is not looked at', async () => {
  const b = await bench();
  b.pictures.changed(['docs/a.md', 'asset/a.svg', 'asset2', 'docs/asset/konai/x.konai', 'asset/konai/deep/x.konai', 'asset/deep/a.png']);
  assert.deepEqual(b.waiting(), []);
});

test('no watcher: the drawings are listed all the same; a folder, or a link out of the project, is none', async (t) => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')), 'asset/konai/図 #1.konai': EMPTY_DRAWING, 'asset/konai/x.md': 'x', 'asset/konai/U.KONAI': 'x', 'docs/y.konai': drawn('y') });
  assert.deepEqual([b.pictures.all, b.lists], [[], []]);
  await fs.mkdir(path.join(b.root, 'asset/konai/dir.konai'));
  await fs.writeFile(path.join(b.root, '../outside.konai'), drawn('x'));
  await fs.symlink(path.join(b.root, '../outside.konai'), path.join(b.root, 'asset/konai/out.konai'), 'file').catch((err: unknown) => {
    if (process.platform !== 'win32') throw err;
    t.diagnostic('no right to make symlinks');
  });
  await b.pictures.lookAtAll();
  const all = [
    { drawing: D, picture: P, state: 'drawn', making: false },
    { drawing: 'asset/konai/図 #1.konai', picture: 'asset/図 #1.png', state: 'empty', making: false },
  ];
  assert.deepEqual([b.pictures.all, b.lists, b.renders.length], [all, [all], 0]);
});

test('no folder for drawings, or one in other capitals: there are none, on every OS', async () => {
  for (const folder of ['', 'asset', 'Asset/konai', 'asset/Konai']) {
    const b = await bench();
    await fs.rm(path.join(b.root, 'asset'), { recursive: true });
    if (folder !== '') await b.put(`${folder}/a.konai`, drawn('1'));
    await b.pictures.lookAtAll();
    assert.deepEqual([b.pictures.all, b.renders.length], [[], 0], folder);
  }
});

test('a drawing is deleted or gets another name: the list follows, and its picture stays', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')), 'asset/konai/b.konai': drawn('b'), 'asset/b.png': madeOf(drawn('b')) });
  b.auto.how = png;
  await b.rest();
  await b.remove(D);
  await fs.rename(path.join(b.root, 'asset/konai/b.konai'), path.join(b.root, 'asset/konai/c.konai'));
  b.change(D, 'asset/konai/b.konai', 'asset/konai/c.konai');
  await b.rest();
  assert.deepEqual(b.pictures.all, [{ drawing: 'asset/konai/c.konai', picture: 'asset/c.png', state: 'drawn', making: false }]);
  assert.deepEqual(b.lists.at(-1), b.pictures.all);
  assert.deepEqual([await b.bytes(P), await b.bytes('asset/b.png')], [Buffer.from(madeOf(drawn('1'))), Buffer.from(madeOf(drawn('b')))]);
  assert.deepEqual(texts(b), [drawn('b')]);
});

test('stop: nothing is written or told after it, and what was asked for has failed', async () => {
  const b = await bench({ [D]: drawn('1'), 'asset/konai/b.konai': drawn('b') });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  const asked = b.pictures.redraw('asset/konai/b.konai');
  await until('the wait', () => b.lists.length > 0);
  b.pictures.changed([D]);
  const told = b.lists.length;
  const over = b.pictures.stop();
  assert.deepEqual([render.signal.aborted, b.waiting()], [true, []]);
  render.answer(png('late'));
  await over;
  assert.deepEqual([await asked, await b.pictures.redraw(D)], ['failed', 'failed']);
  b.pictures.changed([D]);
  assert.deepEqual(b.waiting(), []);
  await b.pictures.lookAtAll();
  assert.deepEqual([await b.bytes(P), await b.bytes('asset/b.png'), b.renders.length, b.lists.length, b.failures], [null, null, 1, told, []]);
});

test('stop: also while a look or a write is on its way', async (t) => {
  const looked = await bench({ [D]: drawn('1') });
  const look = looked.pictures.lookAtAll();
  void looked.pictures.stop();
  await look;
  assert.deepEqual([looked.lists, looked.renders], [[], []]);

  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  const { writeFile } = fs;
  let over: Promise<void> | null = null;
  t.mock.method(fs, 'writeFile', async (...args: Parameters<typeof writeFile>) => {
    await writeFile(...args);
    over = b.pictures.stop();
  });
  render.answer(png('late'));
  await until('the write', () => over !== null);
  await over;
  assert.deepEqual(await fs.readdir(path.join(b.root, 'asset')), ['konai']);
});

test('no konai-draw: told once for ten drawings, and again when it has drawn and then fails', async () => {
  const names = Array.from({ length: 10 }, (_, i) => `asset/konai/${i}.konai`);
  const b = await bench(Object.fromEntries(names.map((name) => [name, drawn(name)])));
  b.auto.how = () => 'none';
  await b.rest();
  assert.deepEqual([b.renders.length, b.failures], [10, ['none']]);
  await b.rest();
  assert.deepEqual(b.failures, ['none']);
  // It was installed: found at the next change, whatever that is of.
  b.auto.how = png;
  await b.put(names[0]!, drawn('new'));
  b.change(names[0]!);
  await until('all pictures', async () => (await fs.readdir(path.join(b.root, 'asset'))).filter((name) => name.endsWith('.png')).length === 10);
  await b.rest();
  assert.deepEqual(b.failures, ['none']);
  b.auto.how = () => 'none';
  for (const what of ['newer', 'newest']) {
    await b.put(names[1]!, drawn(what));
    b.change(names[1]!);
    await b.rest();
  }
  assert.deepEqual(b.failures, ['none', 'none']);
  // Another reason is another word.
  b.auto.how = () => 'failed';
  await b.rest();
  assert.deepEqual(b.failures, ['none', 'none', 'failed']);
});

test('a drawing that can never be drawn: not told again for each other one that is, and it comes after them', async () => {
  const b = await bench({ [D]: drawn('bad'), 'asset/konai/b.konai': drawn('b') });
  b.auto.how = (text) => (text === drawn('bad') ? 'failed' : png(text));
  await b.rest();
  assert.deepEqual([texts(b), b.failures], [[drawn('bad'), drawn('b')], ['failed']]);
  await b.put('asset/konai/b.konai', drawn('c'));
  b.change('asset/konai/b.konai');
  await b.rest();
  assert.equal(b.renders[2]!.text, drawn('c'));
  assert.deepEqual(b.failures, ['failed']);
  // Changed, and still not to be drawn: that is news.
  b.auto.how = (text) => (text === drawn('c') ? png(text) : 'failed');
  await b.put(D, drawn('worse'));
  b.change(D);
  await b.rest();
  assert.deepEqual(b.failures, ['failed', 'failed']);
});

test('a failure that was told is over when it is made, and that is told once', async () => {
  const b = await failing([D], 'failed');
  assert.deepEqual(b.said, ['failed']);
  b.auto.how = png;
  for (const what of ['good', 'better']) {
    await b.put(D, drawn(what));
    b.change(D);
    await b.rest();
  }
  assert.deepEqual(b.said, ['failed', null]);
  // It is news again.
  b.auto.how = () => 'failed';
  await b.put(D, drawn('bad'));
  b.change(D);
  await b.rest();
  assert.deepEqual(b.said, ['failed', null, 'failed']);
});

test('a failure is over when none is left: not while another one is still not made', async () => {
  const B = 'asset/konai/b.konai';
  const b = await failing([D, B], 'none');
  b.auto.how = (text) => (text === drawn(B) ? 'failed' : png(text));
  await b.rest();
  assert.deepEqual(b.said, ['none', 'failed']);
  b.auto.how = png;
  await b.rest();
  assert.deepEqual(b.said, ['none', 'failed', null]);
});

test('a failure is over also when its drawing is deleted, or is empty now, and when its picture came from outside', async () => {
  const ways: Record<string, (b: Awaited<ReturnType<typeof bench>>) => Promise<void>> = {
    deleted: (b) => b.remove(D), empty: (b) => b.put(D, EMPTY_DRAWING), outside: (b) => b.put(P, madeOf(drawn(D))),
  };
  for (const [way, how] of Object.entries(ways)) {
    const b = await failing([D], 'failed');
    b.skip(MINUTE);
    await how(b);
    b.change(D, P);
    await b.looked();
    assert.deepEqual(b.said, ['failed', null], way);
  }
});

test('a failure that only the one who asked was told is over as well, however it is made then', async () => {
  for (const isAsked of [true, false]) {
    const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')) });
    await b.rest();
    b.auto.how = () => 'failed';
    assert.equal(await b.pictures.redraw(D), 'failed');
    assert.deepEqual(b.said, []);
    b.auto.how = png;
    if (isAsked) assert.equal(await b.pictures.redraw(D), 'made');
    else {
      await b.put(D, drawn('2'));
      b.change(D);
    }
    await b.rest();
    assert.deepEqual(b.said, [null]);
  }
});

test('making: only while it waits or is drawn, and not after a failure', async () => {
  const b = await bench({ [D]: drawn('1'), 'asset/konai/b.konai': drawn('b'), 'asset/konai/c.konai': drawn('c'), 'asset/c.png': madeOf(drawn('c')) });
  const making = (): boolean[] => b.lists.at(-1)!.map((one) => one.making);
  await b.pictures.lookAtAll();
  assert.deepEqual(making(), [true, true, false]);
  (await b.render(0)).answer('failed');
  const second = await b.render(1);
  assert.deepEqual(making(), [false, true, false]);
  second.answer(png('b'));
  await until('the end', () => !making().includes(true));
  assert.deepEqual([b.renders.length, b.failures], [2, ['failed']]);
});

test('one at a time, and nothing else waits for it: the list goes on, and what is asked for comes next', async () => {
  const b = await bench({ [D]: drawn('1'), 'asset/konai/b.konai': drawn('b'), 'asset/konai/c.konai': drawn('c') });
  await b.pictures.lookAtAll();
  const first = await b.render(0);
  const asked = b.pictures.redraw('asset/konai/c.konai');
  await b.put('asset/konai/d.konai', EMPTY_DRAWING);
  await b.pictures.lookAtAll();
  assert.deepEqual([b.pictures.all.length, b.renders.length], [4, 1]);
  first.answer(png('1'));
  (await b.render(1)).answer(png('c'));
  assert.equal(await asked, 'made');
  (await b.render(2)).answer(png('b'));
  await b.rest();
  assert.deepEqual(texts(b), [drawn('1'), drawn('c'), drawn('b')]);
});

test('redraw: draws whatever the mark says, and gives how it went', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')), 'asset/konai/own.konai': drawn('2'), 'asset/own.png': png('own') });
  await b.rest();
  const answers: [Uint8Array | 'none' | 'failed', string][] = [[png('before'), 'same'], [png('other'), 'made'], ['none', 'none'], ['failed', 'failed'], [Buffer.from('no PNG'), 'failed']];
  const errors = test.mock.method(console, 'error', () => {});
  try {
    for (const [i, [answer, wanted]] of answers.entries()) {
      const asked = b.pictures.redraw(D);
      (await b.render(i)).answer(answer);
      assert.equal(await asked, wanted);
    }
  } finally {
    errors.mock.restore();
  }
  assert.deepEqual(await b.bytes(P), Buffer.from(madeOf(drawn('1'), 'other')));
  // The person asks for it: also in place of one with no mark. No one is told of what was asked for.
  const asked = b.pictures.redraw('asset/konai/own.konai');
  (await b.render(answers.length)).answer(png('new'));
  assert.deepEqual([await asked, await b.markAt('asset/own.png'), b.failures], ['made', hashOf(drawn('2')), []]);
});

test('redraw: changed while it is drawn, it is drawn again; a picture from outside stays', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: png('own') });
  await b.rest();
  const asked = b.pictures.redraw(D);
  const first = await b.render(0);
  await b.put(D, drawn('2'));
  first.answer(png('old'));
  const second = await b.render(1);
  await b.put(P, png('pulled'));
  second.answer(png('new'));
  assert.equal(await asked, 'same');
  assert.deepEqual([await b.bytes(P), b.renders.length], [Buffer.from(png('pulled')), 2]);
});

test('redraw: a drawing that is new is found, and made by itself before; what is none is refused', async () => {
  const b = await bench();
  await b.pictures.lookAtAll();
  await b.put(D, drawn('1'));
  b.auto.how = png;
  assert.equal(await b.pictures.redraw(D), 'same');
  assert.deepEqual([b.renders.length, await b.markAt(P)], [2, hashOf(drawn('1'))]);
  await b.put('docs/x.konai', drawn('x'));
  for (const drawing of ['asset/konai/gone.konai', 'docs/x.konai', '../x.konai', '', P]) assert.equal(await b.pictures.redraw(drawing), 'failed', drawing);
  assert.equal(b.renders.length, 2);
});

test('one bad file does not stop the others: a picture that may not be written is not even drawn', async (t) => {
  const b = await bench({ [D]: drawn('1'), 'asset/A.png': png('own'), 'asset/konai/b.konai': drawn('b'), 'asset/konai/c.konai': drawn('c') });
  await fs.mkdir(path.join(b.root, 'asset/b.png'));
  await fs.symlink(path.join(b.root, 'asset/A.png'), path.join(b.root, 'asset/bl.png'), 'file').then(() => b.put('asset/konai/bl.konai', drawn('l')), (err: unknown) => {
    if (process.platform !== 'win32') throw err;
    t.diagnostic('no right to make symlinks');
  });
  b.auto.how = png;
  await b.rest();
  assert.deepEqual([texts(b), b.failures], [[drawn('c')], ['failed']]);
  assert.equal(await b.markAt('asset/c.png'), hashOf(drawn('c')));
  assert.deepEqual([await b.bytes('asset/A.png'), await b.pictures.redraw(D)], [Buffer.from(png('own')), 'failed']);
});

/** A picture that no note has made is pulled with its drawing: it stays. first: what is done when only the picture is there. */
async function pull(b: Awaited<ReturnType<typeof bench>>, picture: Uint8Array, first: () => Promise<void>): Promise<void> {
  await b.put(P, picture);
  await first();
  await b.put(D, drawn('pulled'));
  b.change(P, D);
  await b.looked();
  await b.rest();
  assert.deepEqual(await b.bytes(P), Buffer.from(picture));
}

test('half a pull is no pair: the picture is seen by a look before its notice comes', async () => {
  for (const before of [png('own'), madeOf(drawn('1'))]) {
    const b = await bench({ [D]: drawn('1'), [P]: before });
    b.auto.how = png;
    await b.rest();
    await pull(b, png('pulled'), () => b.pictures.lookAtAll());
  }
});

test('half a pull is no pair: the picture is first seen when another one is about to be written', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: png('own') });
  await b.rest();
  await b.put(D, drawn('2'));
  b.change(D);
  const render = await b.render(0);
  await pull(b, png('pulled'), async () => {
    render.answer(png('ours'));
    b.auto.how = png;
    await until('the end', () => !b.pictures.all[0]!.making);
  });
});

test('half a pull is no pair: a picture with a mark is not drawn over from the drawing before it', async () => {
  const pulled = madeOf(drawn('pulled'), 'pulled');
  // Seen by a look right before its notice; the notice comes while it is drawn.
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')) });
  await b.rest();
  await pull(b, pulled, async () => {
    await b.pictures.lookAtAll();
    const render = await b.render(0);
    b.pictures.changed([P]);
    render.answer(png('ours'));
    await until('the end', () => !b.pictures.all[0]!.making);
  });
  // It was the turn of a drawing that had waited.
  const c = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('0')), 'asset/konai/0.konai': drawn('first') });
  await c.pictures.lookAtAll();
  const first = await c.render(0);
  await pull(c, pulled, async () => {
    c.auto.how = png;
    first.answer(png('first'));
    await until('the end', () => !c.pictures.all[1]!.making);
  });
});

test('half a pull is no pair: while it waits, any notice holds the look back', async () => {
  for (const pulled of [png('pulled'), madeOf(drawn('pulled'), 'pulled')]) {
    const b = await bench({ [D]: drawn('1'), [P]: png('own') });
    b.auto.how = png;
    await b.rest();
    await pull(b, pulled, async () => {
      b.pictures.changed([P]);
      for (let i = 0; i < 5; i++) {
        b.pass(400);
        b.pictures.changed(['asset/icons/1.svg']);
        await b.looked();
      }
      assert.deepEqual(b.waiting(), [500]);
    });
    assert.equal(b.renders.length, 0);
  }
});

test('half a pull is no pair: one that takes long, with a pause right before the drawing', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: png('own') });
  b.auto.how = png;
  await b.rest();
  await pull(b, png('pulled'), async () => {
    b.pictures.changed([P]);
    // Other files, for 16 s: the look at the limit of 10 s sees the picture.
    for (let i = 0; i < 40; i++) {
      b.pass(400);
      b.pictures.changed(['src/x.ts']);
      await b.looked();
    }
    b.timeUp();
    await b.looked();
    assert.deepEqual(b.waiting(), []);
  });
  assert.equal(b.renders.length, 0);
});

test('a folder that is never quiet is looked at every 10 s; what is new then is no pair yet', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')) });
  b.auto.how = png;
  await b.rest();
  /** Notices for 10 s, up to the look that does not wait any longer. */
  const busy = async (): Promise<void> => {
    for (let i = 0; i < 24; i++) {
      b.pass(400);
      b.pictures.changed(['log.txt']);
    }
    b.pass(300);
    b.pictures.changed(['log.txt']);
    assert.ok(b.waiting()[0]! < 500, String(b.waiting()));
    b.timeUp();
    await b.looked();
  };
  await b.put(D, drawn('2'));
  b.pictures.changed([D]);
  await busy();
  assert.equal(await b.markAt(P), hashOf(drawn('2')));
  // A picture from outside is left alone at the first of these looks, and made when it was there for a while.
  await b.put(P, madeOf(drawn('other'), 'pulled'));
  b.pictures.changed([P]);
  await busy();
  assert.equal(b.renders.length, 1);
  await busy();
  assert.deepEqual([b.renders.length, await b.markAt(P)], [2, hashOf(drawn('2'))]);
  // One with no mark is never taken for a pair here. It is when all is quiet.
  await b.put(P, png('own'));
  b.pictures.changed([P]);
  for (const what of ['3', '4']) {
    await busy();
    await b.put(D, drawn(what));
    b.pictures.changed([D]);
  }
  await busy();
  assert.deepEqual([b.renders.length, b.waiting()], [2, [500]]);
  b.timeUp();
  await b.looked();
  await b.rest();
  await b.put(D, drawn('5'));
  b.change(D);
  await b.looked();
  assert.equal(await b.markAt(P), hashOf(drawn('5')));
});

test('a picture with no mark: made anew after a save, however many notices come of it, and when', async () => {
  const many: ((b: Awaited<ReturnType<typeof bench>>) => void)[] = [
    (b) => { b.pictures.changed([D]); b.change('asset/konai', D); },
    // The second one while it is drawn.
    (b) => { b.change(D); b.pictures.changed([D]); },
    (b) => { b.change('asset'); },
  ];
  for (const notices of many) {
    const b = await bench({ [D]: drawn('1'), [P]: png('own') });
    await b.rest();
    await b.put(D, drawn('2'));
    notices(b);
    (await b.render(0)).answer(png('new'));
    await until('the picture', async () => await b.markAt(P) === hashOf(drawn('2')));
    b.timeUp();
    await b.looked();
    assert.equal(b.renders.length, 1);
  }
});

test('saved again right after its picture was made: a late notice does not have it drawn twice', async () => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  (await b.render(0)).answer(png('1'));
  for (const i of [1, 2]) {
    await until('the end', () => !b.pictures.all[0]!.making);
    b.change(P);
    await b.put(D, drawn(`save ${i}`));
    b.change(D);
    const render = await b.render(i);
    b.pictures.changed(['asset']);
    render.answer(png('new'));
    await until('the picture', async () => await b.markAt(P) === hashOf(drawn(`save ${i}`)));
  }
  assert.equal(b.renders.length, 3);
});

/** Takes this computer for Windows, and has a function of the file system fail while hold gives true. */
function held(t: TestContext, name: 'rename' | 'readFile', hold: (args: unknown[]) => boolean | Promise<boolean>): void {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  t.after(() => { Object.defineProperty(process, 'platform', platform); });
  const usual = fs[name] as (...args: unknown[]) => Promise<unknown>;
  t.mock.method(fs, name, async (...args: unknown[]) => {
    if (await hold(args)) throw Object.assign(new Error('held on purpose'), { code: 'EPERM' });
    return usual(...args);
  });
}

test('Windows: a picture that is held is asked about before each try to replace it', async (t) => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  const pulled = madeOf(drawn('1'), 'pulled');
  let tries = 0;
  held(t, 'rename', async () => {
    if (++tries > 1) return false;
    await b.put(P, pulled);
    return true;
  });
  (await b.render(0)).answer(png('ours'));
  await until('the end', () => !b.pictures.all[0]!.making);
  assert.deepEqual([tries, await b.bytes(P)], [1, Buffer.from(pulled)]);
  assert.deepEqual(await fs.readdir(path.join(b.root, 'asset')), ['a.png', 'konai']);
});

test('Windows: stopped while a picture is held, nothing is written', async (t) => {
  const b = await bench({ [D]: drawn('1') });
  await b.pictures.lookAtAll();
  let over: Promise<void> | null = null;
  held(t, 'rename', () => {
    const isFirst = over === null;
    over ??= b.pictures.stop();
    return isFirst;
  });
  (await b.render(0)).answer(png('ours'));
  await until('the stop', () => over !== null);
  await over;
  assert.deepEqual(await fs.readdir(path.join(b.root, 'asset')), ['konai']);
});

test('a look that comes of a notice tries again what has failed after 1 minute, then 2, and so on up to an hour; it holds up no other', async () => {
  const b = await bench({ [D]: drawn('bad'), 'asset/konai/b.konai': drawn('b0') });
  b.auto.how = (text) => (text.includes('bad') ? 'failed' : png(text));
  const bad = (): number => texts(b).filter((text) => text.includes('bad')).length;
  await b.pictures.lookAtAll();
  await b.looked();
  // Each save of the other, and the notice of its picture.
  for (const what of ['b1', 'b2', 'b3']) {
    await b.put('asset/konai/b.konai', drawn(what));
    b.change('asset/konai/b.konai');
    await b.looked();
    b.change('asset/b.png');
    await b.looked();
    assert.equal(await b.markAt('asset/b.png'), hashOf(drawn(what)));
  }
  assert.equal(bad(), 1);
  assert.equal(b.pictures.all[0]!.making, false);
  let tries = 1;
  for (const minutes of [1, 2, 4, 8, 16, 32, 60, 60]) {
    // Each look that is waited for takes half a second here.
    b.skip(minutes * 60_000 - 5000);
    b.change('asset');
    await b.looked();
    assert.equal(bad(), tries, `before ${minutes} minutes`);
    b.skip(5000);
    b.change('asset');
    await b.looked();
    assert.equal(bad(), ++tries, `after ${minutes} minutes`);
  }
  // At once: when the drawing or its picture is another one, and when it is asked for.
  await b.put(D, drawn('bad too'));
  b.change(D);
  await b.looked();
  assert.equal(bad(), ++tries);
  await b.put(P, madeOf(drawn('x')));
  b.change(P);
  await b.looked();
  assert.equal(bad(), ++tries);
  assert.equal(await b.pictures.redraw(D), 'failed');
  assert.equal(bad(), ++tries);
  await b.pictures.lookAtAll();
  await until('the try', () => bad() === tries + 1);
});

test('what is being made is not queued again for the same content', async () => {
  const b = await bench({ [D]: drawn('bad') });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  b.change('asset');
  // A look, and that is all.
  await b.pictures.redraw('');
  render.answer('failed');
  await until('the end', () => !b.pictures.all[0]!.making);
  assert.equal(b.renders.length, 1);
  assert.deepEqual(b.lists.map(([one]) => one!.making), [true, false]);
});

test('Windows: a picture that is always held does not make it draw again and again', async (t) => {
  const b = await bench({ [D]: drawn('1') });
  b.auto.how = png;
  t.mock.method(console, 'error', () => {});
  held(t, 'rename', () => true);
  await b.pictures.lookAtAll();
  for (let i = 0; i < 4; i++) {
    await b.looked();
    b.change('asset');
  }
  await b.looked();
  assert.deepEqual([b.renders.length, b.failures], [1, ['failed']]);
});

test('redraw: changed while it is drawn, and the picture would be the same: it is drawn again', async () => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')) });
  await b.rest();
  const asked = b.pictures.redraw(D);
  const render = await b.render(0);
  await b.put(D, drawn('2'));
  render.answer(png('before'));
  (await b.render(1)).answer(png('new'));
  assert.deepEqual([await asked, await b.markAt(P)], ['made', hashOf(drawn('2'))]);
});

test('Windows: a drawing that cannot be read for a moment is read again, and is no broken one', async (t) => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('1')), 'asset/konai/b.konai': 'broken' });
  b.auto.how = png;
  await b.rest();
  let left = 2;
  held(t, 'readFile', ([file]) => String(file).endsWith('.konai') && !String(file).endsWith('b.konai') && left-- > 0);
  await b.put(D, drawn('2'));
  b.change(D);
  await b.looked();
  assert.equal(await b.markAt(P), hashOf(drawn('2')));
  // It stays held: what was known of it is kept, and a new one is there too. That is a failure.
  left = Infinity;
  await b.put('asset/konai/c.konai', drawn('c'));
  b.change(D);
  await b.looked();
  assert.deepEqual(b.pictures.all.map(({ state }) => state), ['drawn', 'notDrawing', 'drawn']);
  assert.deepEqual([b.failures, b.renders.length, await b.bytes('asset/c.png')], [['failed'], 1, null]);
  left = 0;
  b.change(D);
  await b.looked();
  assert.equal(await b.markAt('asset/c.png'), hashOf(drawn('c')));
});

test('a picture with no mark: made anew also when its drawing, or another one, is saved every 3 s from the opening on', async () => {
  const b = await bench({ [D]: drawn('0'), [P]: png('own'), 'asset/konai/b.konai': drawn('b'), 'asset/b.png': png('own b') });
  b.auto.how = png;
  await b.pictures.lookAtAll();
  for (let i = 1; i <= 5; i++) {
    b.pass(2500);
    await b.put(D, drawn(String(i)));
    b.change(D);
    await b.looked();
  }
  assert.equal(await b.markAt(P), hashOf(drawn('5')));
  // The other one was never touched until now.
  b.pass(2500);
  await b.put('asset/konai/b.konai', drawn('edited'));
  b.change('asset/konai/b.konai');
  await b.looked();
  assert.equal(await b.markAt('asset/b.png'), hashOf(drawn('edited')));
});

test('left alone as a notice came: the look after it has it made, also when that is before the end', async (t) => {
  const b = await bench({ [D]: drawn('1'), [P]: madeOf(drawn('0')) });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  b.pictures.changed(['asset']);
  // The look comes while the new file, which is not to take its place, is being removed.
  const { rm } = fs;
  let looks = 0;
  t.mock.method(fs, 'rm', async (...args: Parameters<typeof rm>) => {
    if (looks++ === 0) {
      b.timeUp();
      await b.pictures.redraw('');
    }
    return rm(...args);
  });
  render.answer(png('1'));
  (await b.render(1)).answer(png('2'));
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('1')));
});

test('lookAtAll while one is drawn: when that fails, it is tried again at once; when it is made, that is all', async () => {
  for (const how of ['failed', png('old')] as const) {
    const b = await bench({ [D]: drawn('1') });
    await b.pictures.lookAtAll();
    const hangs = await b.render(0);
    // Another konai-draw was chosen.
    await b.pictures.lookAtAll();
    b.auto.how = png;
    hangs.answer(how);
    await until('the end', () => !b.pictures.all[0]!.making);
    assert.deepEqual([b.renders.length, await b.markAt(P)], [how === 'failed' ? 2 : 1, hashOf(drawn('1'))]);
  }
});

test('Windows: stop does not wait for files that are held', async (t) => {
  const isDrawing = ([file]: unknown[]): boolean => String(file).endsWith('.konai');
  let reads = 0;
  let onRead = (): void => {};
  const benches = [await bench({ [D]: drawn('1') }), await bench({ [D]: drawn('1') })] as const;
  for (const b of benches) {
    await b.pictures.lookAtAll();
    await b.render(0);
  }
  held(t, 'readFile', (args) => {
    if (!isDrawing(args)) return false;
    reads++;
    onRead();
    return true;
  });
  // Before the picture is there.
  const over = benches[0].pictures.stop();
  benches[0].renders[0]!.answer(png('late'));
  await over;
  assert.equal(reads, 0);
  // At the last check: that is brought to its end, with its 6 tries, and nothing is read after it.
  let stopped: Promise<void> | null = null;
  onRead = () => { stopped ??= benches[1].pictures.stop(); };
  benches[1].renders[0]!.answer(png('late'));
  await until('the stop', () => stopped !== null);
  await stopped;
  assert.equal(reads, 6);
});

test('a redraw that fails does not change when it is tried again by itself', async () => {
  const b = await bench({ [D]: drawn('bad') });
  b.auto.how = () => 'failed';
  await b.pictures.lookAtAll();
  await b.looked();
  for (let i = 0; i < 3; i++) assert.equal(await b.pictures.redraw(D), 'failed');
  assert.equal(b.renders.length, 4);
  for (const wanted of [5, 6]) {
    // 1 minute, and then 2.
    b.skip((wanted - 4) * 60_000);
    b.change('asset');
    await b.looked();
    assert.equal(b.renders.length, wanted);
  }
});

const MINUTE = 60_000;
/** Of drawings that cannot be drawn: all was tried once, and nothing is done but to wait. */
async function failing(names: string[], how: 'none' | 'noAnswer' | 'failed') {
  const b = await bench(Object.fromEntries(names.map((name) => [name, drawn(name)])));
  b.auto.how = () => how;
  await b.pictures.lookAtAll();
  await until('the end', () => b.renders.length === names.length && b.pictures.all.every(({ making }) => !making));
  return b;
}

test('with no notice at all: what has failed is tried again after 1 minute, then 2, and so on up to an hour, until it is made', async () => {
  const b = await failing([D], 'failed');
  let tries = 1;
  for (const minutes of [1, 2, 4, 8, 16, 32, 60, 60]) {
    assert.deepEqual(b.again(), [minutes * MINUTE]);
    b.pass(minutes * MINUTE - 1);
    assert.deepEqual([b.again(), b.renders.length], [[1], tries]);
    b.pass(1);
    tries++;
    await until(`the try after ${minutes} minutes`, () => b.renders.length === tries && b.again().length === 1);
  }
  assert.deepEqual(b.failures, ['failed']);
  b.auto.how = png;
  b.pass(60 * MINUTE);
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn(D)) && !b.pictures.all[0]!.making);
  assert.deepEqual([b.renders.length, b.again(), b.waiting()], [tries + 1, [], []]);
});

test('with no notice at all: konai-draw that is installed later is found, and until then one drawing is tried for all', async () => {
  const names = Array.from({ length: 10 }, (_, i) => `asset/konai/${i}.konai`);
  const b = await failing(names, 'none');
  let tries = names.length;
  for (const minutes of [1, 2, 4, 8, 16, 32, 60, 60]) {
    assert.deepEqual(b.again(), [minutes * MINUTE]);
    const told = b.lists.length;
    b.pass(minutes * MINUTE);
    tries++;
    await until(`the try after ${minutes} minutes`, () => b.renders.length >= tries && b.again().length === 1);
    assert.equal(b.renders.length, tries);
    // They are to be made, and they are not.
    assert.equal(b.lists.length, told + 2);
  }
  assert.deepEqual(b.failures, ['none']);
  b.auto.how = png;
  b.pass(60 * MINUTE);
  await until('all pictures', () => b.renders.length === tries + names.length && b.pictures.all.every(({ making }) => !making));
  for (const name of names) assert.equal(await b.markAt(name.replace('konai/', '').replace('.konai', '.png')), hashOf(drawn(name)));
  assert.deepEqual([b.again(), b.waiting()], [[], []]);
});

test('no konai-draw: looks that come of notices try it each time, and do not put off the next try', async () => {
  const b = await failing([D], 'none');
  for (let i = 1; i <= 5; i++) {
    b.change('asset');
    await until(`try ${i}`, () => b.renders.length === 1 + i && b.again().length === 1);
    assert.deepEqual(b.again(), [MINUTE - i * 500]);
  }
});

test('konai-draw was installed, and one picture is asked for: the others are made as well, at once', async () => {
  const b = await failing([D, 'asset/konai/b.konai'], 'none');
  b.auto.how = png;
  assert.equal(await b.pictures.redraw(D), 'made');
  await until('the end', () => b.pictures.all.every(({ making }) => !making));
  b.pass(0);
  await until('the other', async () => await b.markAt('asset/b.png') === hashOf(drawn('asset/konai/b.konai')) && b.pictures.all.every(({ making }) => !making));
  assert.deepEqual([b.renders.length, b.again(), b.waiting()], [4, [], []]);
});

test('no timer is left after stop, whenever that comes, and nothing is tried any more', async () => {
  // While it waits, while a look is on its way, and while it is drawn.
  for (const moment of ['waits', 'looks', 'draws']) {
    const b = await failing([D], 'failed');
    assert.deepEqual(b.again(), [MINUTE]);
    b.auto.how = null;
    if (moment !== 'waits') b.pass(MINUTE);
    if (moment === 'draws') await b.render(1);
    const { length } = b.renders;
    const stopped = b.pictures.stop();
    b.renders[1]?.answer('failed');
    await stopped;
    // Time for a look that was on its way.
    await b.pictures.lookAtAll();
    assert.deepEqual([b.again(), b.waiting()], [[], []], moment);
    b.pass(60 * MINUTE);
    await b.pictures.lookAtAll();
    assert.deepEqual([b.renders.length, b.again(), b.waiting()], [length, [], []], moment);
  }
});

test('no timer is left of a drawing that is gone, that is empty by now, or whose picture came from outside', async () => {
  for (const change of [
    (b: Awaited<ReturnType<typeof bench>>) => b.remove(D),
    (b: Awaited<ReturnType<typeof bench>>) => b.put(D, EMPTY_DRAWING),
    (b: Awaited<ReturnType<typeof bench>>) => b.put(P, madeOf(drawn(D))),
  ]) {
    for (const isNoticed of [false, true]) {
      const b = await failing([D], 'failed');
      assert.deepEqual(b.again(), [MINUTE]);
      await change(b);
      // The timer that is there has it seen, or a notice, long before.
      if (isNoticed) b.change('');
      else b.pass(MINUTE);
      await b.pictures.lookAtAll();
      assert.deepEqual([b.renders.length, b.again(), b.waiting()], [1, [], []], `${change} ${isNoticed}`);
    }
  }
});

test('one timer for all, for the first of them; what is drawn meanwhile, or asked for, does not put it off', async () => {
  const E = 'asset/konai/e.konai';
  const b = await failing([D], 'failed');
  b.pass(20_000);
  await b.put(E, drawn(E));
  b.change(E);
  await until('the other', () => b.renders.length === 2 && b.again().length === 1);
  assert.deepEqual(b.again(), [39_500]);
  // Another one that takes long: the one that has failed is next.
  b.auto.how = null;
  const asked = b.pictures.redraw(E);
  await b.render(2);
  assert.deepEqual(b.again(), []);
  b.pass(39_500);
  b.renders[2]!.answer(png(E));
  assert.equal(await asked, 'made');
  await until('the timer', () => b.waiting().length === 1);
  b.pass(0);
  assert.equal((await b.render(3)).text, drawn(D));
  b.renders[3]!.answer('failed');
  await until('the end', () => b.again().length === 1);
  assert.deepEqual([b.again(), b.waiting()], [[2 * MINUTE], []]);
});

test('a failure while a look is on its way, and a look while it is drawn: one timer, from the failure on', async (t) => {
  const b = await bench({ [D]: drawn('bad') });
  await b.pictures.lookAtAll();
  const render = await b.render(0);
  const { readdir } = fs;
  let go = (): void => {};
  let isHeld = false;
  const held = new Promise<void>((resolve) => { go = resolve; });
  t.mock.method(fs, 'readdir', async (...args: Parameters<typeof readdir>) => {
    // Only the look: what reads for the drawing goes on.
    if (!isHeld) {
      isHeld = true;
      await held;
    }
    return readdir(...args);
  });
  const looked = b.pictures.redraw('');
  await until('the look', () => isHeld);
  render.answer('failed');
  await until('the failure', () => !b.pictures.all[0]!.making);
  assert.deepEqual(b.again(), [MINUTE]);
  b.pass(1000);
  go();
  await looked;
  assert.deepEqual([b.renders.length, b.again()], [1, [MINUTE - 1000]]);
});

test('while notices are coming no timer has it tried: the look after them does', async () => {
  const b = await failing([D], 'failed');
  b.pass(MINUTE - 1000);
  assert.deepEqual(b.again(), [1000]);
  b.auto.how = png;
  // A pull: the picture first, and its drawing a moment later. Neither says so by a mark.
  await b.put(P, png('from outside'));
  for (let i = 0; i < 5; i++) {
    b.pictures.changed([i === 0 ? P : 'other.md']);
    assert.deepEqual([b.again(), b.waiting()], [[], [500]]);
    b.pass(400);
  }
  await b.put(D, drawn('from outside'));
  b.change(D);
  await b.looked();
  assert.deepEqual([b.renders.length, b.again()], [1, []]);
  assert.deepEqual(await b.bytes(P), png('from outside'));
});

test('while notices are coming, and nothing of the drawing has changed: it is tried by the look after them', async () => {
  const b = await failing([D], 'failed');
  b.pass(MINUTE - 1000);
  for (let i = 0; i < 5; i++) {
    b.pictures.changed(['asset']);
    b.pass(400);
  }
  assert.equal(b.renders.length, 1);
  b.timeUp();
  await until('the try', () => b.renders.length === 2 && b.again().length === 1);
  assert.deepEqual(b.again(), [2 * MINUTE]);
});

test('a folder that cannot be read when it is time: it is read again after a minute, and not all the time', async (t) => {
  const b = await failing([D], 'failed');
  t.mock.method(console, 'error', () => {});
  const readdir = t.mock.method(fs, 'readdir', () => Promise.reject(Object.assign(new Error('held'), { code: 'EACCES' })));
  b.pass(MINUTE);
  await until('the timer', () => b.again().length + b.waiting().length === 1 && readdir.mock.callCount() > 0);
  assert.deepEqual([b.again(), b.waiting()], [[MINUTE], []]);
  readdir.mock.restore();
  b.pass(MINUTE);
  await until('the try', () => b.renders.length === 2 && b.again().length === 1);
});

test('asked for when it was time, and it fails: that was the try', async () => {
  const b = await failing([D], 'failed');
  b.skip(MINUTE);
  assert.equal(await b.pictures.redraw(D), 'failed');
  await until('the end', () => b.again().length + b.waiting().length === 1);
  assert.deepEqual([b.again(), b.waiting()], [[2 * MINUTE], []]);
});

test('a drawing that has failed, and is empty for a moment while notices are coming, is not taken for repaired', async () => {
  const b = await failing([D], 'failed');
  await b.put(D, EMPTY_DRAWING);
  // Never quiet: after 10 s it is looked at all the same.
  for (let i = 0; i < 25; i++) {
    b.pictures.changed([D]);
    b.pass(400);
  }
  await until('the look', () => b.pictures.all[0]!.state === 'empty');
  await b.put(D, drawn(D));
  b.change(D);
  await until('the look after it', () => b.pictures.all[0]!.state === 'drawn' && b.again().length === 1);
  assert.deepEqual([b.renders.length, b.again()], [1, [MINUTE - 10_500]]);
});

const E = 'asset/konai/e.konai';
/** Whether konai-draw might be asked anew, for each that was drawn. */
const anew = ({ renders }: { renders: Render[] }): boolean[] => renders.map(({ isAnew }) => isAnew);

test('no answer: the time is one for all, konai-draw is asked anew for one of them, and a save does not have it asked', async () => {
  const b = await failing([D, E], 'noAnswer');
  assert.deepEqual([b.failures, b.again()], [['failed'], [MINUTE]]);
  await b.put(E, drawn('saved'));
  b.change(E);
  await until('the save', () => b.renders.length === 3 && b.again().length === 1);
  assert.deepEqual([anew(b), b.again()], [[false, false, false], [MINUTE - 500]]);
  b.pass(MINUTE - 500);
  await until('the try', () => b.renders.length >= 4 && b.again().length === 1);
  assert.deepEqual([anew(b).slice(3), b.again(), b.failures], [[true], [2 * MINUTE], ['failed']]);
});

test('no answer: what is saved for the first time just when it is time does not take the place of that try', async () => {
  const b = await failing([D], 'noAnswer');
  b.pass(MINUTE - 100);
  await b.put(E, drawn('first'));
  b.change(E);
  await until('the tries', () => b.renders.length >= 2 && b.again().length === 1);
  assert.deepEqual([anew(b).includes(true), b.again()], [true, [2 * MINUTE]]);
});

test('no answer, and no drawing is left that waits for one: a save later does not have it asked, and its time starts over', async () => {
  const b = await failing([D], 'noAnswer');
  b.pass(MINUTE);
  await until('the try', () => b.renders.length === 2 && b.again().length === 1);
  await b.remove(D);
  b.pass(2 * MINUTE);
  await until('the look', () => b.pictures.all.length === 0);
  b.pass(60 * MINUTE);
  await b.put(E, drawn('later'));
  b.change(E);
  await until('the save', () => b.renders.length === 3 && b.again().length === 1);
  assert.deepEqual([anew(b), b.again()], [[false, true, false], [MINUTE]]);
});

test('no answer, and then there is one, but this drawing cannot be drawn: the others follow at once', async () => {
  const b = await failing([D, E], 'noAnswer');
  b.auto.how = (text) => (text === drawn(D) ? 'failed' : png(text));
  assert.equal(await b.pictures.redraw(D), 'failed');
  await until('the end', () => b.waiting().length === 1);
  b.pass(0);
  await until('the other', async () => await b.markAt('asset/e.png') === hashOf(drawn(E)) && b.again().length === 1);
  assert.deepEqual([b.renders.length, b.again(), b.failures], [4, [MINUTE], ['failed']]);
});

test('asked for while konai-draw is asked by itself: that answer is taken, and the next time it is asked again', async () => {
  // At first by the look, then as it is time.
  for (const isTimed of [false, true]) {
    const b = isTimed ? await failing([D], 'noAnswer') : await bench({ [D]: drawn(D) });
    const from = b.renders.length;
    b.auto.how = null;
    if (isTimed) b.pass(MINUTE);
    else await b.pictures.lookAtAll();
    const first = await b.render(from);
    const asked = b.pictures.redraw(D);
    b.pass(1000);
    first.answer('noAnswer');
    (await b.render(from + 1)).answer('noAnswer');
    assert.equal(await asked, 'failed');
    const next = b.pictures.redraw(D);
    (await b.render(from + 2)).answer(png('made'));
    assert.equal(await next, 'made');
    assert.deepEqual(anew(b).slice(from), [isTimed, false, true]);
  }
});

test('asked for while a save takes the answer that is remembered: that is no new one, and konai-draw is asked', async () => {
  const b = await failing([D], 'noAnswer');
  b.auto.how = null;
  await b.put(D, drawn('saved'));
  b.change(D);
  const save = await b.render(1);
  const asked = b.pictures.redraw(D);
  b.pass(5);
  save.answer('noAnswer');
  (await b.render(2)).answer(png('made'));
  assert.equal(await asked, 'made');
  assert.deepEqual(anew(b), [false, false, true]);
});

test('saved while konai-draw is asked anew: it is drawn with what it is now, and not asked again', async () => {
  const b = await failing([D], 'noAnswer');
  b.auto.how = null;
  b.pass(MINUTE);
  const timed = await b.render(1);
  await b.put(D, drawn('saved'));
  b.change(D);
  b.pass(1000);
  timed.answer('noAnswer');
  const second = await b.render(2);
  assert.deepEqual([second.text, second.isAnew], [drawn('saved'), false]);
  second.answer(png('saved'));
  await until('the picture', async () => await b.markAt(P) === hashOf(drawn('saved')));
});

test('a drawing that was just made is in the list when lookSoon is over, was told before, and nothing that has failed is tried again', async () => {
  const b = await bench({ [D]: drawn('1') });
  b.auto.how = () => 'failed';
  await b.rest();
  const tries = b.renders.length;
  await b.put('asset/konai/new.konai', EMPTY_DRAWING);
  await b.pictures.lookSoon();
  const made: Drawing = { drawing: 'asset/konai/new.konai', picture: 'asset/new.png', state: 'empty', making: false };
  assert.deepEqual(b.pictures.all.at(-1), made);
  assert.deepEqual(b.lists.at(-1), b.pictures.all);
  assert.equal(b.renders.length, tries);
});
