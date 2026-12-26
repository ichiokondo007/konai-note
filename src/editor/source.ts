// The Markdown as it is in the file, in a plain text editor (CodeMirror).
import { indentWithTab, redo, undo } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { minimalSetup } from 'codemirror';
import type { Key } from '../core/i18n.ts';

export interface SourcePane {
  getText(): string;
  /** Puts another text in its place. The cursor and the scrolling stay at the same text as well as they can. */
  setText(text: string): void;
  /** Called at every change of the text, but not at setText. */
  onChange(cb: () => void): void;
  /** Told how far down the text is scrolled, from 0 to 1. */
  onScroll(cb: (ratio: number) => void): void;
  /** Opens the search, or goes back to it. */
  openSearch(): void;
  undo(): void;
  redo(): void;
  focus(): void;
  /** Scrolls down to this part of the text, from 0 to 1, and puts the cursor on the first line there. */
  goTo(ratio: number): void;
  readonly root: HTMLElement;
  /** What scrolls. */
  readonly scroller: HTMLElement;
  destroy(): void;
}

/** How far down e is scrolled, from 0 to 1; null when all of it is on the screen. */
export function scrollRatio(e: HTMLElement): number | null {
  const room = e.scrollHeight - e.clientHeight;
  return room > 0 ? e.scrollTop / room : null;
}

export function scrollTo(e: HTMLElement, ratio: number): void {
  e.scrollTop = ratio * (e.scrollHeight - e.clientHeight);
}

/** What CodeMirror's search says, by its own words for it. */
const PHRASES: Record<string, Key> = {
  Find: 'find', Replace: 'replaceWith', next: 'findNext', previous: 'findPrevious', all: 'findAllMatches',
  'match case': 'matchCase', regexp: 'regexp', 'by word': 'byWord', replace: 'replace', 'replace all': 'replaceAll',
  close: 'findClose', 'replaced match on line $': 'replacedOne', 'replaced $ matches': 'replacedAll',
  'current match': 'currentMatch', 'on line': 'onLine', 'Go to line': 'goToLine', go: 'go',
};

/** Marks a change that nobody typed. */
const loaded = Annotation.define<true>();

/** text is the file's without its byte order mark, and with LF; the front matter is in it, to be edited as well. */
export function createSource(host: HTMLElement, text: string, say: (key: Key) => string): SourcePane {
  const root = document.createElement('div');
  root.className = 'source';
  host.append(root);
  const changes: (() => void)[] = [];
  const view = new EditorView({
    parent: root,
    state: EditorState.create({
      doc: text,
      extensions: [
        // Before minimalSetup's keys, which have others for some of these.
        keymap.of([...searchKeymap, indentWithTab]),
        minimalSetup,
        // A return that stands alone in the file is a letter like any other: it must not become a line ending.
        EditorState.lineSeparator.of('\n'),
        EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?/g, '\n')),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage }),
        search({ top: true }),
        EditorState.phrases.of(Object.fromEntries(Object.entries(PHRASES).map(([theirs, key]) => [theirs, say(key)]))),
        EditorView.updateListener.of(({ docChanged, transactions }) => {
          if (docChanged && !transactions.some((tr) => tr.annotation(loaded))) for (const cb of changes) cb();
        }),
      ],
    }),
  });
  return {
    root,
    scroller: view.scrollDOM,
    getText: () => view.state.doc.toString(),
    setText: (next) => {
      const now = view.state.doc.toString();
      if (next === now) return;
      const shorter = Math.min(now.length, next.length);
      let from = 0;
      while (from < shorter && now[from] === next[from]) from++;
      let same = 0;
      while (same < shorter - from && now[now.length - 1 - same] === next[next.length - 1 - same]) same++;
      const [to, insert] = [now.length - same, next.slice(from, next.length - same)];
      const { head } = view.state.selection.main;
      const cursor = head <= from ? head : head >= to ? head + next.length - now.length : Math.min(head, from + insert.length);
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: cursor },
        // Undo takes back what was typed here, not what others have written.
        annotations: [loaded.of(true), Transaction.addToHistory.of(false)],
      });
    },
    onChange: (cb) => { changes.push(cb); },
    onScroll: (cb) => { view.scrollDOM.addEventListener('scroll', () => cb(scrollRatio(view.scrollDOM) ?? 0), { passive: true }); },
    openSearch: () => { openSearchPanel(view); },
    undo: () => { undo(view); },
    redo: () => { redo(view); },
    focus: () => view.focus(),
    goTo: (ratio) => {
      // Has the text measured, in a view that is new.
      view.coordsAtPos(0);
      const height = ratio * (view.contentHeight - view.scrollDOM.clientHeight);
      const { from } = view.lineBlockAtHeight(Math.max(0, height));
      // Not by scrollTop: CodeMirror only guesses the heights of lines it has not drawn, and corrects them as it goes.
      view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'start' }) });
    },
    destroy: () => {
      view.destroy();
      root.remove();
    },
  };
}
