import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowTitle } from '../../src/core/windowTitle.ts';

test('windowTitle: the note and the folder, the folder, the app', () => {
  assert.equal(windowTitle('konai-note', '計画', 'docs/api.md'), 'api.md - 計画');
  assert.equal(windowTitle('konai-note', '計画', null), '計画');
  assert.equal(windowTitle('konai-note', null, null), 'konai-note');
});
test('windowTitle: nothing unseen in it', () => {
  assert.equal(windowTitle('konai-note', 'a\u202Eb', 'x/one\ntwo.md'), 'one<U+000A>two.md - a<U+202E>b');
});
