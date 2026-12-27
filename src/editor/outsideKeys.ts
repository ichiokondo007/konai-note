// Enter on a selected outside picture loads it, as a press does; on a picture that is there it does what it did. The
// arrow keys select a picture on their way by themselves, but for → before one in a line.
import { Mark } from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin, TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';

/**
 * Where the picture is that → comes to next, or null. The cursor of Crepe (prosemirror-virtual-cursor) takes one in a
 * line for the last letter of a text and steps over it, while ← selects it.
 */
function pictureAfter({ selection, storedMarks }: EditorState): number | null {
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const { $head } = selection;
  const { nodeBefore, nodeAfter } = $head;
  if (typeof nodeAfter?.attrs.src !== 'string') return null;
  // Bold or a link ends or begins here: → goes out of it or into it first.
  const isEdge = nodeBefore !== null && !Mark.sameSet(nodeBefore.marks, nodeAfter.marks);
  return isEdge && !Mark.sameSet(storedMarks ?? $head.marks(), nodeAfter.marks) ? null : $head.pos;
}

/**
 * The cursor goes behind the picture in a line that was loaded just now: selected, it would be replaced by what is typed
 * next. Not when the person has gone elsewhere meanwhile.
 */
function goBehind(view: EditorView, picture: NodeSelection): void {
  if (view.isDestroyed || !picture.node.isInline || !view.state.selection.eq(picture)) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, picture.to)));
}

/** press loads the picture that a note has written as src, and gives whether it is there then; null: it is not one to load. */
export function outsideKeys(press: (src: string) => Promise<boolean> | null) {
  /** The key that has loaded a picture is still down: it must not go on and put a paragraph after that. */
  let held = false;
  return $prose(() => new Plugin({
    props: {
      // Before the keys of the editor, whatever their order is.
      handleDOMEvents: {
        keydown: (view, e) => {
          if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
          if (e.key === 'ArrowRight') {
            const at = pictureAfter(view.state);
            if (at === null) return false;
            e.preventDefault();
            view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)).scrollIntoView());
            return true;
          }
          if (e.key !== 'Enter') return false;
          if (!e.repeat) {
            const { selection } = view.state;
            const picture = view.editable && selection instanceof NodeSelection && typeof selection.node.attrs.src === 'string' ? selection : null;
            const loaded = picture && press(picture.node.attrs.src);
            held = loaded !== null;
            void loaded?.then((there) => { if (there) goBehind(view, picture!); });
          }
          if (held) e.preventDefault();
          return held;
        },
      },
    },
  }));
}
