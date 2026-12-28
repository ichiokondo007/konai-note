import { after, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createPackageFromFiles } from '@electron/asar';
import { build } from 'esbuild';
// @ts-expect-error: the scripts have no types.
import { bundles } from '../../scripts/bundles.mjs';
// @ts-expect-error: the scripts have no types.
import { createPrograms } from '../../scripts/smoke/fakeProgram.cjs';
import { createKonaiDraw, type Found, type KonaiDraw } from '../../src/main/konaiDraw.ts';

const windows = process.platform === 'win32';
const FAKE = path.resolve(import.meta.dirname, '../../scripts/smoke/fakeDraw.cjs');
const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'konai-note-draw-test-')));
after(() => fs.rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

const programs = createPrograms(base, process.execPath);

/** What the fake writes down at each start. */
interface Start { what: 'about' | 'render' | 'open'; args: string[]; cwd: string; env: Record<string, string>; pid: number; child?: number }

/** A folder for one test, with a space and Japanese in its path, and in it the OS's temporary folder for the time of the test. */
async function bench(t: TestContext) {
  const dir = path.join(await fs.mkdtemp(path.join(base, 'x')), '図 の場所');
  const temp = path.join(dir, 'temp');
  const log = path.join(dir, 'log');
  await fs.mkdir(temp, { recursive: true });
  setEnv(t, { TMPDIR: temp, TEMP: temp, TMP: temp });
  const drawing = path.join(dir, '図 1.konai');
  await fs.writeFile(drawing, JSON.stringify({ type: 'konai-draw', version: 2, elements: [{}, {}, {}] }));

  /** Makes the program dir/name of this code, in place of the one before. Only by time can it be told from that. */
  const program = (name: string, code: string, time = new Date()): Promise<string> => programs.make(path.join(dir, name), code, time);
  return {
    dir, temp, log, drawing, program,
    /** Named as konai-draw, but it is not one. On Windows, `silent` with that name would be an old one. */
    mute: (name: string, time?: Date) => program(name, `process.env.FAKE_DRAW = 'silent'; process.env.FAKE_DRAW_LOG = ${JSON.stringify(log)}; require(${JSON.stringify(FAKE)}); process.exitCode = 0;`, time),
    fake: (name: string, how: string, more = '', time?: Date) => program(name, `process.env.FAKE_DRAW = ${JSON.stringify(how)}; process.env.FAKE_DRAW_LOG = ${JSON.stringify(log)}; require(${JSON.stringify(FAKE)}); ${more}`, time),
    starts: (what?: Start['what']): Start[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Start) : [])
      .filter((start) => what === undefined || start.what === what),
  };
}

function setEnv(t: TestContext, values: Record<string, string>): void {
  const before = Object.keys(values).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, values);
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

const name = windows ? 'konai-draw.exe' : 'konai-draw';
const otherName = windows ? 'other.exe' : 'other';

const runs = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    // One that has ended, and that no one has asked how.
    return windows || !/^State:\tZ/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
};

async function until(what: string, test: () => boolean): Promise<void> {
  for (let tries = 0; !test(); tries++) {
    assert.ok(tries < 1000, `${what}: not within 20 s`);
    await sleep(20);
  }
}

type Bench = Awaited<ReturnType<typeof bench>>;

async function nothingLeft({ starts, temp }: Bench): Promise<void> {
  for (const { pid, child } of starts()) {
    await until('the end of the program', () => !runs(pid));
    if (child !== undefined) await until('the end of what the program has started', () => !runs(child));
  }
  assert.deepEqual(await fs.readdir(temp), []);
}

/** What keeps the fake from ending before the file go is there. */
const waitFor = (go: string): string => `const waiting = setInterval(() => { if (require('node:fs').existsSync(${JSON.stringify(go)})) clearInterval(waiting); }, 10); setTimeout(() => clearInterval(waiting), 60000).unref();`;

/** What keeps the fake running after it was given a drawing, as a window does. */
const STAYS = "if (!process.argv.includes('--konai-render')) setTimeout(() => {}, 60000);";

/** After this a test fails rather than to give even more time. */
const LONGEST_MS = 60_000;

/** Does work with more and more time, until the fake had enough of it to write down that it was asked `what`. */
async function withEnough({ starts }: Bench, what: Start['what'], work: (ms: number) => Promise<void>): Promise<void> {
  for (let ms = 1000; starts(what).length === 0; ms *= 2) {
    assert.ok(ms <= LONGEST_MS, `the fake does not start within ${LONGEST_MS} ms`);
    await work(ms);
  }
}

const none = { kind: 'none' } as const;

/** Without how long the answer took: the computer may be busy. */
function told(found: Found | { kind: 'stopped' }) {
  if (!('slow' in found)) return found;
  const { slow: _slow, ...rest } = found;
  return rest;
}

/** With much time, where that is not what the test is about: the computer may be busy. */
const drawWith = (o: Parameters<typeof createKonaiDraw>[0]): KonaiDraw => createKonaiDraw({ aboutMs: LONGEST_MS, renderMs: LONGEST_MS, ...o });

test('find: konai-draw that answers is ready; it is asked once, and leaves nothing', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new');
  const draw = drawWith({ places: () => [file], root: () => b.temp });
  const ready = { kind: 'ready', program: { command: file, args: [] } };
  assert.deepEqual((await Promise.all([draw.find(), draw.find(), draw.look(file), draw.find({ again: true })])).map(told), [ready, ready, ready, ready]);
  assert.deepEqual(told(await draw.find()), ready);
  assert.equal(b.starts().length, 1);
  const [{ args, cwd }] = b.starts() as [Start];
  assert.equal(cwd, realpathSync.native(os.homedir()));
  assert.ok(args.some((arg) => arg.startsWith(`--konai-profile=${b.temp}`)), String(args));
  await nothingLeft(b);
});

