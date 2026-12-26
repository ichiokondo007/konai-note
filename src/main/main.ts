// The main process: the window, and what the page may ask for (window.konaiNote, see core/api.ts).
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell } from 'electron';
import type { MenuItemConstructorOptions, MessageBoxOptions, OpenDialogOptions } from 'electron';
import { statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { KonaiNoteApi, MenuAction, Opened } from '../core/api.ts';
import { langOf, t, type Key, type Lang } from '../core/i18n.ts';
import { fileKind } from '../core/paths.ts';
import { target } from './args.ts';
import type { Target } from './args.ts';
import * as projectFs from './projectFs.ts';

const APP_NAME = 'konai-note';

/** The opened folder, and the file named on the command line. Only the command line and the folder dialog set it. */
let current: Target | null = target(launchArgs(), process.env.OWD ?? process.cwd(), statKind);

/** The folder chosen in the dialog, until the page has closed what it has open and asks for it (openPicked). */
let picked: string | null = null;

/** The command line without the program, its flags and (when started as `electron <app>`) the app. */
function launchArgs(): string[] {
  return process.argv.slice(1).filter((arg) => !arg.startsWith('-')).slice(process.defaultApp ? 1 : 0);
}

function statKind(p: string): 'dir' | 'file' | null {
  try {
    const stat = statSync(p);
    return stat.isDirectory() ? 'dir' : stat.isFile() ? 'file' : null;
  } catch {
    return null;
  }
}

function openedNow(): Opened {
  if (!current) return { root: null, rootName: '', file: null };
  // The root of a drive has no name of its own.
  return { root: current.root, rootName: path.basename(current.root) || current.root, file: current.file };
}

function openRoot(): string {
  if (!current) throw new Error('no folder is open');
  return current.root;
}

// What the page sends is checked here before use.
function str(v: unknown): string {
  if (typeof v !== 'string') throw new TypeError('a string is expected');
  return v;
}
function bool(v: unknown): boolean {
  if (typeof v !== 'boolean') throw new TypeError('a boolean is expected');
  return v;
}
function bytes(v: unknown): Uint8Array {
  if (!(v instanceof Uint8Array)) throw new TypeError('bytes are expected');
  return v;
}

// TODO(Task 9): from the table of texts (core/i18n.ts).
const cancelLabel = (): string => (app.getLocale().startsWith('ja') ? 'キャンセル' : 'Cancel');

// The dialogs belong to the window when there is one.
function showOpenDialog(options: OpenDialogOptions) {
  const win = BrowserWindow.getAllWindows()[0];
  return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options);
}
function showMessageBox(options: MessageBoxOptions) {
  const win = BrowserWindow.getAllWindows()[0];
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

/** The handlers of window.konaiNote, one for each method that asks something of this process. */
const handlers: { [K in Exclude<keyof KonaiNoteApi, 'onChanged' | 'onMenu'>]: (...args: unknown[]) => ReturnType<KonaiNoteApi[K]> } = {
  opened: async () => openedNow(),
  pickFolder: async () => {
    const { canceled, filePaths } = await showOpenDialog({ properties: ['openDirectory'] });
    if (canceled || !filePaths[0]) return false;
    picked = filePaths[0];
    return true;
  },
  openPicked: async () => {
    if (picked === null) throw new Error('no folder was picked');
    current = { root: picked, file: null };
    picked = null;
    return openedNow();
  },
  list: async (dir) => projectFs.list(openRoot(), str(dir)),
  read: async (rel) => projectFs.read(openRoot(), str(rel)),
  write: async (rel, text) => projectFs.write(openRoot(), str(rel), str(text)),
  writeBytes: async (rel, data) => projectFs.writeBytes(openRoot(), str(rel), bytes(data)),
  create: async (rel, dir) => projectFs.create(openRoot(), str(rel), bool(dir)),
  rename: async (from, to) => projectFs.rename(openRoot(), str(from), str(to)),
  trash: async (rel) => shell.trashItem(await projectFs.changeablePath(openRoot(), str(rel))),
  confirm: async (message, okLabel) => {
    // The smoke test: no one is there to answer.
    if (process.env.KONAI_NOTE_CONFIRM === 'yes') return true;
    const { response } = await showMessageBox({
      type: 'question',
      message: str(message),
      buttons: [str(okLabel), cancelLabel()],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    return response === 0;
  },
  openWithOs: async (rel) => {
    // openPath does not reject: it gives the reason, or '' when it worked.
    const reason = await shell.openPath(await projectFs.entryPath(openRoot(), str(rel)));
    if (reason) throw new Error(reason);
  },
};
for (const [name, handler] of Object.entries(handlers)) {
  ipcMain.handle(name, (_e, ...args: unknown[]) => handler(...args));
}

// The pictures of the opened folder, for <img>: konai-asset://p/<path>, each part of the path percent-encoded.
protocol.registerSchemesAsPrivileged([{ scheme: 'konai-asset', privileges: { standard: true, secure: true } }]);

async function asset(request: Request): Promise<Response> {
  const notFound = () => new Response(null, { status: 404 });
  try {
    const url = new URL(request.url);
    const abs = url.host === 'p' ? await projectFs.inside(openRoot(), decodeURIComponent(url.pathname.slice(1))) : null;
    if (abs === null) return notFound();
    if (fileKind(abs) !== 'image') return new Response(null, { status: 403 });
    return statKind(abs) === 'file' ? await net.fetch(pathToFileURL(abs).href) : notFound();
  } catch {
    // No folder is open, a broken %xx, or a file that cannot be read.
    return notFound();
  }
}

function buildMenu(lang: Lang): Menu {
  const ask = (action: MenuAction) => () => BrowserWindow.getAllWindows()[0]?.webContents.send('menu', action);
  // For keys the page takes itself: here they are only shown.
  const shown = (accelerator: string): MenuItemConstructorOptions => ({ accelerator, registerAccelerator: false });
  const role = (key: Key, name: MenuItemConstructorOptions['role']): MenuItemConstructorOptions => ({ label: t(lang, key), role: name });
  return Menu.buildFromTemplate([
    {
      label: t(lang, 'menuFile'),
      submenu: [
        { label: t(lang, 'openFolderMenu'), accelerator: 'CmdOrCtrl+O', click: ask('openFolder') },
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
      ],
    },
    {
      label: t(lang, 'menuView'),
      submenu: [{ label: t(lang, 'toggleSide'), ...shown('CmdOrCtrl+Shift+L'), click: ask('toggleSide') }],
    },
  ]);
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    title: APP_NAME,
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  // This app never navigates away from its own page or opens other windows.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('page-title-updated', (e) => e.preventDefault());
}

app.whenReady().then(() => {
  protocol.handle('konai-asset', asset);
  // TODO(Task 9): from the settings.
  Menu.setApplicationMenu(buildMenu(langOf(app.getLocale())));
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => app.quit());
