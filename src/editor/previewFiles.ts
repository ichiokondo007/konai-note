// Files pasted into the preview or dropped on it become pictures there. Crepe has a way of its own for this, which is
// not used: a drop does not reach it (its drop indicator takes that), it asks for all files at once, and it gives a
// picture no name.
import type { Crepe } from '@milkdown/crepe';
import { editorViewOptionsCtx } from '@milkdown/kit/core';
import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, Selection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import type { NoteImage } from '../core/imageName.ts';
import { filesOf } from './files.ts';

/** Gives the pictures to put in for files, once they are where they belong. */
export type TakeFiles = (files: Iterable<File>) => Promise<NoteImage[]>;

/**
 * Where the files that are being saved will go: in the place of what is from there to there. It moves with the text
 * round it. caret is where the cursor was, when it is to go on after the pictures.
 */
interface Place { id: symbol; from: number; to: number; caret: number | null }
/** put: the steps of the transaction up to the one that puts pictures in; what comes after is a paragraph for the cursor. */
interface Change { add?: Place; remove?: symbol; put?: number }
const placesKey = new PluginKey<Place[]>('konaiNoteFiles');

const places = $prose(() => new Plugin<Place[]>({
  key: placesKey,
  state: {
    init: () => [],
    apply: (tr, before) => {
      const { add, remove, put = tr.steps.length } = (tr.getMeta(placesKey) ?? {}) as Change;
      // What goes in at the same place goes after the pictures that are there by now, but before that paragraph.
      const move = (at: number): number => tr.mapping.slice(put).map(tr.mapping.slice(0, put).map(at), -1);
      const kept = before.filter(({ id }) => id !== remove).map(({ id, from, to, caret }) => {
        const moved = move(from);
        return { id, from: moved, to: Math.max(moved, tr.mapping.map(to, -1)), caret: caret === null ? null : tr.mapping.map(caret) };
      });
      return add ? [...kept, add] : kept;
    },
  },
}));

function isInTable(doc: Node, at: number): boolean {
  const place = doc.resolve(at);
  for (let depth = place.depth; depth > 0; depth--) if (place.node(depth).type.spec.tableRole) return true;
  return false;
}

/** At the edge of a paragraph, the place outside it: so that no empty one is left there. */
function outOfEdge(doc: Node, at: number, type: Node['type']): number {
  const place = doc.resolve(at);
  if (!place.parent.isTextblock) return at;
  const [outer, index] = [place.node(-1), place.index(-1)];
  if (place.parentOffset === 0 && outer.canReplaceWith(index, index, type)) return place.before();
  if (place.parentOffset === place.parent.content.size && outer.canReplaceWith(index + 1, index + 1, type)) return place.after();
  return at;
}

/** The nearest text after a place, to type in; null when code, a picture or the like comes before it, or nothing. */
function textAfter(doc: Node, at: number): Selection | null {
  const found = Selection.findFrom(doc.resolve(at), 1, true);
  if (!found || found.$from.parent.type.spec.code) return null;
  let between = false;
  if (found.from > at) doc.nodesBetween(at, found.from, (node) => { between ||= node.isBlock && (node.isAtom || !!node.type.spec.code); });
  return between ? null : found;
}

function putImages(view: EditorView, images: NoteImage[], { id, from, to, caret }: Place): void {
  const { schema, selection, tr } = view.state;
  // Like any paste, in the place of what was selected.
  if (to > from) tr.deleteRange(from, to);
  const at = tr.mapping.map(from);
  // A cell of a table has room for a picture in its text only.
  const inTable = isInTable(tr.doc, at);
  const type = schema.nodes[inTable ? 'image' : 'image-block']!;
  let start = inTable ? at : outOfEdge(tr.doc, at, type);
  let end = start;
  const place = tr.doc.resolve(at);
  // All of a paragraph was selected: the empty one goes as well.
  if (to > from && !inTable && place.parent.isTextblock && place.parent.content.size === 0
    && place.node(-1).canReplaceWith(place.index(-1), place.index(-1) + 1, type)) [start, end] = [place.before(), place.after()];
  tr.replaceWith(start, end, images.map(({ name, link }) => type.create({ src: link, alt: name })));
  const put = tr.steps.length;
  // What is typed next goes in after them; not when the person has gone on to somewhere else.
  if (caret === selection.from) {
    const after = tr.mapping.maps.at(-1)!.map(end);
    let text = textAfter(tr.doc, after);
    if (!text) {
      // Never the picture itself: the next letter would take its place.
      tr.insert(after, schema.nodes.paragraph!.create());
      text = TextSelection.create(tr.doc, after + 1);
    }
    tr.setSelection(text).scrollIntoView();
  }
  tr.setMeta(placesKey, { remove: id, put } satisfies Change);
  // Undone by itself, not together with what was typed before.
  view.dispatch(closeHistory(tr));
}

/** The end of the paragraph, or what else is there, that is nearest to the mouse: a drop does not cut a text in two. */
function dropPlace(view: EditorView, { clientX, clientY }: DragEvent): number {
  const { doc } = view.state;
  const at = view.posAtCoords({ left: clientX, top: clientY })?.pos ?? doc.content.size;
  const place = doc.resolve(at);
  if (!place.parent.isTextblock || isInTable(doc, at)) return at;
  const dom = view.nodeDOM(place.before());
  if (!(dom instanceof HTMLElement)) return at;
  const { top, bottom } = dom.getBoundingClientRect();
  return clientY < (top + bottom) / 2 ? place.start() : place.end();
}

/** Before crepe.create(). */
export function takeFilesWith(crepe: Crepe, takeFiles: TakeFiles): void {
  async function take(view: EditorView, files: File[], place: Omit<Place, 'id'>): Promise<void> {
    const id = Symbol();
    const change = (what: Change): void => view.dispatch(view.state.tr.setMeta(placesKey, what));
    change({ add: { id, ...place } });
    const images = await takeFiles(files);
    if (view.isDestroyed) return;
    if (images.length > 0) putImages(view, images, placesKey.getState(view.state)!.find((p) => p.id === id)!);
    else change({ remove: id });
  }

  /** Outside the paragraph from the start: so it moves on when others go in there before this one. */
  function placeAt(view: EditorView, at: number, caret: number | null): Omit<Place, 'id'> {
    const { doc, schema } = view.state;
    const from = isInTable(doc, at) ? at : outOfEdge(doc, at, schema.nodes['image-block']!);
    return { from, to: from, caret };
  }

  crepe.editor.use(places);
  crepe.editor.config((ctx) => {
    // The view's own handlers come before those of all plugins.
    ctx.update(editorViewOptionsCtx, (options) => ({
      ...options,
      handlePaste: (view, event) => {
        const files = filesOf(event.clipboardData);
        const { from, to, ranges } = view.state.selection;
        // Of several cells, none is emptied.
        const place = from < to && ranges.length === 1 ? { from, to, caret: from } : placeAt(view, from, from);
        if (files.length > 0) void take(view, files, place);
        return files.length > 0;
      },
      handleDrop: (view, event) => {
        // A picture that is moved in the note comes with a file of it.
        const files = view.dragging ? [] : [...event.dataTransfer?.files ?? []];
        if (files.length > 0) void take(view, files, placeAt(view, dropPlace(view, event), null));
        return files.length > 0;
      },
    }));
  });
}
