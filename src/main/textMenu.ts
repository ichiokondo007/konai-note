// Shows the menu of the right button on a text: the OS's own menu, with what Electron does by itself (roles).
import { Menu, type BrowserWindow } from 'electron';
import { textMenu } from '../core/contextMenu.ts';
import type { Key } from '../core/i18n.ts';

/** Where the page has its own menu (the list of files, a drawing) it keeps the event to itself, and nothing comes here. */
export function showTextMenu(win: BrowserWindow, say: (key: Key) => string): void {
  win.webContents.on('context-menu', (_e, params) => {
    const items = textMenu(params);
    if (items.length === 0) return;
    const menu = Menu.buildFromTemplate(items.map(({ role, label, enabled }) => ({ role, label: say(label), enabled })));
    const { menuSourceType: sourceType, x, y } = params;
    // By the key it opens where the cursor is; else, and by default, at the mouse.
    menu.popup({ window: win, sourceType, ...(sourceType === 'keyboard' ? { x, y } : {}) });
  });
}
