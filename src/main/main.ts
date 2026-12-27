// The main process: the window, and what the page may ask for (window.konaiNote, see core/api.ts).
import { app, BrowserWindow, clipboard, dialog, Menu, nativeTheme, net, protocol, session, shell } from 'electron';
import type { MenuItemConstructorOptions, MessageBoxOptions, OpenDialogOptions, WebContents } from 'electron';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import type { KonaiNoteApi, MenuAction, Opened } from '../core/api.ts';
import { langOf, t, type Key, type Lang } from '../core/i18n.ts';
import { checkSettings, DEFAULTS } from '../core/settings.ts';
import { shownName } from '../core/shownName.ts';
import { SMALLEST } from '../core/windowPlace.ts';
import { windowTitle } from '../core/windowTitle.ts';
import { needsFullPath, target, typedIn } from './args.ts';
import type { Target } from './args.ts';
import { askThrough } from './ask.ts';
import { fetchImage } from './fetchImage.ts';
import { createIpc } from './ipc.ts';
import { createLeftovers } from './leftovers.ts';
import { createGuard, sameAddress } from './network.ts';
import { onDisk } from './onDisk.ts';
import { limitPermissions } from './permissions.ts';
import * as projectFs from './projectFs.ts';
import { isSandboxed } from './protection.ts';
import { cutOff, keepQuiet } from './quiet.ts';
import { openSettings, type SettingsFile } from './settingsFile.ts';
import { showTextMenu } from './textMenu.ts';
import { watch } from './watch.ts';
import { placeFor, rememberPlace } from './window.ts';
import { writableDir } from './writableDir.ts';
import { orWhyNot } from './writeFailure.ts';

const APP_NAME = 'konai-note';
// Put in by scripts/build.mjs: the version of package.json, and the commit it was built from (`dev` when unknown).
declare const KONAI_NOTE_VERSION: string;
declare const KONAI_NOTE_COMMIT: string;
/** How long the page may take to save before the window closes; the person is asked then, */
const ANSWER_MS = 3000;
/** and again after this, when they go on waiting. */
const ANSWER_AGAIN_MS = 5000;

/** From when the app is ready: before that, the language of the OS is not known. */
let settings: SettingsFile;
const page = pathToFileURL(path.join(__dirname, '..', 'src', 'index.html')).href;
/** All that may be loaded: the page is made of these files (src/index.html). */
const guard = createGuard([page, ...['app.css', 'app.js'].map((name) => pathToFileURL(path.join(__dirname, name)).href)]);
keepQuiet(guard);
const isPage = (url: string): boolean => sameAddress(url, page);
app.on('session-created', (session) => limitPermissions(session, isPage));
/** Those of the app's own window. */
const own = new WeakSet<WebContents>();
const ipc = createIpc((contents) => own.has(contents), isPage);
const ask = askThrough(guard);
const say = (key: Key, vars?: Record<string, string>): string => t(settings.now.lang, key, vars);

const typedAt = typedIn(process.env, process.execPath, process.cwd(), realPath);
/**
 * The opened folder, and the file named on the command line. Only the command line, the folder dialog and what these
 * have opened the last time set it.
 */
let current: Target | null = target(launchArgs(), typedAt, statKind, homedir(), realPath, (p) => onDisk(p, (dir) => readdirSync(dir), process.platform));

/** The folder chosen in the dialog, until the page has closed what it has open and asks for it (openPicked). */
let picked: string | null = null;

/** The command line without the program, its flags and (when started as `electron <app>`) the app. */
function launchArgs(): string[] {
  return process.argv.slice(1).filter((arg) => !arg.startsWith('-')).slice(process.defaultApp ? 1 : 0);
}

/** Windows has short names (`RUNNER~1`) for the same folder as well. */
function realPath(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
}

function statKind(p: string): 'dir' | 'file' | null {
  try {
    const stat = statSync(p);
    return stat.isDirectory() ? 'dir' : stat.isFile() ? 'file' : null;
  } catch {
    return null;
  }
}

/** The root of a drive has no name of its own. */
const nameOf = (root: string): string => path.basename(root) || root;

function openedNow(): Opened {
  const sandboxed = isSandboxed((name) => app.commandLine.hasSwitch(name));
  if (!current) {
    const fullPathNeeded = needsFullPath(launchArgs(), typedAt);
    return { root: null, rootName: '', file: null, fullPathNeeded, notFound: fullPathNeeded ? null : launchArgs()[0] ?? null, sandboxed };
  }
  return { root: current.root, rootName: nameOf(current.root), file: current.file, fullPathNeeded: false, notFound: null, sandboxed };
}