test('find: an old one is asked once, until another is put in its place', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'old');
  const draw = drawWith({ places: () => [file], root: () => null });
  assert.equal((await draw.find()).kind, 'old');
  assert.equal((await draw.find()).kind, 'old');
  assert.equal(b.starts().length, 1);
  await b.fake(name, 'new');
  assert.equal((await draw.find()).kind, 'ready');
});

test('find: passes over what is not there, no file, no program, or not konai-draw', async (t) => {
  const b = await bench(t);
  const other = await b.fake(otherName, 'silent');
  const text = path.join(b.dir, windows ? 'text.exe' : 'text');
  await fs.writeFile(text, 'x');
  const misnamed = [text, other];
  const others = [path.join(b.dir, 'gone', name), b.temp, 'konai-draw', ...misnamed];
  assert.deepEqual(await drawWith({ places: () => others, root: () => null }).find(), none);
  assert.deepEqual(await drawWith({ places: () => [], root: () => null }).find(), none);
  const file = await b.fake(name, 'new');
  const draw = drawWith({ places: () => [...others, file], root: () => null });
  assert.deepEqual(told(await draw.find()), { kind: 'ready', program: { command: file, args: [] } });
  for (const one of others) assert.deepEqual(await draw.look(one), misnamed.includes(one) ? { kind: 'otherApp' } : none, one);
  await nothingLeft(b);
});

test('find: one that is ready comes before an old one, and that before one without an answer', async (t) => {
  const b = await bench(t);
  const [hang, old, fresh] = [await b.fake(path.join('a', name), 'hang'), await b.fake(path.join('b', name), 'old'), await b.fake(path.join('c', name), 'new')];
  let places = [old, fresh];
  const draw = drawWith({ places: () => places, root: () => null });
  const found = async () => { const it = await draw.find(); return [it.kind, it.kind === 'none' ? null : it.program.command]; };
  assert.deepEqual(await found(), ['ready', fresh]);
  places = [old];
  assert.deepEqual(await found(), ['old', old]);
  // Chosen by the person since then: it comes first.
  const chosen = await b.fake(path.join('d', name), 'new');
  places = [chosen, old, fresh];
  assert.deepEqual(await found(), ['ready', chosen]);
  places = [hang, old];
  for (let aboutMs = 1000; ; aboutMs *= 2) {
    assert.ok(aboutMs <= LONGEST_MS, 'the old one gives no answer');
    const it = await drawWith({ places: () => places, root: () => null, aboutMs }).find();
    // With too little time the old one gives no answer either.
    if (it.kind === 'noAnswer') continue;
    assert.deepEqual(told(it), { kind: 'old', program: { command: old, args: [] } });
    break;
  }
  await nothingLeft(b);
});

test('find: one that never answers is ended with all it has started', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'hang');
  await withEnough(b, 'about', async (aboutMs) => {
    const draw = drawWith({ places: () => [file], root: () => null, aboutMs });
    assert.deepEqual(await draw.find(), { kind: 'noAnswer', program: { command: file, args: [] }, slow: true });
    assert.equal(await draw.open(b.drawing), 'noAnswer');
    assert.equal(await draw.render(b.drawing, new AbortController().signal), 'noAnswer');
  });
  assert.equal(b.starts('open').length, 0);
  assert.ok(b.starts().every(({ child }) => child !== undefined));
  await nothingLeft(b);
});

test('a program in the opened folder is neither asked nor run, whatever way leads to it', async (t) => {
  const b = await bench(t);
  const project = path.join(b.dir, 'Project');
  const file = await b.fake(path.join('Project', 'tools', name), 'new');
  const [toTools, toProject] = [path.join(b.dir, 'to-tools'), path.join(b.dir, 'to-project')];
  // On Windows a junction, which takes no right to make.
  await fs.symlink(path.join(project, 'tools'), toTools, 'junction');
  await fs.symlink(project, toProject, 'junction');
  let root: string | null = null;
  let places = [file];
  const draw = drawWith({ places: () => places, root: () => root });
  assert.equal((await draw.find()).kind, 'ready');
  for (const opened of [project, toProject, ...(windows ? [project.toUpperCase()] : [])]) {
    root = opened;
    for (const place of [file, path.join(toTools, name)]) {
      places = [place];
      assert.deepEqual(await draw.find(), none, `${place} in ${opened}`);
      assert.deepEqual(await draw.look(place), { kind: 'inFolder' });
      assert.equal(await draw.open(b.drawing), 'none');
      assert.equal(await draw.render(b.drawing, new AbortController().signal), 'none');
    }
  }
  assert.equal(b.starts().length, 1);
  // Its name only starts with the folder's.
  root = path.join(b.dir, 'Pro');
  await fs.mkdir(root);
  assert.equal((await draw.find()).kind, 'ready');
});

test('a folder that is opened while konai-draw is asked counts as well', async (t) => {
  const b = await bench(t);
  const go = path.join(b.dir, 'go');
  // It does not end before go is there.
  const file = await b.fake(path.join('project', name), 'new', waitFor(go));
  let root: string | null = null;
  const draw = drawWith({ places: () => [file], root: () => root });
  const both = Promise.all([draw.open(b.drawing), draw.render(b.drawing, new AbortController().signal)]);
  await until('the question', () => b.starts('about').length > 0);
  root = path.join(b.dir, 'project');
  await fs.writeFile(go, '');
  assert.deepEqual(await both, ['none', 'none']);
  assert.equal(b.starts().length, 1);
});

