import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unwrap, wrap } from '../../src/core/text.ts';

test('BOM・CRLF・front matter を外して、同じ形に戻す', () => {
  const t = '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\n';
  const w = unwrap(t);
  assert.deepEqual(w, { bom: true, eol: '\r\n', frontMatter: '---\ntitle: a\n---\n', body: '# 見出し\n\n本文\n' });
  assert.equal(wrap(w, w.body), t);
});
test('front matter が無ければ空文字', () => assert.equal(unwrap('# a\n').frontMatter, ''));
test('先頭でない --- は front matter ではない', () => assert.equal(unwrap('a\n\n---\n\nb\n').frontMatter, ''));
test('閉じていない --- は front matter ではない', () => assert.equal(unwrap('---\ntitle: a\n').frontMatter, ''));
test('最後に改行が無いファイルも、そのまま戻る', () => { const t = '# a\n\nb'; assert.equal(wrap(unwrap(t), unwrap(t).body), t); });
test('body を差し替えると、改行は元の種類で書かれる', () => assert.equal(wrap(unwrap('a\r\n'), 'b\n\nc\n'), 'b\r\n\r\nc\r\n'));
test('区切り線で始まる文書（--- の次が空行）は front matter ではない', () => {
  const t = '---\n\ntext\n\n---\n\nmore\n';
  assert.deepEqual(unwrap(t), { bom: false, eol: '\n', frontMatter: '', body: t });
  assert.equal(unwrap('---\r\n  \r\na\r\n---\r\n').frontMatter, '');
});
test('空の front matter と、最後に改行の無い front matter も外す', () => {
  assert.deepEqual(unwrap('---\n---\na\n'), { bom: false, eol: '\n', frontMatter: '---\n---\n', body: 'a\n' });
  assert.deepEqual(unwrap('---\na: 1\n---'), { bom: false, eol: '\n', frontMatter: '---\na: 1\n---', body: '' });
});
test('改行が混ざっていれば、eol は多いほう', () => {
  assert.equal(unwrap('a\r\nb\r\nc\n').eol, '\r\n');
  assert.equal(unwrap('a\r\nb\nc\n').eol, '\n');
});
