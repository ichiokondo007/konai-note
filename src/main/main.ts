// The main process: the window, and what the page may ask for (window.konaiNote, see core/api.ts).
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type { MessageBoxOptions, OpenDialogOptions } from 'electron';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { KonaiNoteApi, Opened } from '../core/api.ts';
import { target } from './args.ts';
import type { Target } from './args.ts';
import * as projectFs from './projectFs.ts';

const APP_NAME = 'konai-note';

/** The opened folder, and the file named on the command line. Only the command line and the folder dialog set it. */
let current: Target | null = target(launchArgs(), process.env.OWD ?? process.cwd(), statKind);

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
const handlers: { [K in Exclude<keyof KonaiNoteApi, 'onChanged'>]: (...args: unknown[]) => ReturnType<KonaiNoteApi[K]> } = {
  opened: async () => openedNow(),
  pickFolder: async () => {
    const { canceled, filePaths } = await showOpenDialog({ properties: ['openDirectory'] });
    if (canceled || !filePaths[0]) return null;
    current = { root: filePaths[0], file: null };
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
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => app.quit());
