// When a note is saved, and what a change made outside the app means for it. Only the decisions: the timers, the
// file and the screen are in editor/note.ts.
import type { FileContent } from './api.ts';

/** What the bar over a note asks about: the file was changed outside, or is not there any more. */
export type Bar = 'changed' | 'missing';

/** What the bottom bar says of a note. */
export type SaveState = 'saved' | 'saving' | 'unsaved' | 'failed';

export interface Saving {
  /** There is something that is not on the disk. */
  dirty: boolean;
  /** A conversion of Japanese input is going on. */
  composing: boolean;
  /** The person has not answered it yet. */
  bar: Bar | null;
}

/**
 * What to do when typing has paused, when the person asks for a save (Ctrl+S), and when the note is about to go
 * away. wait: until the conversion is over. overwrite: whatever is on the disk by now. refuse: it cannot be written
 * without an answer, and leaving would lose it.
 */
export function saveStep(cause: 'pause' | 'key' | 'leave', { dirty, composing, bar }: Saving): 'nothing' | 'wait' | 'write' | 'overwrite' | 'refuse' {
  if (cause === 'leave') return !dirty ? 'nothing' : bar ? 'refuse' : 'write';
  if (composing) return 'wait';
  if (bar) return cause === 'key' ? 'overwrite' : 'nothing';
  return dirty ? 'write' : 'nothing';
}

/**
 * What the file, as it is now, means for the note. disk is the text last read or written, mine the note's own.
 * same: the disk has the very text of the note, so there is nothing left to save.
 */
export function outsideChange(now: FileContent, disk: string, mine: string): 'nothing' | 'same' | 'reload' | 'ask' | 'missing' {
  if (now.kind === 'missing') return 'missing';
  if (now.kind === 'text' && now.text === disk) return 'nothing';
  if (now.kind === 'text' && now.text === mine) return 'same';
  return mine === disk ? 'reload' : 'ask';
}
