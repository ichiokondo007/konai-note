// Files pasted into the preview or dropped on it become pictures there. Crepe has a way of its own for this, which is
// not used: a drop does not reach it (its drop indicator takes that), it asks for all files at once, and it gives a
// picture no name.
import type { Crepe } from '@milkdown/crepe';
import { documentSerializerCtx, editorViewCtx, editorViewOptionsCtx, markdownSourceKey } from '@milkdown/kit/core';
import { closeHistory, isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection, type Selection, type Transaction } from '@milkdown/kit/prose/state';
import type { Mapping } from '@milkdown/kit/prose/transform';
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
/**
 * cursor: before the paragraph that was made after pictures, to type in. It is the app's and not the note's: as long
 * as it is empty it is not in the Markdown, and it goes when the cursor leaves it.
 */
interface Files { places: Place[]; cursor: number | null }
/** put: these pictures have gone in, and end there. */
interface Change { add?: Place; remove?: symbol; put?: { place: Place; end: number }; cursor?: number }
const filesKey = new PluginKey<Files>('konaiNoteFiles');

/** What was selected is replaced only while no one touches it: then only a point is left, after what was typed. */
function movePlace({ id, from, to, caret }: Place, mapping: Mapping): Place {
  for (const map of mapping.maps) {
    let touched = false;
    map.forEach((start, end) => { touched ||= start <= to && end >= from; });
    if (from === to || touched) from = to = map.map(to);
    else [from, to] = [map.map(from), map.map(to, -1)];
    if (caret !== null) caret = map.map(caret);
  }
  return { id, from, to, caret };
}

/** Every empty paragraph that was one for the cursor. Undo and redo bring back the very same node. */
const cursorParagraphs = new WeakSet<Node>();

/** Where that paragraph is after tr; null when it has become one of the note, or is gone. */
function moveCursor(before: number | null, tr: Transaction, change: Change | undefined): number | null {
  const { doc, mapping, selection } = tr;
  let at = change?.cursor ?? null;
  if (at === null && before !== null) {
    const moved = mapping.mapResult(before);
    if (!moved.deletedAfter) at = moved.pos;
  }
  if (at === null && isHistoryTransaction(tr)) doc.descendants((node, pos) => { if (cursorParagraphs.has(node)) at = pos; });
  const node = at === null ? null : doc.nodeAt(at);
  if (at === null || node?.type.name !== 'paragraph') return null;
  if (node.content.size === 0) cursorParagraphs.add(node);
  if (isIn(selection, at, node)) return at;
  // Typed in, it is the note's. The one at the end is always there (Crepe makes it), and is not written.
  return node.content.size > 0 || at + node.nodeSize === doc.content.size ? null : at;
}

function isIn({ from, to }: Selection, at: number, node: Node): boolean {
  return from > at && to < at + node.nodeSize;
}

const filesPlugin = $prose(() => new Plugin<Files>({
  key: filesKey,
  state: {
    init: () => ({ places: [], cursor: null }),
    apply: (tr, before) => {
      const change = tr.getMeta(filesKey) as Change | undefined;
      const put = change?.put;
      const places = before.places.filter(({ id }) => id !== change?.remove && id !== put?.place.id).map((place) => {
        // What goes in at the same place goes after the pictures that are there by now.
        if (put && place.from <= put.place.to && place.to >= put.place.from) return { ...place, from: put.end, to: put.end, caret: null };
        return movePlace(place, tr.mapping);
      });
      if (change?.add) places.push(change.add);
      return { places, cursor: moveCursor(before.cursor, tr, change) };
    },
  },
  appendTransaction: (_transactions, _before, state) => {
    const { cursor } = filesKey.getState(state)!;
    const node = cursor === null ? null : state.doc.nodeAt(cursor);
    if (!node || isIn(state.selection, cursor!, node)) return null;
    return state.tr.delete(cursor!, cursor! + node.nodeSize).setMeta('addToHistory', false);
  },
}));

