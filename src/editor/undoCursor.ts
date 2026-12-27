// Where the cursor is after an undo or a redo.
//
// ProseMirror may put it in the first thing after what was undone, once it has been moved by hand or by an undo
// before. When that is a code block or a picture, the next letter would change the code, or take the picture's place,
// although neither was undone. The cursor then goes in the text beside the change.
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import type { Node } from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin, Selection, type Transaction } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';

/** The picture that is selected, or the code block the cursor is in, and the place before it. */
function riskyBlock(selection: Selection): { node: Node; at: number } | null {
  if (selection instanceof NodeSelection) return { node: selection.node, at: selection.from };
  const { $from } = selection;
  return $from.parent.type.spec.code ? { node: $from.parent, at: $from.before() } : null;
}

/** The end of what tr changed, in its document; -1 when nothing went in or out. */
function endOfChange(tr: Transaction): number {
  let end = -1;
  for (const map of tr.mapping.maps) {
    if (end >= 0) end = map.map(end);
    map.forEach((_from, _to, _start, newEnd) => { end = Math.max(end, newEnd); });
  }
  return end;
}

function textBeside(doc: Node, at: number): Selection | null {
  const next = doc.nodeAt(at);
  if (next?.isTextblock && !next.type.spec.code) return Selection.near(doc.resolve(at + 1));
  // Rather in the text before than after. Crepe always has a paragraph or a heading at the end.
  for (const dir of [-1, 1]) {
    let found = Selection.findFrom(doc.resolve(at), dir, true);
    while (found?.$from.parent.type.spec.code) {
      const { $from } = found;
      found = Selection.findFrom(doc.resolve(dir < 0 ? $from.before() : $from.after()), dir, true);
    }
    if (found) return found;
  }
  return null;
}

export const undoCursor = $prose(() => new Plugin({
  appendTransaction: (transactions, before, state) => {
    const step = transactions.find(isHistoryTransaction);
    const block = step && riskyBlock(state.selection);
    if (!block) return null;
    const end = endOfChange(step);
    // It was undone itself, or the cursor was there all the time.
    if (end < 0 || block.at < end || riskyBlock(before.selection)?.node === block.node) return null;
    const beside = textBeside(state.doc, end);
    return beside && state.tr.setSelection(beside).scrollIntoView();
  },
}));
