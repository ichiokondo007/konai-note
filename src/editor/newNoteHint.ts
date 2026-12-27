// What the empty right side says in a folder where no note is seen: how to make one.
import type { Key } from '../core/i18n.ts';
import { noticeView } from './viewers.ts';

export interface NewNoteHint {
  /** Puts it on the page, or takes it away. In the language there is now, also when it is there already. */
  show(isWanted: boolean): void;
}

export function createNewNoteHint(content: HTMLElement, say: (key: Key) => string, newNote: () => void): NewNoteHint {
  let view: HTMLElement | null = null;
  return {
    show: (isWanted) => {
      view?.remove();
      view = isWanted ? noticeView(say('newNoteHint'), { label: say('newNote'), run: newNote }) : null;
      if (view) content.append(view);
    },
  };
}
