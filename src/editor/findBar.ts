// Find in the preview and in a file that is only shown: a small bar over it, and the matches coloured without touching the document (CSS
// Custom Highlight API). The source view has CodeMirror's own search.
import { EditorView } from '@codemirror/view';
import { findAll } from '../core/find.ts';
import type { Key } from '../core/i18n.ts';

/** What is searched. */
export interface Searched { readonly root: HTMLElement; focus(): void }

export interface FindBar {
  /** Opens it, or goes back to it. */
  open(): void;
  /** Takes it away, with the colours. The focus stays where it is, but not in the bar. */
  close(): void;
  /** The language is another one. */
  relabel(): void;
}

interface Match {
  /** null when it is not drawn: a code block draws only the lines near the screen. */
  range: Range | null;
  /** Has it drawn, and brings it on the screen. */
  draw?(): void;
}

/** The names in style.css. */
const ALL = 'find';
const CURRENT = 'find-current';
/** From a change of the document to the next search. */
const AGAIN_MS = 100;
/**
 * How many matches have a colour before and after the current one. With all of the 600000 that a letter has in a file of
 * 5 MB, each step takes 2 seconds.
 */
const COLOURED = 2000;

const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, th, td, pre, dt, dd';
/** Words of the editor's own parts in the document: buttons, the language of a code block, the numbers of a list. */
const NOT_TEXT = 'button, input, .tools, .label-wrapper, .ProseMirror-widget, [contenteditable="false"]:not(.milkdown-code-block, .milkdown-table-block, [data-type="html"])';

/** The matches in the document root shows, in its order. */
function matchesIn(root: HTMLElement, query: string): Match[] {
  const matches: Match[] = [];
  // The letters of one block, also when a part of a word is bold.
  let block: Element | null = null;
  let text = '';
  let parts: { node: Text; start: number }[] = [];

  function endBlock(): void {
    let part = 0;
    /** at is in the text; a match ends in the node of its last letter, not at the start of the next one. */
    const place = (at: number): Text => {
      while (part + 1 < parts.length && parts[part + 1]!.start <= at) part++;
      return parts[part]!.node;
    };
    for (const at of findAll(text, query)) {
      const range = document.createRange();
      const from = place(at);
      range.setStart(from, at - parts[part]!.start);
      const to = place(at + query.length - 1);
      range.setEnd(to, at + query.length - parts[part]!.start);
      matches.push({ range });
    }
    text = '';
    parts = [];
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => (
    node instanceof Element && node.matches(NOT_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  let node = walker.nextNode();
  while (node) {
    if (node instanceof Text) {
      const its = node.parentElement!.closest(BLOCKS);
      if (its !== block) endBlock();
      block = its;
      parts.push({ node, start: text.length });
      text += node.data;
    } else if (node instanceof HTMLBRElement) endBlock();
    else if (node instanceof HTMLElement && node.classList.contains('cm-editor')) {
      endBlock();
      const code = EditorView.findFromDOM(node);
      if (code) for (const match of matchesInCode(code, query)) matches.push(match);
      // Past what is in it.
      let next = walker.nextSibling();
      while (!next && walker.parentNode() && walker.currentNode !== root) next = walker.nextSibling();
      node = next;
      continue;
    }
    node = walker.nextNode();
  }
  endBlock();
  return matches;
}

function matchesInCode(code: EditorView, query: string): Match[] {
  return findAll(code.state.doc.toString(), query).map((from) => {
    const to = from + query.length;
    if (!code.visibleRanges.some((drawn) => drawn.from <= from && to <= drawn.to)) {
      return { range: null, draw: () => code.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'center' }) }) };
    }
    const range = document.createRange();
    const [start, end] = [code.domAtPos(from), code.domAtPos(to)];
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return { range };
  });
}

