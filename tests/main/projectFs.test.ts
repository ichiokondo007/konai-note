import { after, beforeEach, mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_HELD_BYTES, MAX_TEXT_BYTES, changeablePath, create, createFile, entryPath, existingPath, holding, inside, list, namesAnother, openablePath, pictureFile, read, relativePath, rename, write, writeBytes } from '../../src/main/projectFs.ts';

const base = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-test-'));
let n = 0;
let root = '';
let outside = '';
beforeEach(async () => {
  root = path.join(base, String(++n), 'proj');
  // Its name starts with the project's: comparing the paths as text would let it through.
  outside = path.join(base, String(n), 'proj-other');
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(outside);
});
after(() => fs.rm(base, { recursive: true, force: true }));

/** Where no question is expected. */
const renamed = (from: string, to: string) => rename(root, from, to, async (...names) => assert.fail(`asked: ${names}`));
const put = (rel: string, data: string | Uint8Array) => fs.writeFile(path.join(root, rel), data);
const get = (rel: string) => fs.readFile(path.join(root, rel), 'utf8');

/** Makes root/rel a link to target; false (and the test skipped) where links cannot be made (Windows without the right). */
async function link(t: TestContext, target: string, rel: string, type: 'dir' | 'file'): Promise<boolean> {
  try {
    await fs.symlink(target, path.join(root, rel), type);
    return true;
  } catch (err) {
    if (process.platform !== 'win32') throw err;
    t.skip('no right to make symlinks');
    return false;
  }
}

test('inside: a path in the project, there or not', async () => {
  await put('a.md', '');
  assert.equal(await inside(root, 'a.md'), path.join(root, 'a.md'));
  assert.equal(await inside(root, 'new/dir/b.md'), path.join(root, 'new', 'dir', 'b.md'));
  assert.equal(await inside(root, 'x/../a.md'), path.join(root, 'a.md'));
  assert.equal(await inside(root, '..a/...md'), path.join(root, '..a', '...md'));
  assert.equal(await inside(root, ''), root);
});

test('a path out of the project is neither read nor written', async () => {
  await put('in.md', 'x');
  const paths = ['..', '../x', 'a/../../x', '../proj-other/x', '/etc/passwd', path.join(outside, 'x'), 'C:\\x', 'C:/x', '\\\\host\\share\\x', '\\x', 'a\0b'];
  for (const rel of paths) {
    assert.equal(await inside(root, rel), null, JSON.stringify(rel));
    const refused = { message: 'outside the project' };
    await assert.rejects(write(root, rel, 'x'), refused);
    await assert.rejects(writeBytes(root, rel, new Uint8Array(1)), refused);
    await assert.rejects(create(root, rel, false), refused);
    await assert.rejects(create(root, rel, true), refused);
    await assert.rejects(renamed(rel, 'y'), refused);
    await assert.rejects(renamed('in.md', rel), refused);
    await assert.rejects(read(root, rel), refused);
    await assert.rejects(list(root, rel), refused);
    await assert.rejects(entryPath(root, rel), refused);
  }
  assert.deepEqual(await fs.readdir(root), ['in.md']);
  assert.deepEqual(await fs.readdir(outside), []);
  assert.deepEqual((await fs.readdir(path.dirname(root))).sort(), ['proj', 'proj-other']);
});

test('the project itself is not one of its files', async () => {
  for (const rel of ['', '.', 'a/..']) {
    await assert.rejects(write(root, rel, 'x'));
    await assert.rejects(renamed(rel, 'y'));
    await assert.rejects(entryPath(root, rel));
  }
  assert.deepEqual((await fs.readdir(path.dirname(root))).sort(), ['proj', 'proj-other']);
});

test('the project under another case is still the project itself', { skip: process.platform !== 'win32' }, async () => {
  for (const rel of ['../PROJ', '../Proj/']) {
    const refused = { message: 'the project itself is not an entry' };
    await assert.rejects(entryPath(root, rel), refused);
    await assert.rejects(changeablePath(root, rel), refused);
    await assert.rejects(renamed(rel, 'y'), refused);
    await assert.rejects(write(root, rel, 'x'), refused);
  }
});

