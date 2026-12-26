// The main process: the window, and what the page may ask for (window.konaiNote, see core/api.ts).
import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session, shell } from 'electron';
import type { IpcMainEvent, MenuItemConstructorOptions, MessageBoxOptions, OpenDialogOptions, WebContents } from 'electron';
import { statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import type { KonaiNoteApi, MenuAction, Opened } from '../core/api.ts';
import { langOf, t, type Key, type Lang } from '../core/i18n.ts';
import { mayFetch } from '../core/outsideImage.ts';
import { target } from './args.ts';
import type { Target } from './args.ts';
import { ask } from './ask.ts';
import { fetchImage } from './fetchImage.ts';
import * as projectFs from './projectFs.ts';
import { watch } from './watch.ts';

const APP_NAME = 'konai-note';
// Put in by scripts/build.mjs: the version of package.json, and the commit it was built from (`dev` when unknown).
declare const KONAI_NOTE_VERSION: string;
declare const KONAI_NOTE_COMMIT: string;
/** How long the page may take to save before the window closes; the person is asked then, */
const ANSWER_MS = 3000;
/** and again after this, when they go on waiting. */
const ANSWER_AGAIN_MS = 5000;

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

let stopWatching = (): void => {};
/** Tells the page the changes in the opened folder, and those of the one before no more. */
function followOpened(): void {
  stopWatching();
  stopWatching = current ? watch(current.root, (paths) => BrowserWindow.getAllWindows()[0]?.webContents.send('changed', paths)) : () => {};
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
function num(v: unknown): number {
  if (typeof v !== 'number') throw new TypeError('a number is expected');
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

/** Asks the person; false unless they press okLabel. */
async function confirm(message: string, okLabel: string): Promise<boolean> {
  // The smoke test: no one is there to answer.
  if (process.env.KONAI_NOTE_CONFIRM === 'yes') return true;
  const { response } = await showMessageBox({
    type: 'question',
    message,
    buttons: [okLabel, cancelLabel()],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

/** Which build this is, to say when something is wrong with it. */
async function showAbout(lang: Lang): Promise<void> {
  const detail = t(lang, 'aboutDetail', { version: KONAI_NOTE_VERSION, commit: KONAI_NOTE_COMMIT });
  await showMessageBox({ type: 'info', title: t(lang, 'about'), message: APP_NAME, detail, buttons: ['OK'], noLink: true });
}

/** The handlers of window.konaiNote, one for each method that asks something of this process. */
const handlers: { [K in Exclude<keyof KonaiNoteApi, 'pathOf' | 'onChanged' | 'onMenu' | 'onFlush'>]: (...args: unknown[]) => ReturnType<KonaiNoteApi[K]> } = {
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
    followOpened();
    return openedNow();
  },
  list: async (dir) => projectFs.list(openRoot(), str(dir)),
  read: async (rel, held) => projectFs.read(openRoot(), str(rel), held === undefined ? undefined : num(held)),
  write: async (rel, text) => projectFs.write(openRoot(), str(rel), str(text)),
  writeBytes: async (rel, data) => projectFs.writeBytes(openRoot(), str(rel), bytes(data)),
  createFile: async (rel, data) => projectFs.createFile(openRoot(), str(rel), bytes(data)),
  create: async (rel, dir) => projectFs.create(openRoot(), str(rel), bool(dir)),
  rename: async (from, to) => projectFs.rename(openRoot(), str(from), str(to)),
  trash: async (rel) => shell.trashItem(await projectFs.changeablePath(openRoot(), str(rel))),
  confirm: async (message, okLabel) => confirm(str(message), str(okLabel)),
  openWithOs: async (rel) => {
    // openPath does not reject: it gives the reason, or '' when it worked.
    const reason = await shell.openPath(await projectFs.openablePath(openRoot(), str(rel)));
    if (reason) throw new Error(reason);
  },
  revealInFolder: async (rel) => shell.showItemInFolder(await projectFs.existingPath(openRoot(), str(rel))),
  fetchImage: async (url) => fetchImage(str(url), ask),
  relativePath: async (absolute) => projectFs.relativePath(openRoot(), str(absolute)),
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
    const file = url.host === 'p' ? await projectFs.pictureFile(openRoot(), decodeURIComponent(url.pathname.slice(1))) : 'missing';
    if (file === 'missing') return notFound();
    if (file === 'notPicture') return new Response(null, { status: 403 });
    return await net.fetch(pathToFileURL(file).href);
  } catch {
    // No folder is open, a broken %xx, or a file that cannot be read.
    return notFound();
  }
}

/**
 * What goes to the network: only the main process asks (fetchImage), never the page, and never an address in the
 * person's own network. fetchImage has checked all this by then; here it holds for whatever else may ask one day.
 */
function guardNetwork(): void {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, ({ url, webContentsId }, answer) => {
    answer({ cancel: webContentsId !== undefined || !mayFetch(url) });
  });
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
        { label: t(lang, 'menuSave'), ...shown('CmdOrCtrl+S'), click: ask('save') },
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
      ],
    },
    {
      label: t(lang, 'menuHelp'),
      submenu: [{ label: t(lang, 'about'), click: () => void showAbout(lang) }],
    },
  ]);
}

