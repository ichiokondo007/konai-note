// Files pasted into the preview or dropped on it become pictures there. Crepe has a way of its own for this, which is
// not used: a drop does not reach it (its drop indicator takes that), it asks for all files at once, and it gives a
// picture no name.
import type { Crepe } from '@milkdown/crepe';
import { editorViewOptionsCtx } from '@milkdown/kit/core';
import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import type { NoteImage } from '../core/imageName.ts';
import { filesOf } from './files.ts';

/** Gives the pictures to put in for files, once they are where they belong. */
export type TakeFiles = (files: Iterable<File>) => Promise<NoteImage[]>;

/** Where the files that are being saved will go; it moves with the text round it. */
interface Place { id: symbol; at: number }
const placesKey = new PluginKey<Place[]>('konaiNoteFiles');

const places = $prose(() => new Plugin<Place[]>({
  key: placesKey,
  state: {
    init: () => [],
    apply: (tr, before) => {
      const change = tr.getMeta(placesKey) as { add?: Place; remove?: symbol } | undefined;
      const kept = before.filter(({ id }) => id !== change?.remove).map(({ id, at }) => ({ id, at: tr.mapping.map(at) }));
      return change?.add ? [...kept, change.add] : kept;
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

function putImages(view: EditorView, images: NoteImage[], at: number): void {
  const { doc, schema, selection, tr } = view.state;
  // A cell of a table has room for a picture in its text only.
  const inTable = isInTable(doc, at);
  const type = schema.nodes[inTable ? 'image' : 'image-block']!;
  const to = inTable ? at : outOfEdge(doc, at, type);
  tr.replaceWith(to, to, images.map(({ name, link }) => type.create({ src: link, alt: name })));
  // What comes next goes in after them; not when the person has gone on to somewhere else.
  if (selection.from === at) tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(to)))).scrollIntoView();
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
  async function take(view: EditorView, files: File[], at: number): Promise<void> {
    const id = Symbol();
    view.dispatch(view.state.tr.setMeta(placesKey, { add: { id, at } }));
    const images = await takeFiles(files);
    if (view.isDestroyed) return;
    const place = placesKey.getState(view.state)!.find((p) => p.id === id)!;
    view.dispatch(view.state.tr.setMeta(placesKey, { remove: id }));
    if (images.length > 0) putImages(view, images, place.at);
  }
  crepe.editor.use(places);
  crepe.editor.config((ctx) => {
    // The view's own handlers come before those of all plugins.
    ctx.update(editorViewOptionsCtx, (options) => ({
      ...options,
      handlePaste: (view, event) => {
        const files = filesOf(event.clipboardData);
        if (files.length > 0) void take(view, files, view.state.selection.from);
        return files.length > 0;
      },
      handleDrop: (view, event) => {
        // A picture that is moved in the note comes with a file of it.
        const files = view.dragging ? [] : [...event.dataTransfer?.files ?? []];
        if (files.length > 0) void take(view, files, dropPlace(view, event));
        return files.length > 0;
      },
    }));
  });
}
