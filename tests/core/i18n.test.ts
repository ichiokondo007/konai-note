import assert from 'node:assert/strict';
import { test } from 'node:test';
import { langOf, t } from '../../src/core/i18n.ts';

test('t gives the text of the language, with the names filled in', () => {
  assert.equal(t('ja', 'openFolder'), 'フォルダを開く');
  assert.equal(t('en', 'openFolder'), 'Open folder');
  assert.equal(t('en', 'tooLarge', { size: '6.0' }), 'This file is too large to open (6.0 MB)');
  assert.equal(t('en', 'tooLarge', { size: '$&' }), 'This file is too large to open ($& MB)');
});

test('langOf: Japanese for a Japanese locale, else English', () => {
  assert.deepEqual(['ja', 'ja-JP', 'en-US', 'fr', ''].map(langOf), ['ja', 'ja', 'en', 'en', 'en']);
});
