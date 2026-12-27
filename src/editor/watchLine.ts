// Says, for as long as it is so, that the changes made outside cannot be followed, with a button to try again.
import type { Language } from './language.ts';

export interface WatchLine {
  readonly element: HTMLElement;
  show(lost: boolean): void;
}

export function createWatchLine({ say, label }: Language, again: () => void): WatchLine {
  const text = document.createElement('span');
  const button = document.createElement('button');
  button.addEventListener('click', again);
  const element = document.createElement('div');
  element.className = 'watch-lost';
  element.setAttribute('role', 'status');
  element.hidden = true;
  element.append(text, button);
  label(() => {
    text.textContent = say('watchLost');
    text.title = text.textContent;
    button.textContent = say('watchAgain');
  });
  return { element, show: (lost) => { element.hidden = !lost; } };
}
