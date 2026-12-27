// Tab in the last cell of a table: a new row, with the cursor in its first cell. From the other cells, Crepe's own key
// goes to the next one.
import { commandsCtx } from '@milkdown/kit/core';
import { addRowAfterCommand } from '@milkdown/kit/preset/gfm';
import { type Command, TextSelection } from '@milkdown/kit/prose/state';
import { isInTable, selectedRect, TableMap } from '@milkdown/kit/prose/tables';
import { $shortcut } from '@milkdown/kit/utils';

/** After Crepe's key for the next cell (100), which passes on only when there is none; before the one that types spaces (50). */
const PRIORITY = 90;

export const tableTab = $shortcut((ctx) => {
  const addRow: Command = (state, dispatch) => {
    if (!isInTable(state)) return false;
    const { bottom, tableStart } = selectedRect(state);
    // The row and the cursor in one step, so that one undo takes back both.
    return ctx.get(commandsCtx).get(addRowAfterCommand.key)()(state, dispatch && ((tr) => {
      const table = tr.doc.nodeAt(tableStart - 1)!;
      const cell = tableStart + TableMap.get(table).positionAt(bottom, 0, table);
      dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(cell + 1))).scrollIntoView());
    }));
  };
  return { AddRowByTab: { key: 'Tab', priority: PRIORITY, onRun: () => addRow } };
});
