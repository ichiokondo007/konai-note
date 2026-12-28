import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, mock, test } from 'node:test';
import { copiedPicture, copyOf } from '../../src/main/copiedPicture.ts';

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-test-'));
let n = 0;
let root = '';
beforeEach(async () => {
  root = path.join(base, String(++n), 'proj');
  await fs.mkdir(path.join(root, 'asset'), { recursive: true });
  await put('asset/a.png', 'png');
});
after(() => fs.rm(base, { recursive: true, force: true }));

const put = (rel: string, data: string) => fs.writeFile(path.join(root, rel), data);
const folderOf = async (dir: string) => createHash('sha256').update(await fs.realpath(dir)).digest('hex').slice(0, 16);
const marked = async (rel: string) => `<img src="data:image/png;base64,AAAA" data-konai-note="${await folderOf(root)}/${rel}">`;

test('copyOf: the bytes of the picture, and its HTML with the mark of the folder', async () => {
  await put('asset/図 1.svg', '<svg/>');
  const copy = await copyOf(root, 'asset/図 1.svg');
  assert.equal(copy.bytes.toString(), '<svg/>');
  assert.equal(copy.html, `<img src="data:image/svg+xml;base64,PHN2Zy8+" data-konai-note="${await folderOf(root)}/asset/図 1.svg">`);
});

test('copyOf fails for what is no picture of the folder', async () => {
  await put('asset/x.sh', 'x');
  await fs.mkdir(path.join(root, 'asset', 'dir.png'));
  await fs.writeFile(path.join(root, '..', 'out.png'), 'x');
  for (const rel of ['asset/none.png', 'asset/x.sh', 'asset/dir.png', '../out.png', '', path.join(root, 'asset', 'a.png')]) await assert.rejects(copyOf(root, rel), rel);
});

test('copyOf refuses a file over 100 MB by its size', async () => {
  await put('asset/large.png', '');
  await fs.truncate(path.join(root, 'asset', 'large.png'), 100 * 1024 * 1024 + 1);
  const { readFile } = fs;
  const read = mock.method(fs, 'readFile', readFile);
  try {
    await assert.rejects(copyOf(root, 'asset/large.png'), /too large/);
    assert.equal(read.mock.callCount(), 0);
  } finally {
    read.mock.restore();
  }
});

test('copiedPicture gives the path of what was copied, as long as it is there', async () => {
  for (const rel of ['asset/a.png', 'top.png', 'asset/図 #1&2 100%.png']) {
    await put(rel, 'x');
    assert.equal(await copiedPicture(root, (await copyOf(root, rel)).html), rel);
  }
  const { html } = await copyOf(root, 'asset/a.png');
  await fs.rm(path.join(root, 'asset', 'a.png'));
  assert.equal(await copiedPicture(root, html), null);
});

test('copiedPicture: null in another folder, also where a picture of that name is there', async () => {
  const other = path.join(base, String(n), 'other');
  await fs.cp(root, other, { recursive: true });
  const { html } = await copyOf(root, 'asset/a.png');
  assert.equal(await copiedPicture(other, html), null);
  assert.equal(await copiedPicture(root, html.replace(await folderOf(root), '0123456789abcdef')), null);
  assert.equal(await copiedPicture(root, 'text'), null);
});

test('copiedPicture knows the folder also when it was opened by a link to it', async (t) => {
  const link = path.join(base, String(n), 'link');
  try {
    await fs.symlink(root, link, 'junction');
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    return t.skip('no right to make links');
  }
  assert.equal(await copiedPicture(link, (await copyOf(root, 'asset/a.png')).html), 'asset/a.png');
});

test('copiedPicture: null for a mark that another app could have written', async () => {
  await put('asset/x.sh', 'x');
  await put('note.md', 'x');
  await fs.mkdir(path.join(root, 'asset', 'dir.png'));
  await fs.writeFile(path.join(root, '..', 'out.png'), 'x');
  assert.equal(await copiedPicture(root, await marked('asset/a.png')), 'asset/a.png');
  const paths = ['../out.png', 'asset/../../out.png', 'asset/../asset/a.png', './asset/a.png', 'asset//a.png', '/asset/a.png', 'asset\\a.png', '..\\out.png', path.join(root, 'asset', 'a.png'), 'C:/a.png',
    'asset/x.sh', 'note.md', 'asset/dir.png', 'asset', 'asset/a.png\0', 'asset/none.png', 'https://example.com/a.png', `${'a/'.repeat(5000)}a.png`];
  for (const rel of paths) assert.equal(await copiedPicture(root, await marked(rel)), null, rel.slice(0, 100));
});

test('copiedPicture: null for a link that leads to what is no picture, or out of the folder', async (t) => {
  await put('asset/x.sh', 'x');
  await fs.writeFile(path.join(root, '..', 'out.png'), 'x');
  try {
    await fs.symlink('x.sh', path.join(root, 'asset', 'script.png'));
    await fs.symlink(path.join('..', '..', 'out.png'), path.join(root, 'asset', 'out.png'));
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    return t.skip('no right to make links');
  }
  for (const rel of ['asset/script.png', 'asset/out.png']) assert.equal(await copiedPicture(root, await marked(rel)), null, rel);
});

// Such a name cannot be linked: resolveLink refuses it. It goes in as a copy, under another name.
test('copiedPicture: null for a name with a colon', { skip: process.platform === 'win32' }, async () => {
  await put('asset/a:b.png', 'x');
  assert.equal(await copiedPicture(root, (await copyOf(root, 'asset/a:b.png')).html), null);
});
