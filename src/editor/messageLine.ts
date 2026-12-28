// What the bottom bar says when something did not work, until the next thing is done.
import type { Key } from '../core/i18n.ts';
import { buttonBeside, element } from './dom.ts';
import type { Language } from './language.ts';

/** What the person can do about it: a button after the text. */
export interface MessageAction {
  key: Key;
  run(): void;
  /** Whether it would do anything now; else the text stands without it. Asked again by renew. */
  isOfUse?(): boolean;
}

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
  /** It says one of these now. */
  says(keys: Key[]): boolean;
  /** Something is another that a button may depend on. */
  renew(): void;
}

/** focusBack: the keyboard was on the button of a message, which goes. */
export function createMessageLine({ say, label }: Language, focusBack: () => void): MessageLine {
  const line = element('span', 'message');
  line.setAttribute('role', 'status');
  let shown: { key: Key; vars?: () => Record<string, string>; action?: MessageAction } | null = null;
  const actionNow = (): MessageAction | undefined => (shown?.action?.isOfUse?.() === false ? undefined : shown?.action);
  /** The action whose button is there. */
  let offered: MessageAction | undefined;
  function put(): void {
    const text = shown ? say(shown.key, shown.vars?.()) : '';
    const hadFocus = line.contains(document.activeElement);
    const action = offered = actionNow();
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
      if (keys && !message.says(keys)) return;
      shown = null;
      put();
    },
    says: (keys) => shown !== null && keys.includes(shown.key),
    // Else a button that stays would lose the keyboard.
    renew: () => { if (actionNow() !== offered) put(); },
  };
  return message;
}
