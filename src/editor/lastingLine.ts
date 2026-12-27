// A line in the bottom bar that stays for as long as something is so, with a button when something can be done.
import type { Key } from '../core/i18n.ts';
import type { Language } from './language.ts';

export interface LastingLine {
  readonly element: HTMLElement;
  show(isSo: boolean): void;
}

/** name is a class of its own, beside `lasting`. */
export function createLastingLine({ say, label }: Language, name: string, key: Key, action?: { key: Key; run(): void }): LastingLine {
  const text = document.createElement('span');
  const element = document.createElement('div');
  element.className = `lasting ${name}`;
  element.setAttribute('role', 'status');
  element.hidden = true;
  element.append(text);
  label(() => {
    text.textContent = say(key);
    // The bar is narrow.
    text.title = text.textContent;
  });
  if (action) {
    const button = document.createElement('button');
    button.addEventListener('click', () => action.run());
    element.append(button);
    label(() => { button.textContent = say(action.key); });
  }
  return { element, show: (isSo) => { element.hidden = !isSo; } };
}
