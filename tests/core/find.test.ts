import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findAll } from '../../src/core/find.ts';

test('findAll gives the start of every match', () => {
  assert.deepEqual(findAll('API api Api', 'api'), [0, 4, 8]);
  assert.deepEqual(findAll('aaaa', 'aa'), [0, 2]);
  assert.deepEqual(findAll('設計書と設計', '設計'), [0, 4]);
  assert.deepEqual(findAll('abc', ''), []);
});

test('findAll: the letters of the query are only letters, and full width is not half width', () => {
  assert.deepEqual(findAll('a.c abc $&', '.'), [1]);
  assert.deepEqual(findAll('a.c abc $&', '$&'), [8]);
  assert.deepEqual(findAll('ＡＰＩ API', 'api'), [4]);
});

test('findAll: places are those of the text, also after a letter that is longer in lower case', () => {
  assert.deepEqual(findAll('İ API', 'api'), [2]);
});
