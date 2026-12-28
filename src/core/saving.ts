// When a note is saved, and what a change made outside the app means for it. Only the decisions: they are
// carried out in editor/noteSaving.ts and editor/outsideChanges.ts.
import type { FileContent } from './api.ts';
import type { Key } from './i18n.ts';

/** What the page can say of a write that failed. */
export type WriteFailure = 'readOnly' | 'noPermission' | 'diskFull';
export type FailureReason = WriteFailure | 'other';
/** What is said of each. */
export const WHY: Record<FailureReason, Key> = {
  readOnly: 'whyReadOnly', noPermission: 'whyNoPermission', diskFull: 'whyDiskFull', other: 'whyOther',
};

/** What was found outside, and must be answered before anything is written: the file was changed, or is not there. */
export type Outside = 'changed' | 'missing';

/**
 * A bar on the screen; there is one at a time. Another one is another question, also with the same words: compare the
 * objects. failed: the note cannot be saved; gone: its file is not there, and the person has said to save it anyway.
 */
export type Question = { readonly kind: Outside } | { readonly kind: 'failed'; readonly why: FailureReason; readonly gone: boolean };

/** What the bar over a note is about. */
export type Bar = Question['kind'];

/** What the bottom bar says of a note. */
export type SaveState = 'saved' | 'saving' | 'unsaved' | 'failed';

export interface Saving {
  /** There is something that is not on the disk. */
  dirty: boolean;
  /** A conversion of Japanese input is going on. */
  composing: boolean;
  /** The person has not answered it yet. */
  bar: Question | null;
  /** The bar that was on the screen when the person asked for a save; other work may come between that and its turn. */
  seen: Question | null;
}

/**
 * What to do when typing has paused, when the person asks for a save (Ctrl+S), and when the note is about to go
 * away. wait: until the conversion is over. overwrite: Ctrl+S answers the bar the person saw, and means "mine".
 * refuse: it cannot be written without an answer, and leaving would lose it. A save that failed is no question to
 * wait for: each cause tries again.
 */
export function saveStep(cause: 'pause' | 'key' | 'leave', { dirty, composing, bar, seen }: Saving): 'nothing' | 'wait' | 'write' | 'overwrite' | 'refuse' {
  // Also with nothing typed: the text is in no file.
  const unsaved = dirty || standing(bar) !== null;
  if (cause !== 'leave' && composing) return 'wait';
  if (!bar || bar.kind === 'failed') return unsaved ? 'write' : 'nothing';
  if (cause === 'leave') return dirty ? 'refuse' : 'nothing';
  return cause === 'key' && bar === seen ? 'overwrite' : 'nothing';
}

/** The answer that still holds when a save is tried again: the file is gone, and the person has said to save anyway. */
export function standing(bar: Question | null): 'missing' | null {
  return bar?.kind === 'failed' && bar.gone ? 'missing' : null;
}

/** Whether the bar of a failed save still says what there is to say, now that the file is seen to be so. */
export function staysFailed(bar: Question | null, change: OutsideChange): boolean {
  return bar?.kind === 'failed' && change === (bar.gone ? 'missing' : 'nothing');
}

/** Whether they say the same: the one on the screen can stay. */
export function sameBar(a: Question | null, b: Question | null): boolean {
  if (a?.kind === 'failed' && b?.kind === 'failed') return a.why === b.why && a.gone === b.gone;
  return a?.kind === b?.kind;
}

/**
 * From the last change to the save (ms). blockedMs is how long the page took no key the last time the text to write
 * was made: when that is felt, it must not come at every short pause.
 */
export function saveWait(blockedMs: number): number {
  return blockedMs > 100 ? 2500 : 800;
}

export type OutsideChange = 'nothing' | 'same' | 'reload' | 'ask' | 'missing';

/**
 * What the file, as it is now, means for the note. disk is the text last read or written, mine the note's own.
 * same: the disk has the very text of the note, so there is nothing left to save.
 */
export function outsideChange(now: FileContent, disk: string, mine: string): OutsideChange {
  if (now.kind === 'missing') return 'missing';
  if (now.kind === 'text' && now.text === disk) return 'nothing';
  if (now.kind === 'text' && now.text === mine) return 'same';
  return mine === disk ? 'reload' : 'ask';
}

/**
 * Just before a write: whether to go on, or which bar to bring instead. change is what the file is by now; answered
 * the bar the person has answered with "mine", if any. That it is gone says nothing of what may have come back.
 */
export function writeStep(change: OutsideChange, answered: Outside | null): 'write' | Outside {
  if (answered === 'changed') return 'write';
  if (change === 'missing') return answered === 'missing' ? 'write' : 'missing';
  return change === 'ask' || change === 'reload' ? 'changed' : 'write';
}
