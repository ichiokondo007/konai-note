import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greatest, sideWidth } from '../../src/core/sideWidth.ts';

test('sideWidth: from 160 to 600, and the text keeps 380 beside it', () => {
  assert.deepEqual([0, 160, 250.4, 600, 5000].map((w) => sideWidth(w)), [160, 160, 250, 600, 600]);
  assert.deepEqual([250, 300].map((w) => sideWidth(w, 640)), [250, 260]);
  assert.deepEqual([greatest(2000), greatest(800), greatest(640), greatest(100)], [600, 420, 260, 160]);
});
