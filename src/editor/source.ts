// The Markdown as it is in the file, in a plain text editor (CodeMirror).
import { indentWithTab, redo, undo } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { closeSearchPanel, openSearchPanel, search, searchKeymap, searchPanelOpen } from '@codemirror/search';
import { Annotation, Compartment, EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { minimalSetup } from 'codemirror';
import type { Key } from '../core/i18n.ts';
import { imageMarkdown, type NoteImage } from '../core/imageName.ts';
import { codeTheme } from './codeTheme.ts';
import { isFromPreview, pastedIn, type Pasted } from './files.ts';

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
  /** The language is another one. */
  relabel(): void;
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

/** Both on every OS, as in the preview and in the menu bar. CodeMirror itself has Ctrl+Shift+Z only on Linux. */
const REDO = ['Mod-Shift-z', 'Mod-y'].map((key) => ({ key, run: redo, preventDefault: true }));

/** Marks a change that nobody typed. */
const loaded = Annotation.define<true>();

export interface SourceOptions {
  say(key: Key): string;
  /** Files, or a copied picture, were pasted or dropped: gives the pictures to write for them. */
  addPictures(pasted: Iterable<Pasted>): Promise<NoteImage[]>;
}

/** text is the file's without its byte order mark, and with LF; the front matter is in it, to be edited as well. */
export function createSource(host: HTMLElement, text: string, { say, addPictures }: SourceOptions): SourcePane {
  const root = document.createElement('div');
  root.className = 'source';
  host.append(root);
  const changes: (() => void)[] = [];
  const phrases = new Compartment();
  const phrasesNow = () => EditorState.phrases.of(Object.fromEntries(Object.entries(PHRASES).map(([theirs, key]) => [theirs, say(key)])));
  /**
   * Where the files that are being saved will go: in the place of the text from there to there, as long as no one
   * touches that; then after it.
   */
  const places = new Set<{ from: number; to: number }>();
  let gone = false;

  async function putFiles(files: Pasted[], from: number, to = from): Promise<void> {
    const place = { from, to };
    places.add(place);
    const images = await addPictures(files);
    places.delete(place);
    if (gone || images.length === 0) return;
    const insert = images.map(imageMarkdown).join('\n\n');
    const { head } = view.state.selection.main;
    view.dispatch({
      changes: { ...place, insert },
      // Not when the person has gone on to somewhere else.
      ...(head >= place.from && head <= place.to ? { selection: { anchor: place.from + insert.length }, scrollIntoView: true } : {}),
      userEvent: 'input.paste',
    });
  }
  const view = new EditorView({
    parent: root,
    state: EditorState.create({
      doc: text,
      extensions: [
        // Before minimalSetup's keys, which have others for some of these.
        keymap.of([...searchKeymap, indentWithTab, ...REDO]),
        minimalSetup,
        codeTheme,
        // A return that stands alone in the file is a letter like any other: it must not become a line ending.
        EditorState.lineSeparator.of('\n'),
        EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?/g, '\n')),
        EditorView.domEventHandlers({
          paste: (event, { state }) => {
            const files = pastedIn(event.clipboardData);
            if (files.length === 0) return false;
            event.preventDefault();
            const { from, to } = state.selection.main;
            void putFiles(files, from, to);
            return true;
          },
          drop: (event, view) => {
            const data = event.dataTransfer;
            if (!data?.files.length) return false;
            event.preventDefault();
            const at = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
            // A picture of the preview beside this comes with a file of it, too: its Markdown is meant.
            if (isFromPreview(data)) view.dispatch({ changes: { from: at, insert: data.getData('text/plain').trim() }, userEvent: 'input.drop' });
            else void putFiles([...data.files], at);
            return true;
          },
        }),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage }),
        search({ top: true }),
        phrases.of(phrasesNow()),
        EditorView.updateListener.of(({ docChanged, changes: changed, transactions }) => {
          if (docChanged) for (const place of places) {
            const { from, to } = place;
            place.to = changed.mapPos(to, 1);
            place.from = from === to || changed.touchesRange(from, to) ? place.to : changed.mapPos(from, 1);
          }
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
    relabel: () => {
      view.dispatch({ effects: phrases.reconfigure(phrasesNow()) });
      if (!searchPanelOpen(view.state)) return;
      // The search has its words from when it was opened.
      const at = document.activeElement;
      const inSearch = at !== null && view.dom.contains(at) && !view.contentDOM.contains(at);
      closeSearchPanel(view);
      openSearchPanel(view);
      if (!inSearch && at instanceof HTMLElement) at.focus();
    },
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
      gone = true;
      view.destroy();
      root.remove();
    },
  };
}
