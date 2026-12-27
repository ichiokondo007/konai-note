// The buttons for the views of a note, over it, and what is said beside them.
import type { View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import { canShow } from '../core/view.ts';
import type { Language } from './language.ts';
import type { ViewState } from './note.ts';

export interface ViewButtons {
  readonly element: HTMLElement;
  /** Why the note is not in the view the person had last, or that one is being made. */
  readonly notice: HTMLElement;
  /** null: no note is open. */
  show(state: ViewState | null): void;
}

/** In their order. */
const VIEWS: [View, Key][] = [['preview', 'viewPreview'], ['source', 'viewSource'], ['split', 'viewSplit']];

/** Why a note of this size cannot be shown in a view. */
export const whyNot = (bytes: number): Key => (canShow(bytes, 'preview') ? 'noSplit' : 'sourceOnly');

export function createViewButtons({ say, label }: Language, choose: (view: View) => void): ViewButtons {
  let state: ViewState | null = null;
  const notice = document.createElement('span');
  notice.className = 'view-notice';
  const buttons = VIEWS.map(([view]) => {
    const button = document.createElement('button');
    button.addEventListener('click', () => choose(view));
    // A press leaves the keyboard in the note.
    button.addEventListener('mousedown', (e) => e.preventDefault());
    return button;
  });
  const element = document.createElement('div');
  element.className = 'views';
  element.setAttribute('role', 'group');
  element.append(...buttons);

  function put(): void {
    element.hidden = !state;
    notice.textContent = state?.making ? say('makingPreview') : state?.forced ? say('openedAsSource') : '';
    notice.title = notice.textContent;
    if (!state) return;
    for (const [i, [view]] of VIEWS.entries()) {
      const button = buttons[i]!;
      const barred = view !== state.view && !canShow(state.bytes, view);
      button.setAttribute('aria-pressed', String(view === state.view));
      button.disabled = barred;
      button.title = barred ? say(whyNot(state.bytes)) : '';
    }
  }

  label(() => {
    element.setAttribute('aria-label', say('views'));
    for (const [i, [, key]] of VIEWS.entries()) buttons[i]!.textContent = say(key);
    put();
  });
  return {
    element, notice,
    show: (next) => {
      state = next;
      put();
    },
  };
}
