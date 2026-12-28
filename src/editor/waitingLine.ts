// The line in the bottom bar that says what is waited for, with the button that ends the wait. What is over within a
// moment is not worth a word: it would only flash by.
import type { Key } from '../core/i18n.ts';
import { buttonBeside, element } from './dom.ts';
import type { Language } from './language.ts';

/** How long something may take before it is said. */
const MOMENT_MS = 1000;

export interface WaitingLine {
  readonly element: HTMLElement;
  /** Something is waited for from now on, in the place of what was before. onStop: the person does not want to wait. */
  show(key: Key, onStop: () => void): void;
  /** The wait is over. */
  hide(): void;
}

/** focusBack: the keyboard was on the button, which goes. */
export function createWaitingLine({ say, label }: Language, focusBack: () => void): WaitingLine {
  let waiting: { key: Key; onStop(): void } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = element('span', '');
  // A press leaves the keyboard in the note: one types on meanwhile.
  const stop = buttonBeside('', () => waiting?.onStop());
  const line = element('div', 'waiting', text, stop);
  line.setAttribute('role', 'status');
  line.hidden = true;
  function put(): void {
    text.textContent = waiting ? say(waiting.key) : '';
    // The bar is narrow.
    text.title = text.textContent;
    stop.textContent = say('stopWaiting');
  }
  label(put);

  function hide(): void {
    clearTimeout(timer);
    waiting = null;
    const hadFocus = line.contains(document.activeElement);
    line.hidden = true;
    put();
    if (hadFocus) focusBack();
  }

  return {
    element: line,
    show: (key, onStop) => {
      hide();
      waiting = { key, onStop };
      put();
      timer = setTimeout(() => { line.hidden = false; }, MOMENT_MS);
    },
    hide,
  };
}
