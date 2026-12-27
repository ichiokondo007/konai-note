import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSandboxed } from '../../src/main/protection.ts';

test('isSandboxed: not when the command line has the switch that turns it off', () => {
  assert.equal(isSandboxed((name) => name === 'no-sandbox'), false);
  assert.equal(isSandboxed((name) => name === 'headless'), true);
});
