import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { View } from '../../src/core/api.ts';
import { canPreview, followWait, nextView, PREVIEW_UP_TO_BYTES, SOURCE_ABOVE_BYTES, viewFor } from '../../src/core/view.ts';

const VIEWS: View[] = ['preview', 'source', 'split'];

test('viewFor: a large note opens in the source view, any other as wanted', () => {
  for (const view of VIEWS) {
    assert.equal(viewFor(0, view), view);
    assert.equal(viewFor(SOURCE_ABOVE_BYTES, view), view);
    assert.equal(viewFor(SOURCE_ABOVE_BYTES + 1, view), 'source');
  }
});

test('canPreview: up to 1 MB', () => {
  assert.equal(PREVIEW_UP_TO_BYTES, 1024 * 1024);
  assert.deepEqual([0, PREVIEW_UP_TO_BYTES, PREVIEW_UP_TO_BYTES + 1].map(canPreview), [true, true, false]);
});

test('nextView goes round', () => {
  assert.deepEqual(VIEWS.map(nextView), ['source', 'split', 'preview']);
});

test('followWait: longer when the last preview took long to make', () => {
  assert.deepEqual([0, 300, 301, 5000].map(followWait), [200, 200, 1000, 1000]);
});