test('Windows: konai-draw*.exe that ends with 1 is an old one, also when what it said is lost', async (t) => {
  const b = await bench(t);
  const kindOf = async (name: string) => (await drawWith({ places: () => [], root: () => null }).look(await b.fake(name, 'silent'))).kind;
  for (const name of ['konai-draw.exe', 'konai-draw-0.9.3-windows-x64.exe', 'Konai-Draw 0.9.3.EXE', 'KonaiDraw.exe']) assert.equal(await kindOf(name), windows ? 'old' : 'none', name);
});

test('what a program is, is remembered whatever it is, until its file is another or it is asked for anew', async (t) => {
  const time = new Date(1_700_000_000_000);
  for (const [before, kind] of [['hang', 'noAnswer'], ['silent', 'none'], ['old', 'old'], ['new', 'ready']] as const) {
    const b = await bench(t);
    const first = () => (before === 'silent' ? b.mute(name, time) : b.fake(name, before, '', time));
    const file = await first();
    const now = before === 'old' ? 'new' : 'old';
    const nowKind = before === 'old' ? 'ready' : 'old';
    const draw = createKonaiDraw({ places: () => [file], root: () => null, aboutMs: before === 'hang' ? 1000 : LONGEST_MS });
    assert.equal((await draw.find()).kind, kind);
    // Of the same time and size, so that it can only be told by asking.
    await b.fake(name, now, '', time);
    const { length } = b.starts();
    assert.equal((await draw.find()).kind, kind);
    if (before === 'hang') {
      assert.equal(await draw.render(b.drawing, new AbortController().signal), 'noAnswer');
      assert.equal(b.starts().length, length);
      continue;
    }
    assert.equal(b.starts().length, length);
    assert.equal((await draw.find({ again: true })).kind, nowKind);
    assert.equal((await draw.find()).kind, nowKind);
    await first();
    assert.equal((await draw.look(file)).kind, kind);
    assert.equal((await draw.find()).kind, kind);
  }
});

test('one that gave no answer is asked anew by look and by find again', async (t) => {
  const b = await bench(t);
  const time = new Date(1_700_000_000_000);
  const go = path.join(b.dir, 'go');
  for (const anew of [(draw: KonaiDraw, _file: string) => draw.find({ again: true }), (draw: KonaiDraw, file: string) => draw.look(file)]) {
    await fs.rm(go, { force: true });
    // It takes its time only as long as go is not there.
    const file = await b.fake(name, 'new', waitFor(go), time);
    let kind = '';
    for (let aboutMs = 1000; kind !== 'ready'; aboutMs *= 2) {
      assert.ok(aboutMs <= LONGEST_MS, 'it gives no answer');
      await fs.rm(go, { force: true });
      const draw = createKonaiDraw({ places: () => [file], root: () => null, aboutMs });
      assert.equal((await draw.find()).kind, 'noAnswer');
      await fs.writeFile(go, '');
      assert.equal((await draw.find()).kind, 'noAnswer');
      kind = (await anew(draw, file)).kind;
    }
  }
});

test('render: one that gave no answer is asked anew when that is wanted, once for all at the same time', async (t) => {
  const b = await bench(t);
  const time = new Date(1_700_000_000_000);
  const { signal } = new AbortController();
  for (let ms = 1000; ; ms *= 2) {
    assert.ok(ms <= LONGEST_MS, 'it gives no answer');
    const file = await b.fake(name, 'hang', '', time);
    let asks = 0;
    // Read at each question.
    const draw = createKonaiDraw({ places: () => [file], root: () => null, renderMs: LONGEST_MS, get aboutMs() { asks++; return ms; } });
    // Nothing is known yet: one question is enough.
    assert.equal(await draw.render(b.drawing, signal, true), 'noAnswer');
    assert.equal(asks, 1);
    assert.equal(await draw.render(b.drawing, signal), 'noAnswer');
    assert.equal(asks, 1);
    // No answer again: that is taken by who asks for it meanwhile, and remembered.
    const both = [draw.render(b.drawing, signal, true), draw.render(b.drawing, signal, true)];
    await until('the question', () => asks === 2);
    assert.equal((await draw.find()).kind, 'noAnswer');
    assert.deepEqual(await Promise.all(both), ['noAnswer', 'noAnswer']);
    assert.equal(await draw.render(b.drawing, signal), 'noAnswer');
    assert.equal(asks, 2);
    // Of the same time and size.
    await b.fake(name, 'new', '', time);
    assert.equal(await draw.render(b.drawing, signal), 'noAnswer');
    assert.equal(asks, 2);
    const picture = await draw.render(b.drawing, signal, true);
    assert.equal(asks, 3);
    // With too little time there is still no answer.
    if (picture === 'noAnswer') continue;
    assert.ok(picture instanceof Uint8Array);
    assert.equal((await draw.find()).kind, 'ready');
    assert.equal(asks, 3);
    break;
  }
  await nothingLeft(b);
});

test('render: where another one can draw, one that gave no answer is not asked anew', async (t) => {
  const b = await bench(t);
  const [hang, old] = [await b.fake(path.join('a', name), 'hang'), await b.fake(path.join('b', name), 'old')];
  let asks = 0;
  const draw = createKonaiDraw({ places: () => [hang, old], root: () => null, renderMs: LONGEST_MS, get aboutMs() { return ++asks === 1 ? 300 : LONGEST_MS; } });
  assert.equal((await draw.find()).kind, 'old');
  assert.ok(await draw.render(b.drawing, new AbortController().signal, true) instanceof Uint8Array);
  assert.equal(asks, 2);
  await nothingLeft(b);
});

