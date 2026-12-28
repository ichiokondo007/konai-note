// Files pasted into the preview or dropped on it become pictures there. Crepe has a way of its own for this, which is
// not used: a drop does not reach it (its drop indicator takes that), it asks for all files at once, and it gives a
// picture no name. The place of what is on its way is kept here, for the pictures and for a new drawing (insertDrawing.ts).
import type { Crepe } from '@milkdown/crepe';
import { editorViewOptionsCtx } from '@milkdown/kit/core';
import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from '@milkdown/kit/prose/state';
import type { Mapping } from '@milkdown/kit/prose/transform';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import type { NoteImage } from '../core/imageName.ts';
import { isUnwritten, samePlace } from './emptyParagraphs.ts';
import { pastedIn, type Pasted } from './files.ts';

/** Gives the pictures to put in for files, or for a copied picture, once they are where they belong. */
export type AddPictures = (pasted: Iterable<Pasted>) => Promise<NoteImage[]>;

/**
 * Where the files that are being saved, or a new drawing, will go: in the place of what is from there to there. It moves
 * with the text round it. caret is where the cursor was, when it is to go on after the pictures.
 */
interface Place { id: symbol; from: number; to: number; caret: number | null }
/** put: these pictures have gone in, and end there. */
interface Change { add?: Place; remove?: symbol; put?: { place: Place; end: number } }
const filesKey = new PluginKey<Place[]>('konaiNoteFiles');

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

const filesPlugin = $prose(() => new Plugin<Place[]>({
  key: filesKey,
  state: {
    init: () => [],
    apply: (tr, before) => {
      const change = tr.getMeta(filesKey) as Change | undefined;
      const put = change?.put;
      const places = before.filter(({ id }) => id !== change?.remove && id !== put?.place.id).map((place) => {
        // What goes in at the same place goes after the pictures that are there by now.
        if (put && place.from <= put.place.to && place.to >= put.place.from) return { ...place, from: put.end, to: put.end, caret: null };
        return movePlace(place, tr.mapping);
      });
      return change?.add ? [...places, change.add] : places;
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

/**
 * A picture has its height only when it is loaded, and moves the cursor behind it down, maybe out of the window: that is
 * brought back, as long as the person has not gone on. By then the keyboard is in the note again, without which the
 * editor does not scroll.
 */
function showCursorWhenLoaded(view: EditorView, at: number, count: number): void {
  const { selection } = view.state;
  let left = count;
  const loaded = ({ target }: Event): void => {
    const isOver = view.isDestroyed || !view.state.selection.eq(selection);
    if (!isOver) {
      const isNew = Array.from({ length: count }, (_, i) => view.nodeDOM(at + i)).some((dom) => target instanceof Element && dom?.contains(target));
      if (!isNew) return;
      left--;
      view.dispatch(view.state.tr.scrollIntoView());
    }
    if (isOver || left === 0) view.dom.removeEventListener('load', loaded, { capture: true });
  };
  // It does not bubble.
  view.dom.addEventListener('load', loaded, { capture: true });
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
  // What is typed next goes in after them; not when the person has gone on to somewhere else.
  if (caret === selection.from) {
    if (!inTable) {
      // In a paragraph of its own. Never in the picture: the next letter would take its place.
      const next = tr.doc.nodeAt(end);
      if (!next || !isUnwritten(next)) tr.insert(end, schema.nodes.paragraph!.create());
    }
    tr.setSelection(TextSelection.create(tr.doc, inTable ? end : end + 1)).scrollIntoView();
  }
  tr.setMeta(filesKey, { put: { place, end } } satisfies Change);
  // Undone by itself, not together with what was typed before.
  view.dispatch(closeHistory(tr));
  if (caret === selection.from) showCursorWhenLoaded(view, at, nodes.length);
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

/** A place in the text that is kept while what goes there is on its way: it moves with the text round it. */
export interface HeldPlace {
  /** Holds the same place in another view, which comes in the place of this one with the same text. */
  moveTo(next: EditorView): HeldPlace;
  /** Its line, in the window. */
  rect(): { left: number; top: number; bottom: number };
  /** Puts the pictures in, or nothing when there are none. From then on, and once the pane is gone, it does nothing. */
  put(images: NoteImage[]): void;
}

function hold(view: EditorView, at: Omit<Place, 'id'>): HeldPlace {
  const id = Symbol();
  const change = (what: Change): void => view.dispatch(view.state.tr.setMeta(filesKey, what));
  const find = (): Place | undefined => filesKey.getState(view.state)!.find((place) => place.id === id);
  /** Where it was last. */
  let last: Place = { id, ...at };
  const now = (): Place => (last = find() ?? last);
  change({ add: last });
  return {
    moveTo: (next) => {
      const { from, caret } = now();
      const at = samePlace(view.state.doc, from, next.state.doc);
      return hold(next, placeAt(next.state, at, caret === view.state.selection.from ? next.state.selection.from : null));
    },
    rect: () => {
      const { from, caret } = now();
      return view.coordsAtPos(caret ?? from);
    },
    put: (images) => {
      if (view.isDestroyed || !find()) return;
      if (images.length > 0) putImages(view, images, now());
      else change({ remove: id });
    },
  };
}

/** Outside the paragraph from the start: so it moves on when others go in there before this one. */
function placeAt({ doc, schema }: EditorState, at: number, caret: number | null): Omit<Place, 'id'> {
  const from = isInTable(doc, at) ? at : outOfEdge(doc, at, schema.nodes['image-block']!);
  return { from, to: from, caret };
}

/** Holds the place where the cursor is, behind what is selected. */
export function holdPlace(view: EditorView): HeldPlace {
  const { selection } = view.state;
  const { $to } = selection;
  // A block of code is not cut in two.
  return hold(view, placeAt(view.state, $to.parent.type.spec.code ? $to.after() : $to.pos, selection.from));
}

/** Before crepe.create(). */
export function addPicturesWith(crepe: Crepe, addPictures: AddPictures): void {
  async function putFiles(view: EditorView, files: Pasted[], place: Omit<Place, 'id'>): Promise<void> {
    const held = hold(view, place);
    held.put(await addPictures(files));
  }

  crepe.editor.use(filesPlugin);
  crepe.editor.config((ctx) => {
    // The view's own handlers come before those of all plugins.
    ctx.update(editorViewOptionsCtx, (options) => ({
      ...options,
      handlePaste: (view, event) => {
        const files = pastedIn(event.clipboardData);
        const { from, to, ranges } = view.state.selection;
        // Of several cells, none is emptied.
        const place = from < to && ranges.length === 1 ? { from, to, caret: from } : placeAt(view.state, from, from);
        if (files.length > 0) void putFiles(view, files, place);
        return files.length > 0;
      },
      handleDrop: (view, event) => {
        // A picture that is moved in the note comes with a file of it.
        const files = view.dragging ? [] : [...event.dataTransfer?.files ?? []];
        if (files.length > 0) void putFiles(view, files, placeAt(view.state, dropPlace(view, event), null));
        return files.length > 0;
      },
    }));
  });
}
