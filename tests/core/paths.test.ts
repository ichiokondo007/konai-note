import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basename, compareEntries, dirname, fileKind, isExternal, isWithin, join, noteName, pictureType, relativeLink, resolveLink, sameEnding, uniqueName, validName, whyNotName } from '../../src/core/paths.ts';

test('relativeLink', () => {
  assert.equal(relativeLink('docs/api.md', 'asset/hoge.png'), '../asset/hoge.png');
  assert.equal(relativeLink('README.md', 'asset/hoge.png'), 'asset/hoge.png');
  assert.equal(relativeLink('docs/a/b.md', 'docs/c.md'), '../c.md');
  assert.equal(relativeLink('docs/api.md', 'asset/構成 図.png'), '../asset/構成%20図.png');
  // Else they would make a code span or HTML of the text round the link.
  assert.equal(relativeLink('README.md', 'a`b<i>.png'), 'a%60b%3Ci%3E.png');
  assert.equal(resolveLink('README.md', 'a%60b%3Ci%3E.png'), 'a`b<i>.png');
});
test('resolveLink', () => {
  assert.equal(resolveLink('docs/api.md', '../asset/hoge.png'), 'asset/hoge.png');
  assert.equal(resolveLink('docs/api.md', 'requirements.md#概要'), 'docs/requirements.md');
  assert.equal(resolveLink('docs/api.md', '../asset/構成%20図.png'), 'asset/構成 図.png');
  assert.equal(resolveLink('README.md', '../../etc/passwd'), null);
  assert.equal(resolveLink('README.md', 'https://example.com/a.png'), null);
  assert.equal(resolveLink('README.md', '#top'), null);
  assert.equal(resolveLink('docs/api.md', '/asset/a.png'), 'asset/a.png');   // 先頭の / はプロジェクトの先頭
});
test('%2e%2e や %2F で隠しても、プロジェクトの外は null', () => {
  assert.equal(resolveLink('README.md', '%2e%2e/secret'), null);
  assert.equal(resolveLink('docs/api.md', '..%2F..%2Fsecret'), null);
  assert.equal(resolveLink('README.md', '..%5C..%5Csecret'), null);
  assert.equal(resolveLink('docs/api.md', '//example.com/a.png'), null);
  assert.equal(resolveLink('docs/api.md', 'mailto:a@example.com'), null);
});
test('? は落とし、戻せない %xx はそのまま', () => {
  assert.equal(resolveLink('docs/api.md', 'a.png?v=1#x'), 'docs/a.png');
  assert.equal(resolveLink('docs/api.md', '100%.png'), 'docs/100%.png');
});
test('uniqueName', () => {
  assert.equal(uniqueName('a.png', new Set()), 'a.png');
  assert.equal(uniqueName('a.png', new Set(['A.PNG'])), 'a-2.png');
  assert.equal(uniqueName('a.png', new Set(['a.png', 'a-2.png'])), 'a-3.png');
  assert.equal(uniqueName('メモ', new Set(['メモ'])), 'メモ-2');
});
test('fileKind', () => { assert.equal(fileKind('A.MD'), 'markdown'); assert.equal(fileKind('x.PNG'), 'image'); assert.equal(fileKind('x.konai'), 'konai'); assert.equal(fileKind('x.ts'), 'other'); });
test('what the app calls a picture has a type', () => {
  const types = { 'a.png': 'png', 'A.JPG': 'jpeg', 'a.jpeg': 'jpeg', 'a.gif': 'gif', 'a.webp': 'webp', 'a.svg': 'svg+xml', 'a.bmp': 'bmp', 'a.b.avif': 'avif' };
  for (const [name, type] of Object.entries(types)) assert.deepEqual([pictureType(name), fileKind(name)], [`image/${type}`, 'image']);
  for (const name of ['a.md', 'png', 'a.png.txt', 'a.constructor', 'a.']) assert.equal(pictureType(name), null);
});
test('compareEntries', () => {
  const names = [{ name: 'b.md', dir: false }, { name: 'docs', dir: true }, { name: 'a10.md', dir: false }, { name: 'a2.md', dir: false }].sort(compareEntries).map((e) => e.name);
  assert.deepEqual(names, ['docs', 'a2.md', 'a10.md', 'b.md']);
});
test('validName', () => { for (const n of ['', '.', '..', 'a/b', 'a\\b', 'a:b', 'a.', 'a ']) assert.equal(validName(n), false); assert.equal(validName('設計書.md'), true); });
test('dirname・basename・join', () => {
  assert.equal(dirname('docs/a/b.md'), 'docs/a');
  assert.equal(dirname('a.md'), '');
  assert.equal(basename('docs/a.md'), 'a.md');
  assert.equal(basename('a.md'), 'a.md');
  assert.equal(join('docs', 'a.md'), 'docs/a.md');
  assert.equal(join('', 'a.md'), 'a.md');
});
test('isExternal', () => {
  for (const l of ['http://a', 'HTTPS://a', '//a/b']) assert.equal(isExternal(l), true);
  for (const l of ['a.md', '/a.md', 'mailto:a@example.com', '#top']) assert.equal(isExternal(l), false);
});
test('%3A で隠したドライブ名や %00 は null', () => {
  for (const l of ['D%3A/secret', '/D%3A/secret', 'docs/a%3Ab.png', 'a%00.md']) assert.equal(resolveLink('README.md', l), null);
});
test('relativeLink の結果は resolveLink で元のパスに戻る', () => {
  assert.equal(relativeLink('a.md', '%#?() .png'), '%25%23%3F%28%29%20.png');
  for (const from of ['a.md', 'docs/a.md']) {
    for (const to of ['asset/構成 図.png', 'C#.png', 'what?.png', '100%41.png', '50%.png', 'a%20b.png', 'x (1).png', 'a).png', '(資料)/#1/メモ?.md']) {
      assert.equal(resolveLink(from, relativeLink(from, to)), to);
    }
  }
});
test('relativeLink: what looks like an entity of HTML, and a line break, are written %xx; any other & is left', () => {
  const links = { '&copy;x.png': '%26copy;x.png', 'a&#65;.png': 'a%26%2365;.png', 'a&#x1F;.png': 'a%26%23x1F;.png', '&amp;&lt;.png': '%26amp;%26lt;.png', 'a\nb.png': 'a%0Ab.png', 'a\r\nb.png': 'a%0D%0Ab.png',
    '1&2.png': '1&2.png', 'a & b;.png': 'a%20&%20b;.png', '&;.png': '&;.png', 'a&b.png': 'a&b.png' };
  for (const [name, link] of Object.entries(links)) {
    assert.equal(relativeLink('docs/a.md', `asset/${name}`), `../asset/${link}`);
    assert.equal(resolveLink('docs/a.md', `../asset/${link}`), `asset/${name}`);
  }
});
test('プロジェクトの先頭を指すリンクは空文字', () => assert.equal(resolveLink('docs/a.md', '..'), ''));
test('validName は制御文字を許さない', () => {
  for (const n of ['a\0', 'a\nb', 'a\tb', '\x1fa']) assert.equal(validName(n), false);
});
test('validName は Windows の予約名を許さない', () => {
  for (const n of ['CON', 'prn', 'Aux', 'NUL', 'nul.md', 'com1', 'COM9.txt', 'lpt1', 'LPT9.tar.gz']) assert.equal(validName(n), false, n);
  for (const n of ['console.md', 'com0', 'com10', 'lpt', 'a.nul', 'nul-2.md']) assert.equal(validName(n), true, n);
});
test('whyNotName: too long is by the file system: bytes, or on Windows letters', () => {
  assert.deepEqual(['a.md', '', 'a/b', 'NUL.md', 'x'.repeat(255), 'x'.repeat(256), '図'.repeat(86)].map((n) => whyNotName(n, 'Linux x86_64')),
    [null, 'badName', 'badName', 'nameOfWindows', null, 'nameTooLong', 'nameTooLong']);
  assert.deepEqual(['図'.repeat(255), '図'.repeat(256)].map((n) => whyNotName(n, 'Win32')), [null, 'nameTooLong']);
});
test('isWithin: the folder itself and what is in it, not a name that only begins the same', () => {
  assert.deepEqual(['docs', 'docs/a/b.md', 'docs2/a.md', 'a/docs'].map((p) => isWithin(p, 'docs')), [true, true, false, false]);
  assert.equal(isWithin('a.md', ''), true);
});
test('noteName: .md is added unless it is the name of a note', () => {
  const names = { 'メモ': 'メモ.md', 'a.md': 'a.md', 'A.MD': 'A.MD', 'b.Markdown': 'b.Markdown', 'v1.2': 'v1.2.md', '2026.12.27': '2026.12.27.md', '.env': '.env.md', 'b.txt': 'b.txt.md', 'Mr.Smith': 'Mr.Smith.md', 'plan.final': 'plan.final.md', 'README.ja': 'README.ja.md', 'memo.bak': 'memo.bak.md', 'a.md.bak': 'a.md.bak.md', md: 'md.md' };
  assert.deepEqual(Object.fromEntries(Object.keys(names).map((name) => [name, noteName(name)])), names);
  for (const name of Object.keys(names)) assert.equal(fileKind(noteName(name)), 'markdown');
});
test('sameEnding: without case; a name that starts with its only dot is like no other', () => {
  const same = [['a.md', 'b.MD'], ['a', 'b'], ['a.tar.gz', 'b.gz'], ['.a.md', 'b.md'], ['.bashrc', '.BASHRC'], ['a.', 'b.']];
  const other = [['a.md', 'a.sh'], ['a.md', 'a.markdown'], ['a.md', 'a'], ['Makefile', 'Makefile.md'], ['a.md', 'a.md.sh'], ['a.md', 'a.'], ['.md', 'a.md'], ['.md', 'Makefile'], ['x', '.bashrc'], ['x.bashrc', '.bashrc'], ['.bashrc', '.profile']];
  for (const [a, b] of same) assert.ok(sameEnding(a, b) && sameEnding(b, a), `${a} ${b}`);
  for (const [a, b] of other) assert.ok(!sameEnding(a, b) && !sameEnding(b, a), `${a} ${b}`);
});