test('render: only the one that gave no answer is asked anew, and not another that is no konai-draw', async (t) => {
  const b = await bench(t);
  const [silent, hang] = [await b.mute(path.join('a', name)), await b.fake(name, 'hang')];
  let asks = 0;
  const draw = createKonaiDraw({ places: () => [silent, hang], root: () => null, get aboutMs() { return ++asks === 1 ? LONGEST_MS : 300; } });
  assert.equal((await draw.find()).kind, 'noAnswer');
  assert.equal(await draw.render(b.drawing, new AbortController().signal, true), 'noAnswer');
  assert.equal(asks, 3);
  await nothingLeft(b);
});

test('render: stopped before there is no answer, it is not asked anew', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'hang');
  let asks = 0;
  const draw = createKonaiDraw({ places: () => [file], root: () => null, get aboutMs() { asks++; return 300; } });
  await draw.find();
  const stop = new AbortController();
  const render = draw.render(b.drawing, stop.signal, true);
  stop.abort();
  assert.equal(await render, 'failed');
  // Asked by someone else, it would share a question that is open.
  await draw.find();
  await sleep(100);
  assert.equal(asks, 1);
  await draw.end();
  assert.equal(await draw.render(b.drawing, new AbortController().signal, true), 'failed');
  assert.equal(asks, 1);
});

test('an installer is never started', async (t) => {
  const b = await bench(t);
  const installers: string[] = [];
  for (const name of ['konai-draw-0.9.5-windows-x64-setup.exe', 'konai-draw Setup 0.9.3.exe', 'SETUP.exe']) installers.push(await b.fake(name, 'new'));
  const { signal } = new AbortController();
  const isRefused = async (file: string): Promise<void> => {
    const draw = drawWith({ places: () => [file], root: () => null });
    assert.deepEqual(await draw.look(file), { kind: 'installer' }, file);
    assert.deepEqual([await draw.find(), await draw.find({ again: true })], [none, none], file);
    assert.deepEqual([await draw.open(b.drawing), await draw.render(b.drawing, signal)], ['none', 'none'], file);
  };
  for (const file of installers) await isRefused(file);
  assert.deepEqual(await drawWith({ places: () => [], root: () => null }).look(path.join(b.dir, 'gone-setup.exe')), none);
  assert.deepEqual(b.starts(), []);
  // Only the name of the file counts, not that of its folder.
  const file = await b.fake(path.join('setup', name), 'new');
  assert.equal((await drawWith({ places: () => [...installers, file], root: () => null }).find()).kind, 'ready');
  const { length } = b.starts();
  const [hidden, named] = [path.join(b.dir, 'hidden.exe'), path.join(b.dir, 'named-setup.exe')];
  try {
    await fs.symlink(installers[0]!, hidden, 'file');
    await fs.symlink(file, named, 'file');
  } catch (err) {
    if (!windows) throw err;
    return t.skip('no right to make symlinks');
  }
  for (const link of [hidden, named]) await isRefused(link);
  assert.equal(b.starts().length, length);
});

test('look: what is not named as konai-draw is never started; of a link, one of the two names is enough', async (t) => {
  const b = await bench(t);
  const draw = drawWith({ places: () => [], root: () => null });
  const end = windows ? '.exe' : '';
  const kindOf = async (file: string) => (await draw.look(file)).kind;
  // Only the name of the file counts, not that of its folder.
  for (const name of ['my-konai-draw', 'konai-note', 'konai', 'konai draw', 'gimp']) assert.equal(await kindOf(await b.fake(path.join('konai-draw-files', name + end), 'new')), 'otherApp', name);
  for (const name of ['other-setup.exe', 'konaidraw-0.9.6-setup.exe', 'KonaiDraw Setup.exe']) assert.equal(await kindOf(await b.fake(name, 'new')), 'installer', name);
  assert.deepEqual(b.starts(), []);
  const right: string[] = [];
  for (const name of ['konai-draw', 'Konai-Draw-0.9.6-x86_64', 'KONAI-DRAW 1', 'konaidraw', 'KonaiDraw 0.9.6']) right.push(await b.fake(path.join('right', name + end), 'new'));
  for (const file of right) assert.equal(await kindOf(file), 'ready', file);
  let { length } = b.starts();
  assert.equal(length, right.length);
  const link = async (name: string, to: string): Promise<string> => {
    const file = path.join(b.dir, 'links', name + end);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.symlink(to, file, 'file');
    return file;
  };
  const gimp = path.join(b.dir, 'konai-draw-files', `gimp${end}`);
  try {
    for (const [name, to] of [['kd', right[1]!], ['kd2', right[3]!], ['konai-draw', gimp], ['KonaiDraw', gimp]] as const) {
      const file = await link(name, to);
      assert.equal(await kindOf(file), 'ready', name);
      assert.equal(b.starts().length, ++length);
      // As the chosen one, it is found, too.
      assert.equal((await drawWith({ places: () => [file], root: () => null }).find()).kind, 'ready', name);
      assert.equal(b.starts().length, ++length);
    }
    for (const [name, to] of [['kd3', gimp], ['konaidraw-setup', right[0]!], ['kd4', path.join(b.dir, 'konaidraw-0.9.6-setup.exe')]] as const) {
      const file = await link(name, to);
      assert.equal(await kindOf(file), name === 'kd3' ? 'otherApp' : 'installer', name);
      assert.deepEqual(await drawWith({ places: () => [file], root: () => null }).find(), none, name);
    }
  } catch (err) {
    if (!windows || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
    return t.skip('no right to make symlinks');
  }
  assert.equal(b.starts().length, length);
});

test('find: a chosen link whose target alone had the name leads to another app later: that is not started', { skip: windows && 'links' }, async (t) => {
  const b = await bench(t);
  const [right, gimp, kd] = [await b.fake(name, 'new'), await b.fake('gimp', 'new'), path.join(b.dir, 'kd')];
  await fs.symlink(right, kd);
  const draw = drawWith({ places: () => [kd], root: () => null });
  assert.equal((await draw.look(kd)).kind, 'ready');
  await fs.rm(kd);
  await fs.symlink(gimp, kd);
  assert.deepEqual(await draw.find(), none);
  assert.equal(b.starts().length, 1);
});

test('look: a link in the opened folder to a konai-draw outside of it is refused, as it would not be found later', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new');
  const project = path.join(b.dir, 'Project');
  await fs.mkdir(project);
  const inside = path.join(project, name);
  try {
    await fs.symlink(file, inside, 'file');
  } catch (err) {
    if (!windows) throw err;
    return t.skip('no right to make symlinks');
  }
  let root = project;
  const draw = drawWith({ places: () => [], root: () => root });
  for (const opened of [project, `${project}${path.sep}`, ...(windows ? [project.toUpperCase()] : [])]) {
    root = opened;
    assert.deepEqual(await draw.look(inside), { kind: 'inFolder' }, opened);
  }
  assert.deepEqual(await draw.look(path.join(b.dir, '.', 'Project', '..', 'Project', name)), { kind: 'inFolder' });
  assert.deepEqual(b.starts(), []);
  assert.equal((await draw.look(file)).kind, 'ready');
});

