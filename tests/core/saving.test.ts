import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outsideChange, sameBar, saveStep, saveWait, standing, staysFailed, writeStep, type Question, type Saving } from '../../src/core/saving.ts';

const quiet: Saving = { dirty: false, composing: false, bar: null, seen: null };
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
  for (const kind of ['changed', 'missing'] as const) {
    const bar: Question = { kind };
    assert.equal(saveStep('pause', { ...typed, bar }), 'nothing', kind);
    assert.equal(saveStep('key', { ...typed, bar, seen: bar }), 'overwrite', kind);
    assert.equal(saveStep('key', { ...quiet, bar, seen: bar }), 'overwrite', kind);
    assert.equal(saveStep('key', { ...typed, bar, seen: bar, composing: true }), 'wait', kind);
    // Leaving would lose what was typed; with nothing typed there is nothing to lose.
    assert.equal(saveStep('leave', { ...typed, bar }), 'refuse', kind);
    assert.equal(saveStep('leave', { ...quiet, bar }), 'nothing', kind);
  }
});

test('saveStep: Ctrl+S answers only the bar that was on the screen when it was pressed', () => {
  const bar: Question = { kind: 'changed' };
  assert.equal(saveStep('key', { ...typed, bar, seen: null }), 'nothing');
  // The same words, but another question.
  assert.equal(saveStep('key', { ...typed, bar, seen: { kind: 'changed' } }), 'nothing');
  // Answered or taken back meanwhile: an ordinary save.
  assert.equal(saveStep('key', { ...typed, bar: null, seen: bar }), 'write');
  assert.equal(saveStep('key', { ...quiet, bar: null, seen: bar }), 'nothing');
});

test('saveStep: a save that failed is tried again by every cause, and leaving never goes past it', () => {
  const failed: Question = { kind: 'failed', why: 'diskFull', gone: false };
  const gone: Question = { ...failed, gone: true };
  for (const cause of ['pause', 'key', 'leave'] as const) {
    assert.equal(saveStep(cause, { ...typed, bar: failed }), 'write', cause);
    // Changed back to what is in the file.
    assert.equal(saveStep(cause, { ...quiet, bar: failed }), 'nothing', cause);
    // The text is in no file, whatever was typed.
    assert.equal(saveStep(cause, { ...quiet, bar: gone }), 'write', cause);
  }
  assert.equal(saveStep('pause', { ...typed, bar: failed, composing: true }), 'wait');
  assert.deepEqual([null, { kind: 'missing' } as const, failed, gone].map(standing), [null, null, null, 'missing']);
});

test('staysFailed: only as long as the file is as it was when the save failed', () => {
  const at = (bar: Question | null) => (['nothing', 'same', 'reload', 'ask', 'missing'] as const).filter((change) => staysFailed(bar, change));
  assert.deepEqual(at({ kind: 'failed', why: 'other', gone: false }), ['nothing']);
  assert.deepEqual(at({ kind: 'failed', why: 'other', gone: true }), ['missing']);
  assert.deepEqual(at({ kind: 'missing' }), []);
  assert.deepEqual(at(null), []);
});

test('sameBar: the same words, so that the bar on the screen can stay', () => {
  const failed: Question = { kind: 'failed', why: 'other', gone: false };
  assert.ok(sameBar(null, null) && sameBar({ kind: 'changed' }, { kind: 'changed' }) && sameBar(failed, { ...failed }));
  for (const other of [null, { kind: 'missing' }, { ...failed, why: 'diskFull' }, { ...failed, gone: true }] as (Question | null)[]) assert.ok(!sameBar(failed, other));
});

test('writeStep: over others only what the person was asked about', () => {
  const steps = (answered: 'changed' | 'missing' | null) => (['nothing', 'same', 'reload', 'ask', 'missing'] as const).map((change) => writeStep(change, answered));
  assert.deepEqual(steps(null), ['write', 'write', 'changed', 'changed', 'missing']);
  assert.deepEqual(steps('changed'), ['write', 'write', 'write', 'write', 'write']);
  // It was gone, and is there again with something else in it.
  assert.deepEqual(steps('missing'), ['write', 'write', 'changed', 'changed', 'write']);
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

test('saveWait: longer when making the text to write stops the page for long', () => {
  assert.deepEqual([0, 100, 101, 2300].map(saveWait), [800, 800, 2500, 2500]);
});
