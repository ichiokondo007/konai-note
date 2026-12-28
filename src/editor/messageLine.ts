// What the bottom bar says when something did not work, until the next thing is done.
import type { Key } from '../core/i18n.ts';
import type { Language } from './language.ts';

export interface MessageLine {
  readonly element: HTMLElement;
  /** It says nothing now. */
  readonly isEmpty: boolean;
  /** Gives what takes it away again, if it is still there by then. vars is asked again when the language changes. */
  show(key: Key, vars?: () => Record<string, string>): () => void;
  /** show, with the cause in the console. */
  tell(failure: Key, cause: unknown): void;
  /** Takes the message away; only when it is one of these, if any are given. */
  clear(keys?: Key[]): void;
}

export function createMessageLine({ say, label }: Language): MessageLine {
  const element = document.createElement('span');
  element.className = 'message';
  element.setAttribute('role', 'status');
  let shown: { key: Key; vars?: () => Record<string, string> } | null = null;
  function put(): void {
    const text = shown ? say(shown.key, shown.vars?.()) : '';
    element.textContent = text;
    // The bar is narrow.
    element.title = text;
  }
  label(put);
  const line: MessageLine = {
    element,
    get isEmpty() { return shown === null; },
    show: (key, vars) => {
      const mine = { key, vars };
      shown = mine;
      put();
      return () => { if (shown === mine) line.clear(); };
    },
    tell: (failure, cause) => {
      console.error(cause);
      line.show(failure);
    },
    clear: (keys) => {
      if (keys && !(shown && keys.includes(shown.key))) return;
      shown = null;
      put();
    },
  };
  return line;
}
