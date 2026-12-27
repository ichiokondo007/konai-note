// The line over a preview whose note has front matter: it is not in the preview, and the person is to know that. It is
// beside the panes, not in them: nothing of it can get into the note.
import type { Key } from '../core/i18n.ts';

export interface FrontMatterLine {
  readonly element: HTMLElement;
  show(isThere: boolean): void;
  /** The language is another one. */
  relabel(): void;
}

/** open shows the front matter. */
export function createFrontMatterLine(say: (key: Key) => string, open: () => void): FrontMatterLine {
  const element = document.createElement('div');
  element.className = 'front-matter';
  element.setAttribute('role', 'note');
  element.hidden = true;
  const text = document.createElement('span');
  const button = document.createElement('button');
  button.addEventListener('click', open);
  element.append(text, button);
  function relabel(): void {
    text.textContent = say('frontMatter');
    button.textContent = say('showFrontMatter');
  }
  relabel();
  return { element, show: (isThere) => { element.hidden = !isThere; }, relabel };
}