/** The bar goes into body, over scroller, in which what is searched is. note is all of it: Esc is heard there. */
export function createFindBar(note: HTMLElement, body: HTMLElement, scroller: HTMLElement, pane: () => Searched | null, say: (key: Key) => string): FindBar {
  const input = document.createElement('input');
  input.type = 'text';
  const count = document.createElement('span');
  count.className = 'count';
  count.setAttribute('role', 'status');
  const buttons: [HTMLButtonElement, Key][] = [];
  const button = (key: Key, sign: string, run: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.textContent = sign;
    b.addEventListener('click', run);
    buttons.push([b, key]);
    return b;
  };
  const bar = document.createElement('div');
  bar.className = 'find-bar';
  bar.setAttribute('role', 'search');
  bar.append(input, count, button('findPrevious', '↑', () => step(-1)), button('findNext', '↓', () => step(1)), button('findClose', '×', leave));

  function relabel(): void {
    input.placeholder = say('find');
    input.setAttribute('aria-label', say('find'));
    for (const [b, key] of buttons) {
      b.title = say(key);
      b.setAttribute('aria-label', say(key));
    }
  }
  relabel();

  let matches: Match[] = [];
  let current = 0;
  /** Where the focus was before the bar. */
  let before: Element | null = null;
  let timer = 0;
  /** The current match is being drawn, to be brought on the screen. */
  let drawing = false;
  const observer = new MutationObserver(() => {
    timer ||= window.setTimeout(() => {
      timer = 0;
      search();
      if (drawing) reveal();
    }, AGAIN_MS);
  });

  function search(): void {
    const shown = pane()?.root;
    matches = shown ? matchesIn(shown, input.value) : [];
    current = Math.max(0, Math.min(current, matches.length - 1));
    paint();
  }

  function paint(): void {
    count.textContent = input.value === '' ? '' : `${matches.length > 0 ? current + 1 : 0} / ${matches.length}`;
    const range = matches[current]?.range;
    CSS.highlights.delete(ALL);
    CSS.highlights.delete(CURRENT);
    if (matches.length === 0) return;
    const all = new Highlight();
    for (const match of matches.slice(Math.max(0, current - COLOURED), current + COLOURED)) if (match.range && match !== matches[current]) all.add(match.range);
    CSS.highlights.set(ALL, all);
    CSS.highlights.set(CURRENT, range ? new Highlight(range) : new Highlight());
  }

  /** Brings the current match on the screen. */
  function reveal(): void {
    const match = matches[current];
    drawing = match !== undefined && !match.range;
    if (!match) return;
    if (!match.range) return match.draw?.();
    // For what scrolls inside the document: a wide table, a long line of code.
    match.range.startContainer.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const [at, seen] = [match.range.getBoundingClientRect(), scroller.getBoundingClientRect()];
    // Not under the bar either.
    if (at.top < seen.top + 48 || at.bottom > seen.bottom) scroller.scrollTop += at.top - seen.top - seen.height / 2;
    // A long line of a file that is only shown.
    if (at.left < seen.left || at.right > seen.right) scroller.scrollLeft += at.left - seen.left - seen.width / 2;
  }

  function step(by: 1 | -1): void {
    if (matches.length === 0) return;
    current = (current + by + matches.length) % matches.length;
    paint();
    reveal();
  }

  /** Closed by the person: back to where they were. */
  function leave(): void {
    const back = before;
    close();
    // The note may have been read again meanwhile, with a new pane.
    if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus({ preventScroll: true });
    else pane()?.focus();
  }

  function close(): void {
    observer.disconnect();
    clearTimeout(timer);
    timer = 0;
    drawing = false;
    bar.remove();
    matches = [];
    CSS.highlights.delete(ALL);
    CSS.highlights.delete(CURRENT);
  }

  input.addEventListener('input', () => {
    // The first one from what is on the screen on.
    current = 0;
    search();
    const { top } = scroller.getBoundingClientRect();
    const first = matches.findIndex(({ range }) => range !== null && range.getBoundingClientRect().bottom > top);
    current = Math.max(0, first);
    paint();
    reveal();
  });
  note.addEventListener('keydown', (e) => {
    if (!bar.isConnected) return;
    const inBar = e.target instanceof Node && bar.contains(e.target);
    // Enter and Esc in a conversion are for the conversion.
    if (e.isComposing || e.keyCode === 229) return;
    // In the text, the focus is where the person wants it.
    if (e.key === 'Escape') (inBar ? leave : close)();
    else if (e.key === 'Enter' && e.target === input) step(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  return {
    open: () => {
      if (!bar.isConnected) {
        before = document.activeElement;
        current = 0;
        body.append(bar);
        observer.observe(scroller, { childList: true, characterData: true, subtree: true });
        search();
      }
      input.focus();
      input.select();
    },
    close,
    relabel,
  };
}