test('nothing under .git is changed, and it can be read', async (t) => {
  await fs.mkdir(path.join(root, '.git'));
  await put('.git/config', 'c');
  await fs.mkdir(path.join(root, 'sub'));
  await put('a.md', 'a');
  const refused = { message: '.git is not to be changed' };
  const paths = ['.git', '.git/config', '.git/hooks/new', '.GIT/config', './x/../.git/config', 'sub/.git', 'sub/.git/config', 'sub/.GIT/hooks/x'];
  if (await link(t, path.join(root, '.git'), 'alias', 'dir')) paths.push('alias/config', 'alias/hooks/new');
  for (const rel of paths) {
    await assert.rejects(write(root, rel, 'x'), refused, rel);
    await assert.rejects(writeBytes(root, rel, new Uint8Array(1)), refused, rel);
    await assert.rejects(create(root, rel, false), refused, rel);
    await assert.rejects(create(root, rel, true), refused, rel);
    await assert.rejects(renamed(rel, 'y'), refused, rel);
    await assert.rejects(renamed('a.md', rel), refused, rel);
    await assert.rejects(changeablePath(root, rel), refused, rel);
  }
  assert.deepEqual(await fs.readdir(path.join(root, '.git')), ['config']);
  assert.deepEqual(await read(root, '.git/config'), { kind: 'text', text: 'c' });
  // Only that name: these are ordinary files.
  await rename(root, 'a.md', '.gitignore', async () => true);
  await create(root, '.github', true);
  await write(root, '.github/a.md', 'x');
});

test('namesAnother: what Windows would take for another name, only there', () => {
  const bad = ['.git.', '.git ', '.git. .', '.GIT...', '.git./config', 'a/.git ', 'a./b.md', 'a\\b.', 'a.md:x', 'a.md::$DATA', '.git::$INDEX_ALLOCATION', 'c:a', '...', ' '];
  const good = ['', 'a.md', '.git', '.gitignore', 'a/b.c/d', '..a/...md', ' a', 'x/../a.md', './a.md', '..'];
  assert.deepEqual([...bad, ...good].filter((rel) => namesAnother(rel, 'win32')), bad);
  assert.deepEqual([...bad, ...good].filter((rel) => namesAnother(rel, 'linux')), []);
});

