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
test('--- のすぐ次が key: の行でなければ、本文である（プレビューに出る）', () => {
  for (const t of [
    '---\n# Title\nsome text\n\n---\nmore\n', '---\nsome text\n---\n', '---\n- a: 1\n---\n', '---\nhttps://example.com\n---\n', '---\n12:30 meeting\n---\n',
    '---\ntwo words: x\n---\n', '---\n: x\n---\n', '---\n  a: 1\n---\n', '---\n# only a comment\n---\n', '---\n# Title\n\ntext\n\n---\nkey: 1\n---\n',
    // 空のもの、--- のあとが空行のもの（区切り線の書き方）、閉じていないもの。
    '---\n---\n', '---\n---\na: 1\n---\n', '---\n\nNote: x\n\n---\n\nmore\n', '---\n\n# c\na: 1\n---\n', '---\na: 1\n----\n', '--- x\na: 1\n---\n',
  ]) for (const file of [t, t.replaceAll('\n', '\r\n'), `\uFEFF${t}`]) {
    const w = unwrap(file);
    assert.deepEqual([w.frontMatter, w.body], ['', t], JSON.stringify(file));
    assert.equal(wrap(w, w.body), file);
  }
});
test('key: の行で始まるものは front matter。前にコメントがあってもよい', () => {
  for (const head of [
    '---\ntitle: a\n---\n', '---\ntags:\n  - a\n\nb: 1\n---\n', '---\ntags:\n---\n', '---  \na : 1\n--- \n', '---\n"a b": 1\n---\n', "---\n'a': 1\n---\n",
    '---\n題名: あ\n---\n', '---\ndc.title: a\n---\n', '---\nog-title_2:\ta\n---\n', '---\n# c\n  # d\na: 1\n---\n', '---\n# c\n\n# d\n \na: 1\n---\n',
  ]) for (const [bom, eol] of [['', '\n'], ['\uFEFF', '\r\n']]) {
    const file = bom + (head + 'text\n\n---\n').replaceAll('\n', eol!);
    const w = unwrap(file);
    assert.deepEqual([w.frontMatter, w.body], [head, 'text\n\n---\n'], JSON.stringify(file));
    assert.equal(wrap(w, w.body), file);
  }
});
test('最後に改行の無い front matter も外す', () => {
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
