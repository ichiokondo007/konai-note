import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orWhyNot, writeFailure } from '../../src/main/writeFailure.ts';

const failure = (code: string, syscall: string): Error => Object.assign(new Error(code), { code, syscall });

test('writeFailure: what the page has words for', () => {
  for (const platform of ['linux', 'win32'] as const) {
    assert.equal(writeFailure(failure('ENOSPC', 'write'), platform), 'diskFull');
    assert.equal(writeFailure(failure('EDQUOT', 'write'), platform), 'diskFull');
    assert.equal(writeFailure(failure('EACCES', 'access'), platform), 'readOnly');
    assert.equal(writeFailure(failure('EPERM', 'access'), platform), 'readOnly');
    assert.equal(writeFailure(failure('EACCES', 'open'), platform), 'noPermission');
    assert.equal(writeFailure(failure('EROFS', 'open'), platform), 'noPermission');
    assert.equal(writeFailure(failure('EIO', 'write'), platform), null);
    assert.equal(writeFailure(new Error('outside the project'), platform), null);
    assert.equal(writeFailure('EACCES', platform), null);
  }
});

test('writeFailure: on Windows, a rename is refused while another program holds the file', () => {
  assert.equal(writeFailure(failure('EPERM', 'rename'), 'win32'), null);
  assert.equal(writeFailure(failure('EPERM', 'rename'), 'linux'), 'noPermission');
});

test('orWhyNot: the result, the reason, or the failure itself', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(await orWhyNot(Promise.resolve(false)), false);
  assert.equal(await orWhyNot(Promise.reject(failure('ENOSPC', 'write'))), 'diskFull');
  await assert.rejects(orWhyNot(Promise.reject(new Error('x'))), { message: 'x' });
});
