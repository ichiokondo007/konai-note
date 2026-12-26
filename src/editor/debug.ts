// window.__konaiNoteDebug: what the smoke test drives. It is in the product too, and does nothing until it is called.
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { crepeLabelsJa } from '../core/labels.ts';
import { createPane, viewOf, type EditorPane } from './preview.ts';

export interface KonaiNoteDebug {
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
    const pane = await createPane(host, body, { labels: crepeLabelsJa });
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

export function installDebug(): void {
  window.__konaiNoteDebug = {
    roundTrip: (body) => withPane(body, (pane) => pane.getMarkdown()),
    typeAfter: (body, anchor, insert) => withPane(body, (pane) => {
      const view = viewOf(pane);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endOf(view, anchor))));
      type(view, insert);
      return pane.getMarkdown();
    }),
  };
}
