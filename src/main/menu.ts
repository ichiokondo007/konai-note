// The menu bar. What is in it is done by the page (core/api.ts: MenuAction) or by Electron (the roles).
import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { MenuAction } from '../core/api.ts';
import { t, type Key, type Lang } from '../core/i18n.ts';

/** onAction: what the page does itself. */
export function buildMenu(lang: Lang, onAction: (action: MenuAction) => void, onAbout: () => void): Menu {
  const ask = (action: MenuAction) => () => onAction(action);
  // For keys the page takes itself: here they are only shown.
  const shown = (accelerator: string): MenuItemConstructorOptions => ({ accelerator, registerAccelerator: false });
  const role = (key: Key, name: MenuItemConstructorOptions['role']): MenuItemConstructorOptions => ({ label: t(lang, key), role: name });
  return Menu.buildFromTemplate([
    {
      label: t(lang, 'menuFile'),
      submenu: [
        { label: t(lang, 'menuNewNote'), ...shown('CmdOrCtrl+N'), click: ask('newNote') },
        { label: t(lang, 'openFolderMenu'), accelerator: 'CmdOrCtrl+O', click: ask('openFolder') },
        { label: t(lang, 'menuSave'), ...shown('CmdOrCtrl+S'), click: ask('save') },
        { type: 'separator' },
        { label: t(lang, 'menuKonaiDraw'), click: ask('chooseKonaiDraw') },
        { type: 'separator' },
        role('menuQuit', 'quit'),
      ],
    },
    {
      label: t(lang, 'menuEdit'),
      submenu: [
        // Not the roles: they know the browser's history, and a note has its editor's own.
        { label: t(lang, 'menuUndo'), ...shown('CmdOrCtrl+Z'), click: ask('undo') },
        { label: t(lang, 'menuRedo'), ...shown('CmdOrCtrl+Shift+Z'), click: ask('redo') },
        { type: 'separator' },
        role('menuCut', 'cut'),
        role('menuCopy', 'copy'),
        role('menuPaste', 'paste'),
        role('menuSelectAll', 'selectAll'),
        { type: 'separator' },
        { label: t(lang, 'find'), ...shown('CmdOrCtrl+F'), click: ask('find') },
      ],
    },
    {
      label: t(lang, 'menuView'),
      submenu: [
        { label: t(lang, 'viewPreview'), click: ask('preview') },
        { label: t(lang, 'viewSource'), click: ask('source') },
        { label: t(lang, 'viewSplit'), click: ask('split') },
        { label: t(lang, 'nextView'), ...shown('CmdOrCtrl+/'), click: ask('nextView') },
        { type: 'separator' },
        { label: t(lang, 'toggleSide'), ...shown('CmdOrCtrl+Shift+L'), click: ask('toggleSide') },
        { type: 'separator' },
        { label: t(lang, 'textLarger'), ...shown('CmdOrCtrl+Plus'), click: ask('textLarger') },
        { label: t(lang, 'textSmaller'), ...shown('CmdOrCtrl+-'), click: ask('textSmaller') },
        { label: t(lang, 'textNormal'), ...shown('CmdOrCtrl+0'), click: ask('textNormal') },
      ],
    },
    {
      label: t(lang, 'menuHelp'),
      submenu: [{ label: t(lang, 'about'), click: () => onAbout() }],
    },
  ]);
}
