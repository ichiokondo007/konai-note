import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crepeLabels, langOf, t, tables, type Key } from '../../src/core/i18n.ts';

test('t gives the text of the language, with the names filled in', () => {
  assert.equal(t('ja', 'openFolder'), 'フォルダを開く');
  assert.equal(t('en', 'openFolder'), 'Open folder');
  assert.equal(t('en', 'tooLarge', { size: '6.0' }), 'This file is too large to open (6.0 MB)');
  assert.equal(t('en', 'tooLarge', { size: '$&' }), 'This file is too large to open ($& MB)');
});

test('langOf: Japanese for a Japanese locale, else English', () => {
  assert.deepEqual(['ja', 'ja-JP', 'en-US', 'fr', ''].map(langOf), ['ja', 'ja', 'en', 'en', 'en']);
});

test('the questions of the main process have the names in quotes', () => {
  assert.equal(t('ja', 'trashConfirm', { name: 'a.md' }), '「a.md」をごみ箱に移しますか？');
  assert.equal(t('en', 'trashConfirm', { name: 'a.md' }), 'Move “a.md” to the trash?');
  const names = { from: 'a.md', to: 'b.txt' };
  assert.match(t('ja', 'renameConfirm', names), /^「a\.md」の名前を「b\.txt」に変えますか？/);
  assert.match(t('en', 'renameConfirm', names), /^Rename “a\.md” to “b\.txt”\?/);
});

test('no text is empty, and both languages have the same names to fill in', () => {
  const names = (text: string): string[] => (text.match(/\{\w+\}|\$/g) ?? []).sort();
  assert.deepEqual(Object.keys(tables.en).sort(), Object.keys(tables.ja).sort());
  for (const key of Object.keys(tables.ja) as Key[]) {
    const [ja, en] = [tables.ja[key], tables.en[key]];
    assert.ok(ja.trim() !== '' && en.trim() !== '', key);
    assert.deepEqual(names(en), names(ja), key);
  }
});

test('the English has no Japanese in it, but for the name of the language', () => {
  const japanese = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;
  for (const [key, text] of Object.entries(tables.en)) if (key !== 'japanese') assert.doesNotMatch(text, japanese, key);
  for (const [key, text] of Object.entries(crepeLabels('en'))) assert.doesNotMatch(text, japanese, key);
});

test('crepeLabels: the texts in the editor, all of them in each language', () => {
  assert.equal(crepeLabels('ja')['block.heading1'], '見出し 1');
  assert.equal(crepeLabels('en')['block.heading1'], 'Heading 1');
  assert.deepEqual(Object.keys(crepeLabels('en')).sort(), Object.keys(crepeLabels('ja')).sort());
  for (const lang of ['ja', 'en'] as const) for (const [key, text] of Object.entries(crepeLabels(lang))) assert.ok(text.trim() !== '', key);
});
