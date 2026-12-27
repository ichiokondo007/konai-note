import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textMenu } from '../../src/core/contextMenu.ts';

const flags = (on: boolean) => ({ canCut: on, canCopy: on, canPaste: on, canSelectAll: on });
const shown = (isEditable: boolean, selectionText: string, editFlags = flags(true)) => textMenu({ isEditable, selectionText, editFlags }).map(({ role, enabled }) => `${role}${enabled ? '' : ' (off)'}`);

test('textMenu: in a text that can be changed, everything; what cannot be done now is off', () => {
  assert.deepEqual(shown(true, 'a'), ['cut', 'copy', 'paste', 'selectAll']);
  assert.deepEqual(shown(true, '', { ...flags(false), canPaste: true, canSelectAll: true }), ['cut (off)', 'copy (off)', 'paste', 'selectAll']);
});
test('textMenu: in one that cannot, only on what is selected, and nothing that would change it', () => {
  assert.deepEqual(shown(false, 'a'), ['copy', 'selectAll']);
  assert.deepEqual(shown(false, ''), []);
  assert.deepEqual(shown(false, ' \n'), []);
});
test('textMenu: the texts are those of the menu bar', () => {
  assert.deepEqual(textMenu({ isEditable: true, selectionText: '', editFlags: flags(true) }).map(({ label }) => label), ['menuCut', 'menuCopy', 'menuPaste', 'menuSelectAll']);
});
