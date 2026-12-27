// The menu of the right button on a text: which items it has. The list of files has one of its own (editor/tree.ts), and
// so has a drawing (editor/images.ts, editor/pictureGrid.ts).
import type { Key } from './i18n.ts';

/** Of what Chromium says of the click (Electron's ContextMenuParams), all that counts here. */
export interface TextClick {
  isEditable: boolean;
  /** What is selected where the click is; '' when the click is beside it. */
  selectionText: string;
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
}

export interface TextMenuItem { role: 'cut' | 'copy' | 'paste' | 'selectAll'; label: Key; enabled: boolean }

/** None: no menu is to be shown. A text that cannot be changed has one only when some of it is selected. */
export function textMenu({ isEditable, selectionText, editFlags }: TextClick): TextMenuItem[] {
  if (!isEditable && selectionText.trim() === '') return [];
  const change = (item: TextMenuItem): TextMenuItem[] => (isEditable ? [item] : []);
  return [
    ...change({ role: 'cut', label: 'menuCut', enabled: editFlags.canCut }),
    { role: 'copy', label: 'menuCopy', enabled: editFlags.canCopy },
    ...change({ role: 'paste', label: 'menuPaste', enabled: editFlags.canPaste }),
    { role: 'selectAll', label: 'menuSelectAll', enabled: editFlags.canSelectAll },
  ];
}
