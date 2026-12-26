import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { View } from '../../src/core/api.ts';
import { canShow, followWait, nextView, PREVIEW_UP_TO_BYTES, SOURCE_ABOVE_BYTES, viewFor } from '../../src/core/view.ts';

const VIEWS: View[] = ['preview', 'source', 'split'];

test('viewFor: a large note opens in the source view, any other as wanted', () => {
  for (const view of VIEWS) {
    assert.equal(viewFor(0, view), view);
    assert.equal(viewFor(SOURCE_ABOVE_BYTES, view), view);
    assert.equal(viewFor(SOURCE_ABOVE_BYTES + 1, view), 'source');
  }
});

test('canShow: side by side as long as the note is not large, the preview up to 1 MB, the source always', () => {
  assert.equal(PREVIEW_UP_TO_BYTES, 1024 * 1024);
  const views = (bytes: number) => VIEWS.filter((view) => canShow(bytes, view));
  assert.deepEqual([0, SOURCE_ABOVE_BYTES].map(views), [VIEWS, VIEWS]);
  assert.deepEqual([SOURCE_ABOVE_BYTES + 1, PREVIEW_UP_TO_BYTES].map(views), [['preview', 'source'], ['preview', 'source']]);
  assert.deepEqual(views(PREVIEW_UP_TO_BYTES + 1), ['source']);
});

test('nextView goes round the views that can be shown', () => {
  assert.deepEqual(VIEWS.map((view) => nextView(view, 0)), ['source', 'split', 'preview']);
  assert.deepEqual(VIEWS.map((view) => nextView(view, SOURCE_ABOVE_BYTES + 1)), ['source', 'preview', 'preview']);
  assert.deepEqual(VIEWS.map((view) => nextView(view, PREVIEW_UP_TO_BYTES + 1)), ['source', 'source', 'source']);
});

test('followWait: longer when the last preview took long to make', () => {
  assert.deepEqual([0, 300, 301, 5000].map(followWait), [200, 200, 1000, 1000]);
});
