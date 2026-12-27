// The choice of the view for the note that is open: by the buttons over it, a key or the menu bar. The next note opens in
// it, too.
import type { View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import { nextView } from '../core/view.ts';
import type { Frame } from './frame.ts';
import { keepingFocus } from './keepFocus.ts';
import type { Note, ViewState } from './note.ts';
import { whyNot } from './viewButtons.ts';

export interface ViewChoice {
  /** What the note says of its view; null: no note is open. */
  show(now: ViewState | null): void;
  choose(view: View): Promise<void>;
  /** The view after the one there is, of those the note can be shown in. */
  next(): void;
  /** Its top in the source: the front matter. */
  showFrontMatter(): Promise<void>;
}

/** What the bottom bar says when a view did not work. */
export const VIEW_MESSAGES: Key[] = ['viewFailed', 'sourceOnly', 'noSplit'];

/** opened gives the note that is open. */
export function createViewChoice({ content, message, settings, showViews }: Frame, opened: () => Note | null): ViewChoice {
  /** The one that was asked for and is not there yet. */
  let coming: View | null = null;
  let state: ViewState | null = null;

  function show(now: ViewState | null): void {
    state = now;
    showViews(now);
  }

  async function choose(view: View): Promise<void> {
    const note = opened();
    if (!note) return;
    coming = view;
    message.clear(VIEW_MESSAGES);
    try {
      if (!await keepingFocus(content, opened, () => note.setView(view))) {
        if (opened() === note) message.show(whyNot(state!.bytes));
        return;
      }
      // The next note opens in it, unless that is large.
      if (view !== settings.now.view) settings.change({ view });
    } catch (cause) {
      // Not over the next note.
      if (opened() === note) message.tell('viewFailed', cause);
      else console.error(cause);
    } finally {
      if (coming === view) coming = null;
    }
  }

  async function showFrontMatter(): Promise<void> {
    const note = opened();
    await choose('source');
    // The cursor of the next note stays where it is.
    if (!note || opened() !== note || !('goTo' in note.pane)) return;
    note.pane.goTo(0);
    note.focus();
  }

  function next(): void {
    const note = opened();
    if (!note || !state) return;
    const from = coming ?? note.view;
    const to = nextView(from, state.bytes);
    if (to === from) message.show(whyNot(state.bytes));
    else void choose(to);
  }

  return { show, choose, next, showFrontMatter };
}
