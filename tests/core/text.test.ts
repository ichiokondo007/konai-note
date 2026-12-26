import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewrap, unwrap, wrap } from '../../src/core/text.ts';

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

/** The file's text after an edit of what the editor shows of it. */
function edited(file: string, edit: (shown: string) => string): string {
  const { bom, eol, frontMatter, body } = unwrap(file);
  return rewrap({ bom, eol }, file, edit(frontMatter + body));
}
const MIXED = 'one\r\n\r\ntwo\n\nthree\r\n';

test('rewrap: 改行が混ざったファイルでも、触っていない行の改行は変わらない', () => {
  assert.equal(edited(MIXED, (t) => t), MIXED);
  // 直した行は、多いほうの改行になる。
  assert.equal(edited(MIXED, (t) => `X${t}`), `X${MIXED}`);
  assert.equal(edited(MIXED, (t) => t.replace('two', 'twoX')), 'one\r\n\r\ntwoX\r\n\nthree\r\n');
  assert.equal(edited(MIXED, (t) => `${t}X`), `${MIXED}X`);
});
test('rewrap: 行を足す・消す', () => {
  assert.equal(edited(MIXED, (t) => t.replace('two\n', 'two\nnew\n')), 'one\r\n\r\ntwo\nnew\r\n\nthree\r\n');
  assert.equal(edited(MIXED, (t) => t.replace('one\n', '')), '\r\ntwo\n\nthree\r\n');
  assert.equal(edited(MIXED, (t) => t.replace('two\n\n', '')), 'one\r\n\r\nthree\r\n');
  assert.equal(edited(MIXED, () => ''), '');
});
test('rewrap: 最後の改行と BOM', () => {
  assert.equal(edited('a\nb\r\nc\r\nd', (t) => `${t}\ne`), 'a\nb\r\nc\r\nd\r\ne');
  assert.equal(edited('a\nb\r\nc\r\nd\n', (t) => t.slice(0, -1)), 'a\nb\r\nc\r\nd');
  assert.equal(edited('\uFEFFa\nb\r\nc\r\n', (t) => `${t}d`), '\uFEFFa\nb\r\nc\r\nd');
  assert.equal(edited('\uFEFF---\nt: 1\r\n---\r\na\r\n', (t) => `${t}b`), '\uFEFF---\nt: 1\r\n---\r\na\r\nb');
});
test('rewrap: CR だけの改行は、行の中の文字として残る', () => {
  assert.equal(edited('a\rb\nc\r\nd\r\n', (t) => `${t}X`), 'a\rb\nc\r\nd\r\nX');
  assert.equal(edited('a\r\r\nb\nc\n', (t) => `${t}X`), 'a\r\r\nb\nc\nX');
});
test('rewrap: 残ったのが少ないほうの改行だけでも、そのまま', () => {
  assert.equal(rewrap({ bom: false, eol: '\r\n' }, 'a\nb\n', 'a\nb\nc\n'), 'a\nb\nc\r\n');
  assert.equal(rewrap({ bom: false, eol: '\r\n' }, 'a', 'a\nb\n'), 'a\r\nb\r\n');
});
