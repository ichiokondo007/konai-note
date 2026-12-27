// The one bar over a note: what was found outside, or why the note could not be saved. What is said there and what
// was answered is decided elsewhere (noteSaving.ts, outsideChanges.ts).
import type { Key } from '../core/i18n.ts';
import { sameBar, type FailureReason, type Question } from '../core/saving.ts';
import { barView } from './barView.ts';
import { createFailedBar, type FailedBar } from './failedBar.ts';

export type BarAction = 'reload' | 'keep' | 'save';

export interface NoteBar {
  /** What there is to be said of the note; null: nothing. */
  readonly now: Question | null;
  /** What is on the screen: while a name is typed, that may be something older. */
  readonly seen: Question | null;
  put(next: Question | null): void;
  /**
   * A save the person asked for has failed; before is what there was to be said until then. The same bar as before would
   * leave them wondering, and under the name input another one is not seen: it says so in other words.
   */
  failedAgain(before: Question | null): void;
  /** Puts the keyboard on the bar of a failed save, if that is there. */
  focusFailed(): void;
  /** The language is another one. */
  relabel(): void;
  /** The note goes: nothing more is put on the page. */
  close(): void;
}

/** What the person can do in the bar. */
export interface NoteBarHost {
  say(key: Key, vars?: Record<string, string>): string;
  answer(action: BarAction): void;
  /** The person tries again: see save of Note. */
  onRetry(): void;
  /** The person wants the text in the clipboard. */
  onCopy(): void;
  /** The person wants to give up what cannot be saved: see giveUp of Note. */
  onDiscard(): void;
  /** The note's own path. */
  path(): string;
  /** Gives why that was not done, or null. */
  saveAs(path: string): Promise<'taken' | FailureReason | null>;
  /** Puts the keyboard in the note. */
  focusNote(): void;
}

/** Over what is in host. */
export function createNoteBar(host: HTMLElement, on: NoteBarHost): NoteBar {
  let now: Question | null = null;
  let seen: Question | null = null;
  let element: HTMLElement | null = null;
  /** The bar, when it is that of a failed save. */
  let failed: FailedBar | null = null;
  let closed = false;

  function show(): void {
    if (closed) return;
    // Not while a name is typed in it: this is called again after that.
    if (failed?.asking) return failed.meanwhile(now);
    const hadFocus = element?.contains(document.activeElement) ?? false;
    element?.remove();
    seen = now;
    failed = now?.kind === 'failed' ? createFailedBar(now.why, {
      say: on.say,
      path: on.path,
      retry: on.onRetry,
      copy: on.onCopy,
      saveAs: on.saveAs,
      discard: on.onDiscard,
      asked: () => { if (seen !== now) show(); },
    }) : null;
    const choice = (key: Key, action: BarAction) => ({ label: on.say(key), run: () => on.answer(action) });
    element = now === null ? null
      : failed ? failed.element
      : now.kind === 'changed' ? barView(on.say('changedOutside'), [choice('reload', 'reload'), choice('keepMine', 'keep')])
      : barView(on.say('missingOutside'), [choice('saveAnyway', 'save')]);
    if (element) host.prepend(element);
    // Where the button was that has done its work. Not onto one of another question: a key held down would answer it.
    if (!hadFocus) return;
    if (failed) failed.focus();
    else on.focusNote();
  }

  return {
    get now() { return now; },
    get seen() { return seen; },
    put: (next) => {
      if (sameBar(now, next)) return;
      now = next;
      show();
    },
    failedAgain: (before) => { if (now?.kind === 'failed' && (now === before || failed?.asking)) failed?.again(now.why); },
    focusFailed: () => failed?.focus(),
    relabel: show,
    close: () => {
      closed = true;
      failed?.close();
    },
  };
}
