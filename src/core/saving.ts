// When a note is saved, and what a change made outside the app means for it. Only the decisions: the timers, the
// file and the screen are in editor/note.ts.
import type { FileContent } from './api.ts';

/** What the bar over a note asks about: the file was changed outside, or is not there any more. */
export type Bar = 'changed' | 'missing';

/** A bar on the screen. Another one is another question, also with the same words: compare the objects. */
export interface Question { readonly kind: Bar }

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
 * refuse: it cannot be written without an answer, and leaving would lose it.
 */
export function saveStep(cause: 'pause' | 'key' | 'leave', { dirty, composing, bar, seen }: Saving): 'nothing' | 'wait' | 'write' | 'overwrite' | 'refuse' {
  if (cause === 'leave') return !dirty ? 'nothing' : bar ? 'refuse' : 'write';
  if (composing) return 'wait';
  if (bar) return cause === 'key' && bar === seen ? 'overwrite' : 'nothing';
  return dirty ? 'write' : 'nothing';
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
export function writeStep(change: OutsideChange, answered: Bar | null): 'write' | Bar {
  if (answered === 'changed') return 'write';
  if (change === 'missing') return answered === 'missing' ? 'write' : 'missing';
  return change === 'ask' || change === 'reload' ? 'changed' : 'write';
}
