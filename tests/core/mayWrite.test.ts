import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAssetPicture, isNoteFile } from '../../src/core/mayWrite.ts';

test('isNoteFile: what opens as a note, whatever folder it is in', () => {
  const yes = ['a.md', 'A.MD', 'docs/x.markdown', '.github/a.md', 'asset/a.md', 'Mr. Smith.md', '.md', 'a:b.md'];
  const no = ['', 'a', 'a.sh', 'a.md.sh', 'a.md.', 'a.md ', 'a.md/', 'a.md/run.sh', 'md', 'a.mdx', '.bashrc', 'package.json', 'a.txt', 'a.png', 'a.md\n'];
  for (const path of yes) assert.equal(isNoteFile(path, path), true, path);
  for (const path of no) assert.equal(isNoteFile(path, path), false, JSON.stringify(path));
});
test('isNoteFile: a link counts by the file it leads to', () => {
  for (const real of ['b.md', 'B.MARKDOWN', 'b.txt', 'b.mkd', 'b.text', 'b.mdx', 'b.rst', 'b.adoc', 'README', 'license', 'ChangeLog', 'docs/README']) assert.equal(isNoteFile('a.md', real), true, real);
  for (const real of ['b.sh', 'b.bat', 'Makefile', '.bashrc', 'b.js', 'b.html', 'txt', 'b.txt.exe', 'README.sh', 'README.', 'README\n', 'MYLICENSE', 'LICENSES', 'README/run', 'rst', 'b.mdxx']) assert.equal(isNoteFile('a.md', real), false, real);
  assert.equal(isNoteFile('a.sh', 'b.md'), false);
});
test('isAssetPicture: a picture right in asset/ at the top', () => {
  const yes = ['asset/a.png', 'asset/図 1.JPG', 'asset/a.svg', 'asset/image-20261227-101500.png'];
  const no = ['a.png', 'asset', 'asset/', 'asset/.png.sh', 'asset/a.sh', 'asset/a.png.exe', 'asset/x/a.png', 'docs/asset/a.png', 'asset/../a.png', 'asset//a.png', './asset/a.png',
    'asset/..\\a.png', 'asset\\a.png', 'asset/con.png', 'asset/a:b.png', 'asset/a.sh:x.png', 'assets/a.png', '/asset/a.png'];
  for (const path of yes) assert.equal(isAssetPicture(path, path), true, path);
  for (const path of no) assert.equal(isAssetPicture(path, path), false, path);
  assert.equal(isAssetPicture('asset/a.png', 'run.sh'), false);
});