test('on Windows, nothing is reached by another name for it', async (t) => {
  await fs.mkdir(path.join(root, '.git'));
  await put('a.md', 'x');
  if (process.platform !== 'win32') {
    // Here these are names like any other: with files that have them, only the rule for Windows can refuse them.
    await fs.mkdir(path.join(root, '.git.'));
    for (const rel of ['.git ', '.git./x', '.git::$INDEX_ALLOCATION', 'a.md.', 'a.md:s']) await put(rel, 'x');
    const { platform } = process;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    t.after(() => Object.defineProperty(process, 'platform', { value: platform }));
  }
  const before = await fs.readdir(root, { recursive: true });
  const none = new Uint8Array();
  // Functions, called one at a time: a promise that fails while another is awaited has no one to handle it.
  const acts: Record<string, (rel: string) => Promise<unknown>> = {
    changeablePath: (rel) => changeablePath(root, rel),
    openablePath: (rel) => openablePath(root, rel),
    existingPath: (rel) => existingPath(root, rel),
    write: (rel) => write(root, rel, ''),
    writeBytes: (rel) => writeBytes(root, rel, none),
    createFile: (rel) => createFile(root, rel, none),
    create: (rel) => create(root, rel, false),
    'rename from': (rel) => renamed(rel, 'b.md'),
    'rename to': (rel) => renamed('a.md', rel),
    read: (rel) => read(root, rel),
  };
  const wrong: string[] = [];
  for (const rel of ['.git.', '.git ', '.git./x', '.git::$INDEX_ALLOCATION', 'a.md.', 'a.md:s']) {
    for (const [name, act] of Object.entries(acts)) {
      const said = await act(rel).then((result) => `not refused, ${JSON.stringify(result)}`, String);
      if (said !== 'Error: outside the project') wrong.push(`${name} ${JSON.stringify(rel)}: ${said}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(await fs.readdir(root, { recursive: true }), before);
  assert.equal(await get('a.md'), 'x');
});

test('a symlink that leads out is not followed', async (t) => {
  await fs.writeFile(path.join(outside, 'a'), 'secret');
  if (!await link(t, outside, 'link', 'dir')) return;
  await link(t, path.join(outside, 'a'), 'file', 'file');
  await link(t, path.join(outside, 'none'), 'dangling', 'file');
  for (const rel of ['link', 'link/a', 'link/new', 'link/new/deep', 'file', 'dangling', 'dangling/x']) {
    assert.equal(await inside(root, rel), null, rel);
    await assert.rejects(read(root, rel), rel);
    await assert.rejects(writeBytes(root, rel, new Uint8Array(1)), rel);
    await assert.rejects(create(root, rel, true), rel);
  }
  await assert.rejects(list(root, 'link'));
  assert.deepEqual(await fs.readdir(outside), ['a']);
  assert.equal(await fs.readFile(path.join(outside, 'a'), 'utf8'), 'secret');
  // They are in the list, but not as folders to open.
  assert.deepEqual((await list(root, '')).map((e) => [e.name, e.dir]), [['dangling', false], ['file', false], ['link', false]]);
});

test('a symlink within the project works, and writing keeps it', async (t) => {
  await fs.mkdir(path.join(root, 'docs'));
  await put('docs/a.md', 'old');
  if (!await link(t, path.join(root, 'docs'), 'd', 'dir')) return;
  await link(t, path.join('docs', 'a.md'), 'README.md', 'file');
  assert.deepEqual(await list(root, 'd'), [{ name: 'a.md', path: 'd/a.md', dir: false }]);
  assert.equal((await list(root, '')).find((e) => e.name === 'd')?.dir, true);
  await write(root, 'README.md', 'new');
  assert.equal(await get('docs/a.md'), 'new');
  assert.equal((await fs.lstat(path.join(root, 'README.md'))).isSymbolicLink(), true);
});

test('a project opened through a symlink works', async (t) => {
  await put('a.md', 'x');
  if (!await link(t, root, '../alias', 'dir')) return;
  const alias = path.join(path.dirname(root), 'alias');
  assert.deepEqual(await read(alias, 'a.md'), { kind: 'text', text: 'x' });
});

test('list: folders first, by name, no .git, node_modules shown', async () => {
  for (const dir of ['docs', 'docs/sub', 'node_modules', '.git']) await fs.mkdir(path.join(root, dir));
  for (const file of ['a10.md', 'a2.md', 'docs/b.md', 'docs/.git']) await put(file, '');
  assert.deepEqual(await list(root, ''), [
    { name: 'docs', path: 'docs', dir: true },
    { name: 'node_modules', path: 'node_modules', dir: true },
    { name: 'a2.md', path: 'a2.md', dir: false },
    { name: 'a10.md', path: 'a10.md', dir: false },
  ]);
  assert.deepEqual(await list(root, 'docs'), [
    { name: 'sub', path: 'docs/sub', dir: true },
    { name: 'b.md', path: 'docs/b.md', dir: false },
  ]);
  await assert.rejects(list(root, 'none'));
});

test('read: text, binary, not UTF-8, too large, missing', async () => {
  await put('a.md', '# a\r\n');
  await put('bom.md', '\uFEFF# あ\r\nb\n');
  await put('empty.md', '');
  await put('bin.dat', new Uint8Array([0x61, 0, 0x62]));
  await put('sjis.md', new Uint8Array([0x82, 0xa0, 0x82, 0xa2]));
  await put('big.md', new Uint8Array(MAX_TEXT_BYTES + 1).fill(0x61));
  await put('full.md', new Uint8Array(MAX_TEXT_BYTES).fill(0x61));
  assert.deepEqual(await read(root, 'a.md'), { kind: 'text', text: '# a\r\n' });
  assert.deepEqual(await read(root, 'bom.md'), { kind: 'text', text: '\uFEFF# あ\r\nb\n' });
  assert.deepEqual(await read(root, 'empty.md'), { kind: 'text', text: '' });
  assert.deepEqual(await read(root, 'bin.dat'), { kind: 'binary' });
  assert.deepEqual(await read(root, 'sjis.md'), { kind: 'notUtf8' });
  assert.deepEqual(await read(root, 'big.md'), { kind: 'tooLarge', bytes: MAX_TEXT_BYTES + 1 });
  assert.equal((await read(root, 'full.md')).kind, 'text');
  assert.deepEqual(await read(root, 'none.md'), { kind: 'missing' });
  assert.deepEqual(await read(root, 'none/a.md'), { kind: 'missing' });
  assert.deepEqual(await read(root, 'a.md/b.md'), { kind: 'missing' });
  await assert.rejects(read(root, ''));
});

test('write puts the text as it is and leaves no temporary file', async () => {
  const text = '\uFEFF# あ\r\nb\n';
  await write(root, 'a.md', 'old');
  await write(root, 'a.md', text);
  assert.deepEqual(await fs.readFile(path.join(root, 'a.md')), Buffer.from(text, 'utf8'));
  assert.deepEqual(await fs.readdir(root), ['a.md']);
});

test('a write that fails leaves nothing behind', async () => {
  await fs.mkdir(path.join(root, 'dir.md'));
  // The temporary file is written; putting it in the place of a folder is what fails.
  await assert.rejects(write(root, 'dir.md', 'x'), { code: /EISDIR|EPERM|EACCES/ });
  await assert.rejects(write(root, 'none/a.md', 'x'), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(root), ['dir.md']);
  assert.deepEqual(await fs.readdir(path.join(root, 'dir.md')), []);
});

test('write keeps the permissions', { skip: process.platform === 'win32' }, async () => {
  await put('run.md', 'old');
  await fs.chmod(path.join(root, 'run.md'), 0o777);
  await write(root, 'run.md', 'new');
  assert.equal((await fs.stat(path.join(root, 'run.md'))).mode & 0o777, 0o777);
});

test('the temporary file is never more open than the file', { skip: process.platform === 'win32' }, async (t) => {
  await put('private.md', 'old');
  await fs.chmod(path.join(root, 'private.md'), 0o600);
  const modes: number[] = [];
  t.mock.method(fs, 'chmod', async (p: string) => { modes.push((await fs.stat(p)).mode & 0o777); });
  await write(root, 'private.md', 'new');
  assert.deepEqual(modes, [0o600]);
});

// root may write to any file.
test('write refuses a read-only file', { skip: process.getuid?.() === 0 }, async () => {
  await put('locked.md', 'old');
  const file = path.join(root, 'locked.md');
  await fs.chmod(file, 0o444);
  await assert.rejects(write(root, 'locked.md', 'new'));
  await assert.rejects(writeBytes(root, 'locked.md', new Uint8Array(1)));
  assert.equal(await get('locked.md'), 'old');
  assert.deepEqual(await fs.readdir(root), ['locked.md']);
  await fs.chmod(file, 0o666);
});

test('create and rename refuse a name that is taken', async () => {
  await create(root, 'a.md', false);
  await create(root, 'docs', true);
  await create(root, 'docs/b.md', false);
  assert.equal(await get('a.md'), '');
  await put('a.md', 'a');
  for (const dir of [false, true]) {
    await assert.rejects(create(root, 'a.md', dir));
    await assert.rejects(create(root, 'docs', dir));
  }
  await assert.rejects(renamed('docs/b.md', 'a.md'), { message: 'the name is taken' });
  await assert.rejects(renamed('a.md', 'docs'), { message: 'the name is taken' });
  await assert.rejects(renamed('none.md', 'x.md'));
  assert.equal(await get('a.md'), 'a');
  await renamed('a.md', 'docs/c.md');
  assert.equal(await get('docs/c.md'), 'a');
  await renamed('docs', 'notes');
  assert.deepEqual((await fs.readdir(path.join(root, 'notes'))).sort(), ['b.md', 'c.md']);
});

test('rename asks before a file gets another ending', async () => {
  await create(root, 'docs', true);
  for (const name of ['a.md', 'b', 'c.json', '.bashrc']) await put(name, name);
  const asked: string[][] = [];
  const answering = (answer: boolean) => async (...names: string[]) => { asked.push(names); return answer; };
  const pairs = [['a.md', 'run.sh'], ['a.md', 'package.json'], ['a.md', 'Makefile'], ['a.md', '.bashrc2'], ['b', 'b.md'], ['.bashrc', 'bashrc'], ['.bashrc', '.profile'], ['a.md', 'docs/a.sh']];
  const before = await fs.readdir(root);
  for (const [from, to] of pairs) assert.equal(await rename(root, from, to, answering(false)), false, to);
  assert.deepEqual(asked.splice(0), pairs);
  assert.deepEqual(await fs.readdir(root), before);
  assert.equal(await rename(root, 'a.md', 'a.txt', answering(true)), true);
  assert.equal(await get('a.txt'), 'a.md');
  // Not when it cannot be done anyway; and a name that was taken while the person thought is not written over.
  asked.length = 0;
  await assert.rejects(rename(root, 'a.txt', 'c.json', answering(true)), { message: 'the name is taken' });
  assert.deepEqual(asked, []);
  await assert.rejects(rename(root, 'a.txt', 'late.sh', async () => { await put('late.sh', 'late'); return true; }), { message: 'the name is taken' });
  assert.equal(await get('late.sh'), 'late');
  // The same ending, and a folder, whatever its name.
  assert.equal(await renamed('c.json', 'docs/d.JSON'), true);
  assert.equal(await renamed('docs', 'docs.v2'), true);
});

test('read says of a note that it cannot be saved where it is', async (t) => {
  await put('a.md', 'a');
  await put('run.sh', 'x');
  assert.deepEqual(await read(root, 'a.md'), { kind: 'text', text: 'a' });
  assert.deepEqual(await read(root, 'run.sh'), { kind: 'text', text: 'x' });
  if (process.getuid?.() !== 0) {
    await fs.chmod(path.join(root, 'a.md'), 0o444);
    assert.deepEqual(await read(root, 'a.md'), { kind: 'text', text: 'a', notSavable: true });
    await fs.chmod(path.join(root, 'a.md'), 0o666);
  }
  if (await link(t, path.join(root, 'run.sh'), 'linked.md', 'file')) assert.deepEqual(await read(root, 'linked.md'), { kind: 'text', text: 'x', notSavable: true });
});

test('create and rename take no name that the input would refuse', async () => {
  await put('a.md', 'a');
  await fs.mkdir(path.join(root, 'd'));
  const refused = { message: 'not a name for a file' };
  const never = async () => assert.fail('asked');
  // On Windows some of these are refused before, as paths that mean something else.
  for (const name of ['b.txt?\n\nPress Rename to go on.\n\n\n.md', 'd/x\ny.md', 'con.md', 'a*.md', '"a".md', ...(process.platform === 'win32' ? [] : ['a\\b.md', 'a:b.md'])]) {
    await assert.rejects(rename(root, 'a.md', name, never), refused, name);
    await assert.rejects(rename(root, 'd', name, never), refused, name);
    await assert.rejects(create(root, name, false), refused, name);
    await assert.rejects(create(root, name, true), refused, name);
  }
  assert.deepEqual(await fs.readdir(root, { recursive: true }), ['a.md', 'd']);
});

test('what was put in the place of a file while the person was asked is not touched', async () => {
  await put('a.md', 'a');
  await put('other.md', 'other');
  const swap = async () => {
    await fs.rename(path.join(root, 'a.md'), path.join(root, 'away.md'));
    await fs.rename(path.join(root, 'other.md'), path.join(root, 'a.md'));
    return true;
  };
  await assert.rejects(rename(root, 'a.md', 'a.sh', swap), { message: 'something else is there by now' });
  assert.deepEqual((await fs.readdir(root)).sort(), ['a.md', 'away.md']);
  assert.equal(await get('a.md'), 'other');
  const still = holding(path.join(root, 'a.md'));
  await put('a.md', 'written in place');
  still();
  await fs.rm(path.join(root, 'a.md'));
  assert.throws(still);
  assert.throws(() => holding(path.join(root, 'a.md')));
});

test('rename changes only the case', async () => {
  await put('readme.md', 'x');
  await renamed('readme.md', 'README.md');
  assert.deepEqual(await fs.readdir(root), ['README.md']);
});

test('writeBytes makes the folders on the way', async () => {
  const bytes = new Uint8Array([0x89, 0x50, 0, 0xff]);
  await writeBytes(root, 'docs/deep/a.md', bytes);
  assert.deepEqual(new Uint8Array(await fs.readFile(path.join(root, 'docs', 'deep', 'a.md'))), bytes);
  assert.deepEqual(await fs.readdir(path.join(root, 'docs', 'deep')), ['a.md']);
});

test('only notes are written, and pictures in asset/ made', async () => {
  await put('run.sh', 'old');
  const none = new Uint8Array();
  const refused = { message: 'not a file to write' };
  for (const rel of ['run.sh', 'new.sh', 'new', '.bashrc', 'package.json', 'a.png', 'docs/a.png', 'asset/a.sh', 'asset/x/a.png', 'a.md/../run.sh', 'asset/../b.png']) {
    await assert.rejects(write(root, rel, 'x'), refused, rel);
    await assert.rejects(writeBytes(root, rel, none), refused, rel);
    await assert.rejects(createFile(root, rel, none), refused, rel);
    await assert.rejects(create(root, rel, false), refused, rel);
  }
  // Pictures are only made, never written over.
  await assert.rejects(writeBytes(root, 'asset/a.png', none), refused);
  await assert.rejects(write(root, 'asset/a.png', ''), refused);
  assert.deepEqual(await fs.readdir(root), ['run.sh']);
  assert.equal(await get('run.sh'), 'old');
  assert.equal(await createFile(root, 'docs/b.md', none), true);
  assert.equal(await createFile(root, 'asset/a.svg', none), true);
});

test('a link with the name of a note is written through only to a text', async (t) => {
  await fs.mkdir(path.join(root, 'bin'));
  for (const rel of ['bin/run.sh', 'Makefile', 'b.md', 'c.txt']) await put(rel, 'old');
  if (!await link(t, path.join(root, 'bin', 'run.sh'), 'sh.md', 'file')) return;
  await link(t, path.join(root, 'Makefile'), 'make.md', 'file');
  await link(t, path.join(root, 'sh.md'), 'twice.md', 'file');
  await link(t, path.join(root, 'b.md'), 'note.md', 'file');
  await link(t, path.join(root, 'c.txt'), 'text.md', 'file');
  for (const rel of ['sh.md', 'make.md', 'twice.md']) {
    await assert.rejects(write(root, rel, 'new'), { message: 'not a file to write' }, rel);
    await assert.rejects(writeBytes(root, rel, new Uint8Array()), { message: 'not a file to write' }, rel);
    assert.deepEqual(await read(root, rel), { kind: 'text', text: 'old', notSavable: true });
  }
  await write(root, 'note.md', 'new');
  await write(root, 'text.md', 'new');
  assert.deepEqual([await get('bin/run.sh'), await get('Makefile'), await get('b.md'), await get('c.txt')], ['old', 'old', 'new', 'new']);
});

test('read: for a note that is open, what it holds itself is never too large or binary', async () => {
  const text = 'x'.repeat(MAX_TEXT_BYTES + 1);
  await put('big.md', text);
  assert.deepEqual(await read(root, 'big.md'), { kind: 'tooLarge', bytes: text.length });
  assert.deepEqual(await read(root, 'big.md', text.length), { kind: 'text', text });
  // Longer than all the note has: it is something else, whatever is in it.
  assert.deepEqual(await read(root, 'big.md', text.length - 1), { kind: 'tooLarge', bytes: text.length });
  await put('nul.md', 'a\0b');
  assert.deepEqual(await read(root, 'nul.md'), { kind: 'binary' });
  assert.deepEqual(await read(root, 'nul.md', 3), { kind: 'text', text: 'a\0b' });
  // The usual limit holds for what is small.
  assert.deepEqual(await read(root, 'nul.md', 1), { kind: 'text', text: 'a\0b' });
});

test('read: heldBytes that is no size does not lift the limit, and a size lifts it to 64 MB at most', async () => {
  await put('big.md', 'x'.repeat(MAX_TEXT_BYTES + 1));
  const tooLarge = { kind: 'tooLarge', bytes: MAX_TEXT_BYTES + 1 };
  for (const held of [NaN, Infinity, -Infinity, -1, MAX_TEXT_BYTES + 1.5, 2 ** 53]) {
    assert.deepEqual(await read(root, 'big.md', held), tooLarge, String(held));
  }
  // It is as if none was given, for what is small too.
  await put('nul.md', 'a\0b');
  assert.deepEqual(await read(root, 'nul.md', NaN), { kind: 'binary' });
  // Sparse: nothing is written, and nothing read.
  await put('huge.md', '');
  await fs.truncate(path.join(root, 'huge.md'), MAX_HELD_BYTES + 1);
  assert.equal(MAX_HELD_BYTES, 64 * 1024 * 1024);
  assert.deepEqual(await read(root, 'huge.md', Number.MAX_SAFE_INTEGER), { kind: 'tooLarge', bytes: MAX_HELD_BYTES + 1 });
});

test('openablePath: only a known kind, judged by the file itself and not by the name of a link to it', async (t) => {
  const refused = { message: 'not a kind to open' };
  await put('a.txt', '');
  await put('run.sh', '');
  await put('README', '');
  assert.equal(await openablePath(root, 'a.txt'), path.join(await fs.realpath(root), 'a.txt'));
  await assert.rejects(openablePath(root, 'run.sh'), refused);
  await assert.rejects(openablePath(root, 'README'), refused);
  await assert.rejects(openablePath(root, 'none.txt'), { message: 'nothing is there' });
  await assert.rejects(openablePath(root, '../proj-other/a.txt'), { message: 'outside the project' });
  await assert.rejects(openablePath(root, ''));
  await fs.mkdir(path.join(root, 'v1.zip'));
  await assert.rejects(openablePath(root, 'v1.zip'), { message: 'not a file' });
  if (!await link(t, 'run.sh', 'safe.txt', 'file')) return;
  await assert.rejects(openablePath(root, 'safe.txt'), refused);
  await link(t, 'safe.txt', 'safer.pdf', 'file');
  await assert.rejects(openablePath(root, 'safer.pdf'), refused);
  // What is opened is the file that was judged, not the link: it could lead elsewhere by then.
  await link(t, 'a.txt', 'link', 'file');
  assert.equal(await openablePath(root, 'link'), path.join(await fs.realpath(root), 'a.txt'));
});

test('existingPath: what is there in the project, links as they are', async (t) => {
  await put('run.sh', '');
  assert.equal(await existingPath(root, 'run.sh'), path.join(root, 'run.sh'));
  await assert.rejects(existingPath(root, 'none.sh'), { message: 'nothing is there' });
  await assert.rejects(existingPath(root, '../proj-other'), { message: 'outside the project' });
  await assert.rejects(existingPath(root, ''));
  if (!await link(t, 'run.sh', 'safe.txt', 'file')) return;
  assert.equal(await existingPath(root, 'safe.txt'), path.join(root, 'safe.txt'));
});

test('pictureFile: a picture of the project, judged by the file itself and not by the name of a link to it', async (t) => {
  await put('a.png', '');
  await put('secret.txt', '');
  await fs.writeFile(path.join(outside, 'o.png'), '');
  const real = await fs.realpath(root);
  assert.equal(await pictureFile(root, 'a.png'), path.join(real, 'a.png'));
  assert.equal(await pictureFile(root, 'secret.txt'), 'notPicture');
  assert.equal(await pictureFile(root, 'none.png'), 'missing');
  await fs.mkdir(path.join(root, 'dir.png'));
  assert.equal(await pictureFile(root, 'dir.png'), 'missing');
  assert.equal(await pictureFile(root, '../proj-other/o.png'), 'missing');
  if (!await link(t, 'secret.txt', 'x.png', 'file')) return;
  assert.equal(await pictureFile(root, 'x.png'), 'notPicture');
  await link(t, 'x.png', 'y.png', 'file');
  assert.equal(await pictureFile(root, 'y.png'), 'notPicture');
  await link(t, path.join(outside, 'o.png'), 'o.png', 'file');
  assert.equal(await pictureFile(root, 'o.png'), 'missing');
  await link(t, 'a.png', 'b.png', 'file');
  assert.equal(await pictureFile(root, 'b.png'), path.join(real, 'a.png'));
});

test('relativePath: only for what is really in the project', async (t) => {
  await fs.mkdir(path.join(root, 'asset'));
  await put('asset/図 1.png', '');
  await fs.writeFile(path.join(outside, 'o.png'), '');
  assert.equal(await relativePath(root, path.join(root, 'asset', '図 1.png')), 'asset/図 1.png');
  assert.equal(await relativePath(root, path.join(root, 'asset', '..', 'asset', '図 1.png')), 'asset/図 1.png');
  for (const p of [path.join(outside, 'o.png'), path.join(root, 'none.png'), root, path.dirname(root), 'asset/図 1.png', '', 'a\0b']) {
    assert.equal(await relativePath(root, p), null, JSON.stringify(p));
  }
  if (!await link(t, outside, 'away', 'dir')) return;
  assert.equal(await relativePath(root, path.join(root, 'away', 'o.png')), null);
  // The project opened through a link, or the file reached through one.
  const other = path.join(path.dirname(root), 'link');
  await fs.symlink(root, other, 'dir');
  assert.equal(await relativePath(other, path.join(root, 'asset', '図 1.png')), 'asset/図 1.png');
  assert.equal(await relativePath(root, path.join(other, 'asset', '図 1.png')), 'asset/図 1.png');
});

test('createFile: the whole file at once; where there are no hard links, still never over another', async () => {
  const bytes = new Uint8Array(1000).fill(7);
  const linked: unknown[] = [];
  const link = mock.method(fs, 'link', async (from: string, to: string) => {
    // All of it is there before it has its name.
    linked.push((await fs.readFile(from)).length, path.basename(to));
    throw Object.assign(new Error('no links here'), { code: 'EPERM' });
  });
  try {
    assert.equal(await createFile(root, 'asset/a.png', bytes), true);
    assert.deepEqual(linked, [1000, 'a.png']);
    await put('asset/b.png', 'theirs');
    assert.equal(await createFile(root, 'asset/b.png', bytes), false);
  } finally {
    link.mock.restore();
  }
  assert.equal((await fs.readFile(path.join(root, 'asset/a.png'))).length, 1000);
  assert.equal(await get('asset/b.png'), 'theirs');
  assert.deepEqual((await fs.readdir(path.join(root, 'asset'))).sort(), ['a.png', 'b.png']);
});

test('createFile: never over what is there, and not out of the project', async (t) => {
  const bytes = Uint8Array.of(1, 2);
  assert.equal(await createFile(root, 'asset/a.png', bytes), true);
  assert.deepEqual([...await fs.readFile(path.join(root, 'asset/a.png'))], [1, 2]);
  await put('asset/b.png', 'theirs');
  assert.equal(await createFile(root, 'asset/b.png', bytes), false);
  assert.equal(await get('asset/b.png'), 'theirs');
  assert.deepEqual((await fs.readdir(path.join(root, 'asset'))).sort(), ['a.png', 'b.png']);
  // Of two at once, one gets the name.
  const both = await Promise.all([createFile(root, 'asset/c.png', bytes), createFile(root, 'asset/c.png', bytes)]);
  assert.deepEqual(both.sort(), [false, true]);
  await assert.rejects(createFile(root, '../x.png', bytes), { message: 'outside the project' });
  await assert.rejects(createFile(root, '.git/x.png', bytes));
  await put('file', '');
  await assert.rejects(createFile(root, 'file/x.png', bytes));
  if (!await link(t, 'b.png', 'asset/l.png', 'file')) return;
  assert.equal(await createFile(root, 'asset/l.png', bytes), false);
  assert.equal(await get('asset/b.png'), 'theirs');
});
