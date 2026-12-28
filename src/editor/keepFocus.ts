// The keyboard stays in the note when its panes are made anew.
import type { Note } from './note.ts';

/**
 * work may make the panes of the note in host anew, and ends a conversion in them: the keyboard is in the note again
 * after it, if it was there. opened gives the note that is open.
 */
export async function keepingFocus<T>(host: HTMLElement, opened: () => Note | null, work: () => Promise<T>): Promise<T> {
  const note = opened();
  const wasInNote = host.contains(document.activeElement);
  const done = await work();
  // The person may have gone on to somewhere else meanwhile; the search is such a place too, and what
  // is asked over the note.
  const at = document.activeElement;
  const isFree = at === document.body || (host.contains(at) && !(at instanceof HTMLInputElement || at!.closest('[role="dialog"]')));
  if (note && opened() === note && wasInNote && isFree) note.focus();
  return done;
}