test('look: a konai-draw that has no right to run says so, and is one when it has it', { skip: windows && 'there is no such right' }, async (t) => {
  const b = await bench(t);
  const file = await b.fake('KonaiDraw.AppImage', 'new');
  const other = await b.fake('gimp', 'new');
  const draw = drawWith({ places: () => [], root: () => null });
  for (const one of [file, other]) await fs.chmod(one, 0o644);
  assert.deepEqual(await draw.look(file), { kind: 'notExecutable' });
  assert.deepEqual(await draw.look(other), { kind: 'otherApp' });
  await fs.chmod(file, 0o755);
  assert.equal((await draw.look(file)).kind, 'ready');
});

test('slow: the answer took more than five seconds', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new');
  const began = performance.now();
  const quick = await drawWith({ places: () => [file], root: () => null }).find();
  if (performance.now() - began < 5000) assert.ok('slow' in quick && !quick.slow);
  await b.fake(name, 'new', 'setTimeout(() => {}, 5500);');
  const draw = drawWith({ places: () => [file], root: () => null });
  for (const found of [await draw.find(), await draw.find()]) assert.ok('slow' in found && found.slow);
});

test('look and open: stopped at once by the signal, and what konai-draw answers after that is remembered', async (t) => {
  for (const how of ['look', 'open'] as const) {
    const b = await bench(t);
    const go = path.join(b.dir, 'go');
    const file = await b.fake(path.join('a', name), 'old', waitFor(go));
    const next = await b.fake(path.join('b', name), 'new');
    const draw = drawWith({ places: () => [file, next], root: () => null });
    const ask = async (signal: AbortSignal) => (how === 'open' ? draw.open(b.drawing, signal) : (await draw.look(file, signal)).kind);
    assert.equal(await ask(AbortSignal.abort()), 'stopped');
    const stop = new AbortController();
    const asked = ask(stop.signal);
    await until('the question', () => b.starts().length > 0);
    stop.abort();
    // It does not end before go is there.
    assert.equal(await asked, 'stopped');
    assert.equal(b.starts().length, 1);
    await fs.writeFile(go, '');
    await until('the end of the question', () => readdirSync(b.temp).length === 0);
    // The next one would be asked at once, if at all.
    await sleep(200);
    assert.equal(b.starts().length, 1);
    assert.equal((await draw.find()).kind, 'ready');
    assert.deepEqual(b.starts().map(({ what }) => what), ['about', 'about']);
  }
});

test('open: a signal that comes after the start changes nothing', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new', STAYS);
  const draw = drawWith({ places: () => [file], root: () => null });
  const stop = new AbortController();
  assert.equal(await draw.open(b.drawing, stop.signal), 'opened');
  stop.abort();
  await until('the start', () => b.starts('open').length > 0);
  const { pid } = b.starts('open')[0]!;
  await sleep(200);
  assert.ok(runs(pid));
  process.kill(pid);
  await until('the end', () => !runs(pid));
});

test('what a program says it is, is checked', async (t) => {
  const b = await bench(t);
  const kindOf = async (said: string, more = ''): Promise<string> => {
    const file = await b.program(name, `const { argv } = process; require('node:fs').writeFileSync(argv[argv.indexOf('--konai-about') + 1], ${JSON.stringify(said)}); ${more}`);
    return (await drawWith({ places: () => [], root: () => null }).look(file)).kind;
  };
  const right = { name: 'konai-draw', version: '1', opens: true };
  assert.equal(await kindOf(JSON.stringify(right)), 'ready');
  for (const opens of [false, undefined, 'true', 1]) assert.equal(await kindOf(JSON.stringify({ ...right, opens })), 'old', String(opens));
  for (const other of [{ ...right, name: 'draw' }, { opens: true }, [right], null, 'konai-draw', { ...right, more: 'x'.repeat(100_000) }]) {
    assert.equal(await kindOf(JSON.stringify(other)), 'none');
  }
  for (const text of ['', '{', 'konai-draw']) assert.equal(await kindOf(text), 'none', text);
  // More than a pipe holds: it must not wait for a reader.
  assert.equal(await kindOf('', "require('node:fs').writeSync(2, 'konai-draw render: no\\n' + 'x'.repeat(1_000_000)); process.exitCode = 1;"), 'old');
});

