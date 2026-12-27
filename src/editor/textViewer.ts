// A file that is text but no note: it can be selected, searched and copied, but not changed.
import type { Key } from '../core/i18n.ts';
import { createFindBar } from './findBar.ts';

export interface TextViewer {
  readonly element: HTMLElement;
  /** Opens the search. */
  find(): void;
  /** The language is another one. */
  relabel(): void;
  /** To be called before it is taken off the screen: the search colours belong to the page. */
  close(): void;
}

export function createTextViewer(text: string, say: (key: Key) => string): TextViewer {
  const pre = document.createElement('pre');
  pre.className = 'text';
  // So that the keyboard can scroll it.
  pre.tabIndex = 0;
  pre.textContent = text;
  const scroller = document.createElement('div');
  scroller.className = 'text-scroll';
  scroller.append(pre);
  // The find bar lies over what scrolls.
  const element = document.createElement('div');
  element.className = 'text-viewer';
  element.append(scroller);
  const findBar = createFindBar(element, element, scroller, () => ({ root: pre, focus: () => pre.focus({ preventScroll: true }) }), say);
  return { element, find: findBar.open, relabel: findBar.relabel, close: findBar.close };
}