function openRoot(): string {
  if (!current) throw new Error('no folder is open');
  return current.root;
}

/** To the page, when it is there. */
const tell = (channel: string, ...args: unknown[]): void => BrowserWindow.getAllWindows()[0]?.webContents.send(channel, ...args);

const clearLeftovers = createLeftovers({
  trash: (abs) => shell.trashItem(abs),
  // The watcher says nothing of these names.
  onGone: (paths) => tell('changed', paths),
});

let stopWatching = (): void => {};
/**
 * Tells the page the changes in the opened folder; false when that does not work. Only when the page asks for it, which
 * it does when all is shown: on Linux it goes through all the folders, and nothing else is done here meanwhile.
 */
function follow(): boolean {
  stopWatching();
  let followed = true;
  stopWatching = watch(openRoot(), (paths) => tell('changed', paths), () => {
    followed = false;
    tell('followLost');
  });
  return followed;
}

/** What the title of the window says: file, or only the folder. */
function showTitle(file: string | null): void {
  BrowserWindow.getAllWindows()[0]?.setTitle(windowTitle(APP_NAME, current && nameOf(current.root), file));
}

/** The opened folder is another one: no more is told of the one before, and this one is opened at the next start. */
function openedFolder(): void {
  stopWatching();
  stopWatching = () => {};
  showTitle(null);
  if (current) settings.change({ lastRoot: current.root }).catch((cause: unknown) => console.error(cause));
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

// The dialogs belong to the window when there is one.
function showOpenDialog(options: OpenDialogOptions) {
  const win = BrowserWindow.getAllWindows()[0];
  return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options);
}
function showMessageBox(options: MessageBoxOptions) {
  const win = BrowserWindow.getAllWindows()[0];
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

let answersYes = (): boolean => false;
// The smoke test: no one is there to answer. Not in the app that ships (scripts/bundles.mjs).
KONAI_NOTE_DEBUG: answersYes = () => process.env.KONAI_NOTE_CONFIRM === 'yes';

/** Asks the person; false unless they press okLabel. */
async function confirm(message: string, okLabel: string): Promise<boolean> {
  if (answersYes()) return true;
  const { response } = await showMessageBox({
    type: 'question',
    message,
    buttons: [okLabel, say('cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

/** Which build this is, to say when something is wrong with it. */
async function showAbout(): Promise<void> {
  const detail = say('aboutDetail', { version: KONAI_NOTE_VERSION, commit: KONAI_NOTE_COMMIT });
  await showMessageBox({ type: 'info', title: say('about'), message: APP_NAME, detail, buttons: [say('ok')], noLink: true });
}

/** The handlers of window.konaiNote, one for each method that asks something of this process. */
const handlers: { [K in Exclude<keyof KonaiNoteApi<never>, 'pathOf' | 'onChanged' | 'onFollowLost' | 'onMenu' | 'onFlush'>]: (...args: unknown[]) => ReturnType<KonaiNoteApi<never>[K]> } = {
  settings: async () => settings.now,
  saveSettings: async (value) => {
    const before = settings.now;
    const saved = settings.change({ ...checkSettings(value, before), lastRoot: before.lastRoot, window: before.window });
    const { lang, theme } = settings.now;
    if (lang !== before.lang) Menu.setApplicationMenu(buildMenu(lang));
    nativeTheme.themeSource = theme;
    await saved;
  },
  opened: async () => openedNow(),
  showing: async (file) => showTitle(file === null ? null : str(file)),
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
    openedFolder();
    return openedNow();
  },
  follow: async () => follow(),
  list: async (dir) => {
    const root = openRoot();
    const entries = await projectFs.list(root, str(dir));
    // Not before the list is on its way.
    setImmediate(() => void clearLeftovers(root, entries));
    return entries;
  },
  read: async (rel, held) => projectFs.read(openRoot(), str(rel), held === undefined ? undefined : num(held)),
  write: async (rel, text) => orWhyNot(projectFs.write(openRoot(), str(rel), str(text)).then(() => null)),
  writeBytes: async (rel, data) => orWhyNot(projectFs.writeBytes(openRoot(), str(rel), bytes(data)).then(() => null)),
  createFile: async (rel, data) => orWhyNot(projectFs.createFile(openRoot(), str(rel), bytes(data))),
  writableDir: async (dir) => writableDir(openRoot(), str(dir)),
  copyText: async (text) => clipboard.writeText(str(text)),
  create: async (rel, dir) => projectFs.create(openRoot(), str(rel), bool(dir)),
  // Both questions are asked here, whatever the page has asked before: no call of it does this without the person.
  rename: async (from, to) => projectFs.rename(openRoot(), str(from), str(to), (a, b) => confirm(say('renameConfirm', { from: shownName(a), to: shownName(b) }), say('renameOk'))),
  trash: async (rel) => {
    const file = await projectFs.changeablePath(openRoot(), str(rel));
    const still = projectFs.holding(file);
    if (!await confirm(say('trashConfirm', { name: shownName(path.basename(file)) }), say('trashOk'))) return false;
    still();
    await shell.trashItem(file);
    return true;
  },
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
  ipc.handle(name, handler);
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

function buildMenu(lang: Lang): Menu {
  const ask = (action: MenuAction) => () => BrowserWindow.getAllWindows()[0]?.webContents.send('menu', action);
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
      submenu: [{ label: t(lang, 'about'), click: () => void showAbout() }],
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
    stop = ipc.on('flushed', (answered, saved) => { if (answered === id) resolve(saved === true); });
  });
  contents.send('flush', id);
  return { answer, stop };
}

/** Whether to close without the page's answer. The question goes away by itself when that comes. */
async function askWithoutAnswer(answer: Promise<boolean>): Promise<boolean> {
  if (answersYes()) return true;
  const answered = new AbortController();
  void answer.then(() => answered.abort());
  const { response } = await showMessageBox({
    type: 'question',
    message: say('notAnswering'),
    buttons: [say('keepWaiting'), say('discardOk')],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal: answered.signal,
  });
  return response === 1;
}

/** Whether win may close: all is saved, or the person gives up what is not. */
async function mayClose(win: BrowserWindow): Promise<boolean> {
  // One that was just changed.
  await Promise.race([settings.settled(), sleep(ANSWER_MS)]);
  const { answer, stop } = flush(win.webContents);
  try {
    for (let wait = ANSWER_MS; ; wait = ANSWER_AGAIN_MS) {
      // What the page has not said is not known: it may be busy, with all saved or not.
      const saved = await Promise.race([answer, sleep(wait, null)]);
      if (saved !== null) return saved || await confirm(say('discardQuestion'), say('discardOk'));
      // It will never answer.
      if (win.isDestroyed() || win.webContents.isCrashed()) return true;
      if (await askWithoutAnswer(answer)) return true;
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

/** The background of the note in both themes (editor/theme.css): what is seen before the page is there. */
const backgroundColor = (): string => (nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff');

function createWindow(): void {
  const { window: saved } = settings.now;
  const win = new BrowserWindow({
    ...placeFor(saved),
    minWidth: SMALLEST.width,
    minHeight: SMALLEST.height,
    title: windowTitle(APP_NAME, current && nameOf(current.root), null),
    backgroundColor: backgroundColor(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // See quiet.ts.
      spellcheck: false,
    },
  });
  if (saved?.maximized) win.maximize();
  own.add(win.webContents);
  win.loadURL(page);
  // This app never navigates away from its own page or opens other windows.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('page-title-updated', (e) => e.preventDefault());
  showTextMenu(win, say);
  // Before saveBeforeClosing: that waits until the settings are written.
  rememberPlace(win, saved, (place) => { settings.change({ window: place }).catch((cause: unknown) => console.error(cause)); });
  saveBeforeClosing(win);
}

app.whenReady().then(async () => {
  protocol.handle('konai-asset', asset);
  settings = openSettings(path.join(app.getPath('userData'), 'settings.json'), { ...DEFAULTS, lang: langOf(app.getLocale()) });
  const { lang, theme, lastRoot } = settings.now;
  // The page has its colours by this as well (prefers-color-scheme): from its first moment, nothing has to tell it.
  nativeTheme.themeSource = theme;
  nativeTheme.on('updated', () => { for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(backgroundColor()); });
  Menu.setApplicationMenu(buildMenu(lang));
  if (launchArgs().length === 0 && lastRoot !== null && statKind(lastRoot) === 'dir') current = { root: lastRoot, file: null };
  openedFolder();
  await cutOff(session.defaultSession);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => app.quit());