test('render: gives the bytes of the picture, also with an old one', async (t) => {
  for (const how of ['new', 'old']) {
    const b = await bench(t);
    const file = await b.fake(name, how);
    const png = await drawWith({ places: () => [file], root: () => null }).render(b.drawing, new AbortController().signal);
    assert.ok(png instanceof Uint8Array, String(png));
    const bytes = Buffer.from(png);
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    // The fake draws 10 px for each of the three elements.
    assert.equal(bytes.readUInt32BE(16), 30);
    const [{ args }] = b.starts('render') as [Start];
    assert.deepEqual([args[0], args[1], args[2], args[4]], ['--ozone-platform=headless', '--konai-render', b.drawing, '--konai-max=2000']);
    assert.ok(args[5]!.startsWith(`--konai-profile=${b.temp}`));
    await nothingLeft(b);
  }
});

test('render: none without konai-draw, failed when it fails or crashes', async (t) => {
  const b = await bench(t);
  const { signal } = new AbortController();
  assert.equal(await drawWith({ places: () => [], root: () => null }).render(b.drawing, signal), 'none');
  const file = await b.fake(name, 'renderFails');
  const draw = drawWith({ places: () => [file], root: () => null });
  assert.equal(await draw.render(b.drawing, signal), 'failed');
  await b.fake(name, 'renderCrashes');
  assert.equal(await draw.render(b.drawing, signal), 'failed');
  if (windows) {
    // There no one can tell any more what it has started.
    assert.deepEqual(await fs.readdir(b.temp), []);
    try {
      process.kill(b.starts('render')[1]!.child!);
    } catch {
      // It may have ended with the other.
    }
  } else await nothingLeft(b);
});

test('render: one that hangs is ended with all it has started, when its time is over or by the signal', async (t) => {
  const late = await bench(t);
  const file = await late.fake(name, 'renderHangs');
  await withEnough(late, 'render', async (renderMs) => {
    const draw = drawWith({ places: () => [file], root: () => null, renderMs });
    assert.equal(await draw.render(late.drawing, new AbortController().signal), 'failed');
  });
  await nothingLeft(late);

  const b = await bench(t);
  const again = await b.fake(name, 'renderHangs');
  const draw = drawWith({ places: () => [again], root: () => null });
  const stop = new AbortController();
  const picture = draw.render(b.drawing, stop.signal);
  await until('the start', () => b.starts('render').length > 0);
  stop.abort();
  assert.equal(await picture, 'failed');
  await nothingLeft(b);
  assert.equal(await draw.render(b.drawing, stop.signal), 'failed');
  assert.equal(b.starts('render').length, 1);
});

test('render: the signal does not wait for the answer of konai-draw', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'hang');
  const draw = drawWith({ places: () => [file], root: () => null });
  const stop = new AbortController();
  let found = false;
  const finding = draw.find().then(() => { found = true; });
  const picture = draw.render(b.drawing, stop.signal);
  stop.abort();
  assert.equal(await picture, 'failed');
  assert.equal(found, false);
  await draw.end();
  await finding;
  await nothingLeft(b);
});

test('open: the drawing is the one argument, and its window is not waited for', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new', STAYS);
  const draw = drawWith({ places: () => [file], root: () => null });
  assert.equal(await draw.open(b.drawing), 'opened');
  await until('the start', () => b.starts('open').length > 0);
  const [{ args, cwd, pid, env }] = b.starts('open') as [Start];
  assert.ok(runs(pid));
  process.kill(pid);
  assert.deepEqual(args, [b.drawing]);
  assert.equal(cwd, realpathSync.native(os.homedir()));
  assert.equal(env['TEMP'], b.temp);
  await until('the end', () => !runs(pid));
});

test('open: it is told when konai-draw ends soon with a failure, and nothing when it is closed or that comes late', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'refuses');
  let told = 0;
  const drawTelling = (openMs?: number) => drawWith({ places: () => [file], root: () => null, onNotOpened: () => { told++; }, ...(openMs === undefined ? {} : { openMs }) });
  assert.equal(await drawTelling().open(b.drawing), 'opened');
  // Not yet: it is only on its way.
  assert.equal(told, 0);
  await until('that it was not opened', () => told > 0);
  const ended = async (draw: KonaiDraw, how: () => Promise<void> = async () => {}): Promise<void> => {
    const before = b.starts('open').length;
    assert.equal(await draw.open(b.drawing), 'opened');
    await until('the start', () => b.starts('open').length > before);
    await how();
    await until('the end', () => !runs(b.starts('open').at(-1)!.pid));
    await sleep(300);
  };
  await ended(drawTelling(0));
  assert.equal(told, 1);
  await b.fake(name, 'new');
  await ended(drawTelling());
  assert.equal(told, 1);
  // konai-note is about to end. It fails only after that.
  const go = path.join(b.dir, 'go');
  await b.fake(name, 'new', `if (!process.argv.includes('--konai-render')) { process.exitCode = 1; ${waitFor(go)} }`);
  const draw = drawTelling();
  await ended(draw, async () => {
    await draw.end();
    await fs.writeFile(go, '');
  });
  assert.equal(told, 1);
});

