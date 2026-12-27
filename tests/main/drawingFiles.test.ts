import { after, beforeEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EMPTY_DRAWING } from '../../src/core/drawings.ts';
import { drawingFile, makeDrawing, putPicture } from '../../src/main/drawingFiles.ts';

const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-drawings-')));
after(() => fs.rm(base, { recursive: true, force: true }));
let n = 0;
let root = '';
beforeEach(async () => {
  root = path.join(base, String(++n), 'proj');
  await fs.mkdir(root, { recursive: true });
});

async function put(rel: string, data = ''): Promise<string> {
  const file = path.join(root, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
  return file;
}

/** Makes root/rel a link to target; false (and the test skipped) where links cannot be made (Windows without the right). */
async function link(t: TestContext, target: string, rel: string): Promise<boolean> {
  try {
    await fs.symlink(target, path.join(root, rel), 'file');
    return true;
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    t.skip('no right to make symlinks');
    return false;
  }
}

test('drawingFile: a drawing right in asset/konai/, and nothing else', async () => {
  const file = await put('asset/konai/x y 図.konai');
  assert.equal(await drawingFile(root, 'asset/konai/x y 図.konai'), file);
  await put('../x.konai');
  for (const rel of ['docs/x.konai', 'asset/x.konai', 'asset/konai/x.md', 'asset/konai/deep/x.konai']) await put(rel);
  await fs.mkdir(path.join(root, 'asset/konai/dir.konai'));
  const refused = ['../x.konai', 'asset/konai/../../../x.konai', 'docs/x.konai', 'asset/x.konai', 'asset/konai/x.md', 'asset/konai/deep/x.konai',
    'asset/konai/dir.konai', 'asset/konai/gone.konai', 'asset/konai', '', file];
  for (const rel of refused) await assert.rejects(drawingFile(root, rel), rel);
});

test('drawingFile: a link counts as what it leads to', async (t) => {
  await put('run.sh');
  await put('asset/konai/.git/x.konai');
  await fs.writeFile(path.join(root, '..', 'outside.konai'), '');
  const drawing = await put('docs/kept.konai');
  if (!await link(t, path.join(root, 'run.sh'), 'asset/konai/script.konai')) return;
  await link(t, path.join(root, '..', 'outside.konai'), 'asset/konai/outside.konai');
  await link(t, path.join(root, 'asset/konai/.git/x.konai'), 'asset/konai/git.konai');
  await link(t, drawing, 'asset/konai/linked.konai');
  for (const name of ['script', 'outside', 'git']) await assert.rejects(drawingFile(root, `asset/konai/${name}.konai`), name);
  assert.equal(await drawingFile(root, 'asset/konai/linked.konai'), drawing);
});

test('makeDrawing: an empty drawing, and the folders for it', async () => {
  assert.deepEqual(await makeDrawing(root, '図 #1'), { kind: 'made', drawing: 'asset/konai/図 #1.konai', picture: null });
  assert.equal(await fs.readFile(path.join(root, 'asset/konai/図 #1.konai'), 'utf8'), EMPTY_DRAWING);
  assert.deepEqual(await fs.readdir(path.join(root, 'asset')), ['konai']);
  assert.deepEqual(await fs.readdir(path.join(root, 'asset/konai')), ['図 #1.konai']);
});

test('makeDrawing: a name that is taken, in capitals or not, by a drawing or a picture', async () => {
  await put('asset/konai/Hoge.konai', 'drawing');
  assert.deepEqual(await makeDrawing(root, 'hoge'), { kind: 'taken', drawing: 'asset/konai/Hoge.konai', picture: null });
  await put('asset/HOGE.PNG', 'picture');
  assert.deepEqual(await makeDrawing(root, 'hoge'), { kind: 'taken', drawing: 'asset/konai/Hoge.konai', picture: 'asset/HOGE.PNG' });
  await put('asset/only.png');
  assert.deepEqual(await makeDrawing(root, 'only'), { kind: 'taken', drawing: null, picture: 'asset/only.png' });
  assert.deepEqual(await fs.readdir(path.join(root, 'asset/konai')), ['Hoge.konai']);
  assert.equal(await fs.readFile(path.join(root, 'asset/konai/Hoge.konai'), 'utf8'), 'drawing');
});

test('makeDrawing: the same name twice at once is made once', async () => {
  const both = await Promise.all([makeDrawing(root, 'a'), makeDrawing(root, 'a')]);
  assert.deepEqual(both.map(({ kind }) => kind).sort(), ['made', 'taken']);
  assert.deepEqual(both.map(({ drawing }) => drawing), ['asset/konai/a.konai', 'asset/konai/a.konai']);
});

test('makeDrawing: at once for names that differ in capitals only, one is made', async () => {
  const both = await Promise.all([makeDrawing(root, 'Q'), makeDrawing(root, 'q')]);
  assert.deepEqual(both, [{ kind: 'made', drawing: 'asset/konai/Q.konai', picture: null }, { kind: 'taken', drawing: 'asset/konai/Q.konai', picture: null }]);
  // One that fails does not stop those after it.
  await assert.rejects(makeDrawing(root, 'a/b'));
  assert.equal((await makeDrawing(root, 'r')).kind, 'made');
});

test('makeDrawing: what is there under the name but is no drawing is not given as one', async (t) => {
  await put('asset/konai/U.KONAI', 'x');
  await fs.mkdir(path.join(root, 'asset/konai/dir.konai'));
  for (const name of ['u', 'dir']) assert.deepEqual(await makeDrawing(root, name), { kind: 'taken', drawing: null, picture: null }, name);
  assert.deepEqual((await fs.readdir(path.join(root, 'asset/konai'))).sort(), ['U.KONAI', 'dir.konai']);
  await put('run.sh');
  if (!await link(t, path.join(root, 'run.sh'), 'asset/konai/script.konai')) return;
  assert.deepEqual(await makeDrawing(root, 'script'), { kind: 'taken', drawing: null, picture: null });
});

test('makeDrawing: no second folder beside one that differs in capitals only', async () => {
  for (const [i, folder] of ['Asset', 'asset/Konai'].entries()) {
    const project = path.join(root, String(i));
    await fs.mkdir(path.join(project, folder), { recursive: true });
    await assert.rejects(makeDrawing(project, 'a'), folder);
    assert.deepEqual(await fs.readdir(path.join(project, folder)), []);
    assert.deepEqual(await fs.readdir(path.join(project, path.dirname(folder))), [path.basename(folder)]);
  }
});

test('makeDrawing: only a name that every OS takes, and only in the project', async () => {
  for (const name of ['', '.', '..', 'a/b', '../a', 'a\\b', 'CON', ' a', 'a ', 'a:b', 'x'.repeat(300)]) await assert.rejects(makeDrawing(root, name), name);
  assert.deepEqual(await fs.readdir(root), []);
  const elsewhere = path.join(root, '..', 'elsewhere');
  await fs.mkdir(elsewhere);
  await fs.symlink(elsewhere, path.join(root, 'asset'), 'junction');
  await assert.rejects(makeDrawing(root, 'a'));
  assert.deepEqual(await fs.readdir(elsewhere), []);
});

test('putPicture: written when it is another, and else left as it is', async () => {
  await fs.mkdir(path.join(root, 'asset'));
  const file = path.join(root, 'asset/a.png');
  assert.equal(await putPicture(root, 'asset/a.png', new Uint8Array([1, 2])), 'written');
  await fs.utimes(file, 1000, 1000);
  const before = await fs.stat(file);
  assert.equal(await putPicture(root, 'asset/a.png', new Uint8Array([1, 2])), 'same');
  const after = await fs.stat(file);
  assert.deepEqual([after.mtimeMs, after.ino], [before.mtimeMs, before.ino]);
  for (const bytes of [[1, 3], [1, 3, 4]]) {
    assert.equal(await putPicture(root, 'asset/a.png', new Uint8Array(bytes)), 'written');
    assert.deepEqual([...await fs.readFile(file)], bytes);
  }
  assert.deepEqual(await fs.readdir(path.join(root, 'asset')), ['a.png']);
});

test('putPicture: only a .png right in asset/, also after links', async (t) => {
  const png = new Uint8Array([1]);
  for (const rel of ['a.png', 'docs/a.png', 'asset/deep/a.png', 'asset/a.jpg', 'asset/a.md', 'asset/konai/a.konai', '../a.png', 'asset/../../a.png']) {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await assert.rejects(putPicture(root, rel, png), rel);
  }
  const script = await put('run.sh', 'x');
  if (!await link(t, script, 'asset/script.png')) return;
  await assert.rejects(putPicture(root, 'asset/script.png', png));
  assert.equal(await fs.readFile(script, 'utf8'), 'x');
});

test('putPicture: not over another picture, by a link or by a name in other capitals', async (t) => {
  const png = new Uint8Array([1]);
  await put('asset/PIC.png', 'own');
  await assert.rejects(putPicture(root, 'asset/pic.png', png));
  assert.deepEqual(await fs.readdir(path.join(root, 'asset')), ['PIC.png']);
  assert.equal(await fs.readFile(path.join(root, 'asset/PIC.png'), 'utf8'), 'own');
  const [photo, other] = [await put('asset/photo.png', 'own'), await put('docs/x.png', 'own')];
  if (!await link(t, photo, 'asset/a.png')) return;
  await link(t, other, 'asset/b.png');
  for (const rel of ['asset/a.png', 'asset/b.png']) await assert.rejects(putPicture(root, rel, png), rel);
  for (const file of [photo, other]) assert.equal(await fs.readFile(file, 'utf8'), 'own');
});
