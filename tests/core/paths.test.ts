import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basename, compareEntries, dirname, fileKind, isExternal, join, relativeLink, resolveLink, uniqueName, validName } from '../../src/core/paths.ts';

test('relativeLink', () => {
  assert.equal(relativeLink('docs/api.md', 'asset/hoge.png'), '../asset/hoge.png');
  assert.equal(relativeLink('README.md', 'asset/hoge.png'), 'asset/hoge.png');
  assert.equal(relativeLink('docs/a/b.md', 'docs/c.md'), '../c.md');
  assert.equal(relativeLink('docs/api.md', 'asset/構成 図.png'), '../asset/構成%20図.png');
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