test('open: a drawing that was started again since is not told of for the first start, but for the last', async (t) => {
  const b = await bench(t);
  const [first, second] = [path.join(b.dir, 'first'), path.join(b.dir, 'second')];
  // Each fails when its file is there.
  const failsAt = (go: string): string => `if (!process.argv.includes('--konai-render')) { process.exitCode = 1; ${waitFor(go)} }`;
  let file = await b.fake(path.join('a', name), 'new', failsAt(first));
  let told = 0;
  const draw = drawWith({ places: () => [file], root: () => null, onNotOpened: () => { told++; } });
  const other = path.join(b.dir, 'other.konai');
  await fs.copyFile(b.drawing, other);
  const open = async (drawing: string): Promise<number> => {
    const before = b.starts('open').length;
    assert.equal(await draw.open(drawing), 'opened');
    await until('the start', () => b.starts('open').length > before);
    return b.starts('open').at(-1)!.pid;
  };
  const pid = await open(b.drawing);
  file = await b.fake(path.join('b', name), 'new', failsAt(second));
  await open(b.drawing);
  await fs.writeFile(first, '');
  await until('the end', () => !runs(pid));
  await sleep(300);
  assert.equal(told, 0);
  // Another drawing changes nothing.
  await open(other);
  await fs.writeFile(second, '');
  await until('both', () => told === 2);
});

test('open: goes on when konai-note ends', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new', STAYS);
  const note = spawn(process.execPath, ['--input-type=module', '-e', `
    const { createKonaiDraw } = await import(${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, '../../src/main/konaiDraw.ts')).href)});
    const draw = createKonaiDraw({ places: () => [${JSON.stringify(file)}], root: () => null, aboutMs: 60_000, onNotOpened: () => {} });
    if (await draw.open(${JSON.stringify(b.drawing)}) !== 'opened') process.exit(1);`], { stdio: 'inherit' });
  // It ends by itself: nothing in it waits for the window.
  assert.deepEqual(await once(note, 'exit'), [0, null]);
  await until('the start', () => b.starts('open').length > 0);
  const { pid } = b.starts('open')[0]!;
  await sleep(200);
  assert.ok(runs(pid));
  process.kill(pid);
  await until('the end', () => !runs(pid));
});

// On Windows only the program itself goes with konai-note, not what it has started.
test('render: does not go on when konai-note ends', { skip: windows }, async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'renderHangs');
  const note = spawn(process.execPath, ['--input-type=module', '-e', `
    import { existsSync, readFileSync } from 'node:fs';
    const { createKonaiDraw } = await import(${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, '../../src/main/konaiDraw.ts')).href)});
    const draw = createKonaiDraw({ places: () => [${JSON.stringify(file)}], root: () => null, aboutMs: 60_000 });
    void draw.render(${JSON.stringify(b.drawing)}, new AbortController().signal);
    setInterval(() => { if (existsSync(${JSON.stringify(b.log)}) && readFileSync(${JSON.stringify(b.log)}, 'utf8').includes('"what":"render"')) process.exit(); }, 20);`], { stdio: 'inherit' });
  await once(note, 'exit');
  const [{ pid, child }] = b.starts('render') as [Start];
  await until('the end', () => !runs(pid) && !runs(child!));
  assert.deepEqual(await fs.readdir(b.temp), []);
});

test('end: stops the question and the picture with all they have started, and nothing is started after it', async (t) => {
  for (const [how, what] of [['hang', 'about'], ['renderHangs', 'render']] as const) {
    const b = await bench(t);
    const file = await b.fake(name, how);
    const draw = drawWith({ places: () => [file], root: () => null });
    const { signal } = new AbortController();
    const all = Promise.all([draw.find(), draw.look(file), draw.render(b.drawing, signal)]);
    await until('the start', () => b.starts(what).length > 0);
    await draw.end();
    assert.deepEqual(await fs.readdir(b.temp), []);
    const before = b.starts().length;
    assert.equal((await all)[2], 'failed');
    assert.deepEqual([await draw.find(), await draw.look(file), await draw.open(b.drawing), await draw.render(b.drawing, signal)], [none, none, 'failed', 'failed']);
    await draw.end();
    assert.equal(b.starts().length, before);
    await nothingLeft(b);
  }
});

test('end: leaves the window of konai-draw open', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new', STAYS);
  const draw = drawWith({ places: () => [file], root: () => null });
  assert.equal(await draw.open(b.drawing), 'opened');
  await until('the start', () => b.starts('open').length > 0);
  await draw.end();
  const { pid } = b.starts('open')[0]!;
  await sleep(200);
  assert.ok(runs(pid));
  process.kill(pid);
  await until('the end', () => !runs(pid));
});

