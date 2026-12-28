// window.__konaiNoteDebug: what the smoke test drives. Only in the bundle that is made for it (scripts/bundles.mjs), not in
// the app that ships.
import { EditorView as SourceView } from '@codemirror/view';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import type { Drawing, NewDrawing, View } from '../core/api.ts';
import type { Bar, WriteFailure } from '../core/saving.ts';
import { crepeLabels } from '../core/i18n.ts';
import type { BarAction } from './noteBar.ts';
import { createPane, viewOf, type EditorPane } from './preview.ts';
import type { SourcePane } from './source.ts';
import type { TreeAction } from './tree.ts';

/** What the shell gives: it knows what is open. */
export interface ShellDebug {
  /** Opens a file as a press in the list does. */
  open(path: string): Promise<void>;
  /**
   * What the list's menu does. path is the folder to make something in, or what to rename or delete; name is typed
   * in the input and entered. Gives the reason shown when it was not done, or null.
   */
  treeAction(action: TreeAction, path: string, name?: string): Promise<string | null>;
  /**
   * Types at the end of the open note: in the source right there, in the preview in a paragraph of its own when the
   * last block is something else.
   */
  type(text: string): Promise<void>;
  /** Pastes a picture where the cursor is; without a name, as a screenshot in the clipboard comes. */
  paste(bytes: Uint8Array, name: string | null): Promise<void>;
  /** Drops files where the cursor is. The page cannot make files that are on the disk: the smoke test gives them. */
  drop(files: Iterable<File>): Promise<void>;
  /** What the buttons for the views do. */
  setView(view: View): Promise<void>;
  /** ready and open of DrawApp. */
  drawReady(): Promise<boolean>;
  drawOpen(drawing: string): Promise<boolean>;
  /** make of Drawings, and what the page's list says of the drawing right then; null: it is not in it. */
  drawMake(name: string): Promise<{ made: NewDrawing | WriteFailure; listed: Drawing['state'] | null }>;
  /** Types query in the find bar of the preview, and gives the number of matches it says. */
  find(query: string): Promise<number>;
  /** Which bar is over the open note. */
  bar(): Bar | null;
  /** The selected text, as the editor of the open note knows it: it hears of a selection made in the page a moment later. */
  selected(): string;
  /** What the bar's buttons do. */
  barAction(which: BarAction): Promise<void>;
  /** What is shown; tree is the paths of the visible rows of the list. */
  state(): { file: string | null; kind: string; dirty: boolean; view: View; text: string | null; tree: string[] };
}

export interface KonaiNoteDebug extends ShellDebug {
  /** When it was put there (ms since 1970): what the app was started with is shown by then. */
  since: number;
  /** Makes a new pane off the screen and gives its Markdown back without a change. */
  roundTrip(body: string): Promise<string>;
  /** The same, with insert typed right after anchor, in the first text node that has it. */
  typeAfter(body: string, anchor: string, insert: string): Promise<string>;
}

declare global {
  interface Window { __konaiNoteDebug: KonaiNoteDebug }
}

async function withPane<T>(body: string, use: (pane: EditorPane) => T): Promise<T> {
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 800px; height: 600px; overflow: auto';
  document.body.append(host);
  try {
    const pane = await createPane(host, body, { labels: crepeLabels('ja') });
    try {
      return use(pane);
    } finally {
      await pane.destroy();
    }
  } finally {
    host.remove();
  }
}

function endOf(view: EditorView, anchor: string): number {
  let end = -1;
  view.state.doc.descendants((node, pos) => {
    const at = end < 0 && node.isText ? node.text!.indexOf(anchor) : -1;
    if (at >= 0) end = pos + at + anchor.length;
    return end < 0;
  });
  if (end < 0) throw new Error(`no text node has ${JSON.stringify(anchor)}`);
  return end;
}

// The way ProseMirror takes typed text: the plugins (input rules) first, then as plain text.
function type(view: EditorView, text: string): void {
  const { from, to } = view.state.selection;
  const insert = () => view.state.tr.insertText(text, from, to);
  if (!view.someProp('handleTextInput', (handle) => handle(view, from, to, text, insert))) view.dispatch(insert());
}

export function typeAtEnd(pane: EditorPane | SourcePane, text: string): void {
  if ('getText' in pane) {
    const source = SourceView.findFromDOM(pane.root)!;
    const end = source.state.doc.length;
    source.dispatch({ changes: { from: end, insert: text }, selection: { anchor: end + text.length }, scrollIntoView: true, userEvent: 'input.type' });
    return;
  }
  const view = viewOf(pane);
  const { doc, schema } = view.state;
  if (doc.lastChild?.type.name !== 'paragraph') view.dispatch(view.state.tr.insert(doc.content.size, schema.nodes.paragraph.create()));
  view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
  type(view, text);
}

export function selectedIn(pane: EditorPane | SourcePane): string {
  if ('getText' in pane) {
    const { state } = SourceView.findFromDOM(pane.root)!;
    return state.sliceDoc(state.selection.main.from, state.selection.main.to);
  }
  const { doc, selection } = viewOf(pane).state;
  return doc.textBetween(selection.from, selection.to, '\n');
}

/** What is typed in, and where its cursor is on the screen. */
function placeIn(pane: EditorPane | SourcePane): { dom: HTMLElement; x: number; y: number } {
  const at = ({ left, top, bottom }: { left: number; top: number; bottom: number }) => ({ x: left, y: (top + bottom) / 2 });
  if ('getText' in pane) {
    const view = SourceView.findFromDOM(pane.root)!;
    return { dom: view.contentDOM, ...at(view.coordsAtPos(view.state.selection.main.head)!) };
  }
  const view = viewOf(pane);
  return { dom: view.dom, ...at(view.coordsAtPos(view.state.selection.head)) };
}

function transferOf(files: Iterable<File>): DataTransfer {
  const data = new DataTransfer();
  for (const file of files) data.items.add(file);
  return data;
}

export function pasteFile(pane: EditorPane | SourcePane, bytes: Uint8Array, name: string | null): void {
  const file = new File([new Uint8Array(bytes)], name ?? 'image.png', { type: name === null ? 'image/png' : '' });
  placeIn(pane).dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transferOf([file]), bubbles: true, cancelable: true }));
}

export function dropFiles(pane: EditorPane | SourcePane, files: Iterable<File>): void {
  const { dom, x, y } = placeIn(pane);
  dom.dispatchEvent(new DragEvent('drop', { dataTransfer: transferOf(files), clientX: x, clientY: y, bubbles: true, cancelable: true }));
}

export function findIn(app: HTMLElement, query: string): number {
  const bar = app.querySelector('.find-bar');
  if (!bar) throw new Error('no find bar is open');
  const input = bar.querySelector('input')!;
  input.value = query;
  input.dispatchEvent(new Event('input'));
  return Number(bar.querySelector('.count')!.textContent.split(' / ')[1] ?? 0);
}

export function installDebug(shell: ShellDebug): void {
  window.__konaiNoteDebug = {
    ...shell,
    since: Date.now(),
    roundTrip: (body) => withPane(body, (pane) => pane.getMarkdown()),
    typeAfter: (body, anchor, insert) => withPane(body, (pane) => {
      const view = viewOf(pane);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endOf(view, anchor))));
      type(view, insert);
      return pane.getMarkdown();
    }),
  };
}