/** The Markdown of the note. The paragraph for the cursor is not in it, and what is round it is as it was. */
export function markdownOf(crepe: Crepe): string {
  return crepe.editor.action((ctx) => {
    const { state } = ctx.get(editorViewCtx);
    const cursor = filesKey.getState(state)?.cursor ?? null;
    if (cursor === null || state.doc.nodeAt(cursor)!.content.size > 0) return crepe.getMarkdown();
    // As getMarkdown does it. The other nodes are the same ones, so the text they came from is still known.
    return ctx.get(documentSerializerCtx)(state.tr.delete(cursor, cursor + 2).doc, markdownSourceKey.getState(state));
  });
}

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

/** Takes away the spaces round a place in a text that is to be cut in two there, and gives where it is then. */
function trimAt(tr: Transaction, at: number): number {
  const { parent, parentOffset } = tr.doc.resolve(at);
  if (!parent.isTextblock) return at;
  const text = (from: number, to: number): string => parent.textBetween(from, to, '', '\ufffc');
  const before = /[ \t]*$/.exec(text(0, parentOffset))![0].length;
  const after = /^[ \t]*/.exec(text(parentOffset, parent.content.size))![0].length;
  if (before + after > 0) tr.delete(at - before, at + after);
  return at - before;
}

function putImages(view: EditorView, images: NoteImage[], place: Place): void {
  const { schema, selection, tr } = view.state;
  const { from, to, caret } = place;
  // Like any paste, in the place of what was selected.
  if (to > from) tr.deleteRange(from, to);
  let at = tr.mapping.map(from);
  // A cell of a table has room for a picture in its text only.
  const inTable = isInTable(tr.doc, at);
  const type = schema.nodes[inTable ? 'image' : 'image-block']!;
  const nodes = images.map(({ name, link }) => type.create({ src: link, alt: name }));
  if (!inTable) {
    at = trimAt(tr, at);
    const { parent, depth } = tr.doc.resolve(at);
    const outside = outOfEdge(tr.doc, at, type);
    if (outside !== at) {
      const start = tr.doc.resolve(at).before();
      at = outside;
      // All of a paragraph was selected: the empty one goes as well.
      if (to > from && parent.content.size === 0 && tr.doc.resolve(start).parent.childCount > 1) {
        tr.delete(start, start + parent.nodeSize);
        at = start;
      }
    } else if (parent.isTextblock && depth > 0) {
      tr.split(at);
      at++;
    }
  }
  tr.insert(at, nodes);
  const end = at + nodes.reduce((size, node) => size + node.nodeSize, 0);
  const change: Change = { put: { place, end } };
  // What is typed next goes in after them; not when the person has gone on to somewhere else.
  if (caret === selection.from) {
    if (!inTable) {
      // In a paragraph of its own. Never in the picture: the next letter would take its place.
      const next = tr.doc.nodeAt(end);
      if (next?.type.name !== 'paragraph' || next.content.size > 0) {
        tr.insert(end, schema.nodes.paragraph!.create());
        change.cursor = end;
      }
    }
    tr.setSelection(TextSelection.create(tr.doc, inTable ? end : end + 1)).scrollIntoView();
  }
  tr.setMeta(filesKey, change);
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
    const change = (what: Change): void => view.dispatch(view.state.tr.setMeta(filesKey, what));
    change({ add: { id, ...place } });
    const images = await takeFiles(files);
    if (view.isDestroyed) return;
    if (images.length > 0) putImages(view, images, filesKey.getState(view.state)!.places.find((p) => p.id === id)!);
    else change({ remove: id });
  }

  /** Outside the paragraph from the start: so it moves on when others go in there before this one. */
  function placeAt(view: EditorView, at: number, caret: number | null): Omit<Place, 'id'> {
    const { doc, schema } = view.state;
    const from = isInTable(doc, at) ? at : outOfEdge(doc, at, schema.nodes['image-block']!);
    return { from, to: from, caret };
  }

  crepe.editor.use(filesPlugin);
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
