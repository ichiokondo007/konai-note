import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isMenuAction } from '../../src/core/api.ts';

test('isMenuAction takes the actions of the menu bar only', () => {
  assert.deepEqual(['undo', 'openFolder', 'split', 'save!', '', null, 1, ['undo']].map(isMenuAction), [true, true, true, false, false, false, false, false]);
});