let flushes = 0;
/** Has the page save what is not saved, and gives whether it could. Takes as long as the page does; stop: no longer. */
function flush(contents: WebContents): { answer: Promise<boolean>; stop(): void } {
  const id = ++flushes;
  let stop = (): void => {};
  const answer = new Promise<boolean>((resolve) => {
    // The answer to an earlier question, come too late, is not about what was typed since.
    const onFlushed = (_e: IpcMainEvent, answered: unknown, saved: unknown): void => { if (answered === id) resolve(saved === true); };
    ipcMain.on('flushed', onFlushed);
    stop = () => { ipcMain.removeListener('flushed', onFlushed); };
  });
  contents.send('flush', id);
  return { answer, stop };
}

/** Whether to close without the page's answer. The question goes away by itself when that comes. */
async function askWithoutAnswer(lang: Lang, answer: Promise<boolean>): Promise<boolean> {
  // The smoke test: no one is there to answer.
  if (process.env.KONAI_NOTE_CONFIRM === 'yes') return true;
  const answered = new AbortController();
  void answer.then(() => answered.abort());
  const { response } = await showMessageBox({
    type: 'question',
    message: t(lang, 'notAnswering'),
    buttons: [t(lang, 'keepWaiting'), t(lang, 'discardOk')],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal: answered.signal,
  });
  return response === 1;
}

/** Whether win may close: all is saved, or the person gives up what is not. */
async function mayClose(win: BrowserWindow): Promise<boolean> {
  const lang = langOf(app.getLocale());
  const { answer, stop } = flush(win.webContents);
  try {
    for (let wait = ANSWER_MS; ; wait = ANSWER_AGAIN_MS) {
      // What the page has not said is not known: it may be busy, with all saved or not.
      const saved = await Promise.race([answer, sleep(wait, null)]);
      if (saved !== null) return saved || await confirm(t(lang, 'discardQuestion'), t(lang, 'discardOk'));
      // It will never answer.
      if (win.isDestroyed() || win.webContents.isCrashed()) return true;
      if (await askWithoutAnswer(lang, answer)) return true;
    }
  } finally {
    stop();
  }
}

/** Saves before win closes, also when the app quits: that closes the window, and the app ends with its last one. */
function saveBeforeClosing(win: BrowserWindow): void {
  let state: 'open' | 'saving' | 'closing' = 'open';
  win.on('close', (e) => {
    if (state === 'closing' || win.webContents.isDestroyed() || win.webContents.isCrashed()) return;
    e.preventDefault();
    if (state === 'saving') return;
    state = 'saving';
    void (async () => {
      let go = false;
      try {
        go = await mayClose(win);
      } catch (cause) {
        console.error(cause);
      } finally {
        // Whatever went wrong, the next press on the close button is heard.
        state = go ? 'closing' : 'open';
      }
      if (go && !win.isDestroyed()) win.close();
    })();
  });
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
  saveBeforeClosing(win);
}

app.whenReady().then(() => {
  protocol.handle('konai-asset', asset);
  guardNetwork();
  // TODO(Task 9): from the settings.
  Menu.setApplicationMenu(buildMenu(langOf(app.getLocale())));
  // Before the page reads any file: a change after that must not go unheard.
  followOpened();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => app.quit());
