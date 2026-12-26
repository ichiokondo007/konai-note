import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outsideChange, saveStep, type Saving } from '../../src/core/saving.ts';

const quiet: Saving = { dirty: false, composing: false, bar: null };
const typed: Saving = { ...quiet, dirty: true };

test('saveStep: writes only what is not on the disk yet', () => {
  for (const cause of ['pause', 'key', 'leave'] as const) {
    assert.equal(saveStep(cause, quiet), 'nothing', cause);
    assert.equal(saveStep(cause, typed), 'write', cause);
  }
});

test('saveStep: waits for the end of a conversion, but not when the note goes away', () => {
  assert.equal(saveStep('pause', { ...typed, composing: true }), 'wait');
  assert.equal(saveStep('key', { ...typed, composing: true }), 'wait');
  assert.equal(saveStep('leave', { ...typed, composing: true }), 'write');
});

test('saveStep: under a bar nothing is saved by itself, and Ctrl+S means mine', () => {
  for (const bar of ['changed', 'missing'] as const) {
    assert.equal(saveStep('pause', { ...typed, bar }), 'nothing', bar);
    assert.equal(saveStep('key', { ...typed, bar }), 'overwrite', bar);
    assert.equal(saveStep('key', { ...quiet, bar }), 'overwrite', bar);
    assert.equal(saveStep('key', { ...typed, bar, composing: true }), 'wait', bar);
    // Leaving would lose what was typed; with nothing typed there is nothing to lose.
    assert.equal(saveStep('leave', { ...typed, bar }), 'refuse', bar);
    assert.equal(saveStep('leave', { ...quiet, bar }), 'nothing', bar);
  }
});

test('outsideChange: nothing for our own write, else reload, or ask when there is unsaved text', () => {
  const text = (t: string) => ({ kind: 'text', text: t }) as const;
  assert.equal(outsideChange(text('a'), 'a', 'a'), 'nothing');
  assert.equal(outsideChange(text('a'), 'a', 'aX'), 'nothing');
  assert.equal(outsideChange(text('b'), 'a', 'a'), 'reload');
  assert.equal(outsideChange(text('b'), 'a', 'aX'), 'ask');
  // Someone else wrote the very text that is here.
  assert.equal(outsideChange(text('aX'), 'a', 'aX'), 'same');
});

test('outsideChange: gone, and what cannot be shown as a note', () => {
  assert.equal(outsideChange({ kind: 'missing' }, 'a', 'a'), 'missing');
  assert.equal(outsideChange({ kind: 'missing' }, 'a', 'aX'), 'missing');
  for (const now of [{ kind: 'binary' }, { kind: 'notUtf8' }, { kind: 'tooLarge', bytes: 9 }] as const) {
    assert.equal(outsideChange(now, 'a', 'a'), 'reload', now.kind);
    assert.equal(outsideChange(now, 'a', 'aX'), 'ask', now.kind);
  }
});
