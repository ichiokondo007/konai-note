// What the bottom bar says when something did not work, until the next thing is done.
import type { Key } from '../core/i18n.ts';
import { buttonBeside, element } from './dom.ts';
import type { Language } from './language.ts';

/** What the person can do about it: a button after the text. */
export interface MessageAction { key: Key; run(): void }

export interface MessageLine {
  readonly element: HTMLElement;
  /** It says nothing now. */
  readonly isEmpty: boolean;
  /** Gives what takes it away again, if it is still there by then. vars is asked again when the language changes. */
  show(key: Key, vars?: () => Record<string, string>, action?: MessageAction): () => void;
  /** show, with the cause in the console. */
  tell(failure: Key, cause: unknown): void;
  /** Takes the message away; only when it is one of these, if any are given. */
  clear(keys?: Key[]): void;
}

/** focusBack: the keyboard was on the button of a message, which goes. */
export function createMessageLine({ say, label }: Language, focusBack: () => void): MessageLine {
  const line = element('span', 'message');
  line.setAttribute('role', 'status');
  let shown: { key: Key; vars?: () => Record<string, string>; action?: MessageAction } | null = null;
  function put(): void {
    const text = shown ? say(shown.key, shown.vars?.()) : '';
    const hadFocus = line.contains(document.activeElement);
    const action = shown?.action;
    if (action) {
      const words = element('span', '');
      words.textContent = text;
      line.replaceChildren(words, buttonBeside(say(action.key), action.run));
    } else line.textContent = text;
    line.classList.toggle('with-action', action !== undefined);
    // The bar is narrow.
    line.title = text;
    if (hadFocus) focusBack();
  }
  label(put);
  const message: MessageLine = {
    element: line,
    get isEmpty() { return shown === null; },
    show: (key, vars, action) => {
      const mine = { key, vars, action };
      shown = mine;
      put();
      return () => { if (shown === mine) message.clear(); };
    },
    tell: (failure, cause) => {
      console.error(cause);
      message.show(failure);
    },
    clear: (keys) => {
      if (keys && !(shown && keys.includes(shown.key))) return;
      shown = null;
      put();
    },
  };
  return message;
}