/** Runs code in the Electron of the app, with createKonaiDraw as the app has it in its bundle; gives what it says. */
async function inElectron(b: Bench, code: string): Promise<string> {
  const outfile = path.join(b.dir, 'konaiDraw.cjs');
  await build({ ...bundles().find((one: { outfile: string }) => one.outfile === 'out/main.cjs'), entryPoints: ['src/main/konaiDraw.ts'], outfile });
  const script = path.join(b.dir, 'script.cjs');
  await fs.writeFile(script, `const { createKonaiDraw } = require('./konaiDraw.cjs'); ${code}`);
  const electron = createRequire(import.meta.url)('electron') as string;
  const app = spawn(electron, [script], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let said = '';
  app.stdout.setEncoding('utf8').on('data', (text: string) => { said += text; });
  await once(app, 'close');
  return said;
}

test('in Electron, which takes an .asar for a folder, one that is left in the temporary folder goes as well', async (t) => {
  const b = await bench(t);
  await fs.writeFile(path.join(b.dir, 'a.txt'), 'x');
  const asar = path.join(b.dir, 'made.asar');
  await createPackageFromFiles(b.dir, asar, [path.join(b.dir, 'a.txt')]);
  // As an AppImage or a portable .exe does that is ended by force.
  const file = await b.program(name, `process.env.FAKE_DRAW = 'renderHangs'; process.env.FAKE_DRAW_LOG = ${JSON.stringify(b.log)};
    const fs = require('node:fs'); const to = process.env.TEMP + '/app/resources'; fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(${JSON.stringify(asar)}, to + '/app.asar'); require(${JSON.stringify(FAKE)});`);
  const draw = `createKonaiDraw({ places: () => [${JSON.stringify(file)}], root: () => null, aboutMs: ${LONGEST_MS} })`;
  assert.equal((await inElectron(b, `${draw}.find().then(({ kind }) => console.log(kind));`)).trim(), 'ready');
  assert.deepEqual(await fs.readdir(b.temp), []);
  // On Windows what the program has started may hold the folder.
  if (windows) return;
  await inElectron(b, `void ${draw}.render(${JSON.stringify(b.drawing)}, new AbortController().signal);
    const { existsSync, readFileSync } = require('node:fs');
    setInterval(() => { if (existsSync(${JSON.stringify(b.log)}) && readFileSync(${JSON.stringify(b.log)}, 'utf8').includes('"what":"render"')) process.exit(); }, 20);`);
  assert.deepEqual(await fs.readdir(b.temp), []);
});

test('open: an old one is not started with a drawing', async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'old');
  assert.equal(await drawWith({ places: () => [file], root: () => null }).open(b.drawing), 'old');
  assert.equal(await drawWith({ places: () => [], root: () => null }).open(b.drawing), 'none');
  assert.deepEqual(b.starts().map(({ what }) => what), ['about']);
});

test('nothing of the AppImage that konai-note is itself gets to konai-draw', { skip: windows }, async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new');
  setEnv(t, {
    APPDIR: '/tmp/.mount_note', APPIMAGE: '/n.AppImage', OWD: '/o', ARGV0: 'n', ELECTRON_RUN_AS_NODE: '1', PORTABLE_EXECUTABLE_DIR: 'p',
    LD_LIBRARY_PATH: '/tmp/.mount_note/usr/lib:', GSETTINGS_SCHEMA_DIR: '/tmp/.mount_note/schemas:/usr/schemas',
    PATH: `/tmp/.mount_note:/tmp/.mount_note/usr/sbin:/tmp/.mount_note2:${process.env['PATH']}`, XDG_DATA_DIRS: './share/:/tmp/.mount_note/share/:/usr/share/',
  });
  const wanted = process.env['PATH']!.split(':').slice(2).join(':');
  const draw = drawWith({ places: () => [file], root: () => null });
  assert.equal(await draw.open(b.drawing), 'opened');
  await until('the start', () => b.starts('open').length > 0);
  for (const { env } of b.starts()) {
    for (const gone of ['APPDIR', 'APPIMAGE', 'OWD', 'ARGV0', 'ELECTRON_RUN_AS_NODE', 'PORTABLE_EXECUTABLE_DIR', 'LD_LIBRARY_PATH']) assert.equal(env[gone], undefined, gone);
    assert.deepEqual([env['GSETTINGS_SCHEMA_DIR'], env['PATH'], env['XDG_DATA_DIRS']], ['/usr/schemas', wanted, './share/:/usr/share/']);
  }
});

const locks = !windows && process.getuid?.() !== 0;
test('a program that cannot be started any more is forgotten, and no other', { skip: !locks && 'nothing can be locked here' }, async (t) => {
  const b = await bench(t);
  const file = await b.fake(name, 'new');
  const before = await b.mute(path.join('a', name));
  const draw = drawWith({ places: () => [before, file], root: () => null });
  const { signal } = new AbortController();
  for (const fails of [() => draw.open(b.drawing), () => draw.render(b.drawing, signal)]) {
    assert.equal((await draw.find()).kind, 'ready');
    // Neither its time nor its size is another by this.
    await fs.chmod(file, 0o644);
    assert.equal(await fails(), 'failed');
    assert.deepEqual(await draw.find(), none);
    await fs.chmod(file, 0o755);
  }
  assert.equal((await draw.find()).kind, 'ready');
  // One that never answers would be waited for again.
  assert.equal(b.starts().filter(({ env }) => env['FAKE_DRAW'] === 'silent').length, 1);
});

test('fixed: that program and no other, with its own arguments and environment', async (t) => {
  const b = await bench(t);
  const other = await b.fake(name, 'new');
  const fixed = { command: realpathSync.native(process.execPath), args: [FAKE], env: { FAKE_DRAW: 'old', FAKE_DRAW_LOG: b.log } };
  const draw = drawWith({ places: () => [other], root: () => null, fixed });
  assert.deepEqual(told(await draw.find()), { kind: 'old', program: fixed });
  assert.ok(await draw.render(b.drawing, new AbortController().signal) instanceof Uint8Array);
  assert.deepEqual(b.starts().map(({ env }) => env['FAKE_DRAW']), ['old', 'old']);
});
