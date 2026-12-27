// The main process: the window, and what the page may ask for (window.konaiNote, see core/api.ts).
import { app, BrowserWindow, clipboard, Menu, nativeTheme, session, shell } from 'electron';
import type { WebContents } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { KonaiNoteApi } from '../core/api.ts';
import { langOf, t, type Key, type Lang } from '../core/i18n.ts';
import { checkSettings, DEFAULTS } from '../core/settings.ts';
import { shownName } from '../core/shownName.ts';
import { SMALLEST } from '../core/windowPlace.ts';
import { windowTitle } from '../core/windowTitle.ts';
import { askThrough } from './ask.ts';
import { allowPictures, answerPictures } from './asset.ts';
import { saveBeforeClosing } from './closing.ts';
import { createDialogs } from './dialogs.ts';
import { fetchImage } from './fetchImage.ts';
import { createIpc } from './ipc.ts';
import { createLeftovers } from './leftovers.ts';
import { buildMenu } from './menu.ts';
import { createGuard, sameAddress } from './network.ts';
import { createOpenedFolder } from './openedFolder.ts';
import { limitPermissions } from './permissions.ts';
import * as projectFs from './projectFs.ts';
import { cutOff, keepQuiet } from './quiet.ts';
import { openSettings, type SettingsFile } from './settingsFile.ts';
import { showTextMenu } from './textMenu.ts';
import { placeFor, rememberPlace } from './window.ts';
import { writableDir } from './writableDir.ts';
import { orWhyNot } from './writeFailure.ts';

const APP_NAME = 'konai-note';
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

/** There is one at most. */
const theWindow = (): BrowserWindow | undefined => BrowserWindow.getAllWindows()[0];
const dialogs = createDialogs(APP_NAME, theWindow, say);

/** To the page, when it is there. */
const tell = (channel: string, ...args: unknown[]): void => theWindow()?.webContents.send(channel, ...args);

const clearLeftovers = createLeftovers({
  trash: (abs) => shell.trashItem(abs),
  // The watcher says nothing of these names.
  onGone: (paths) => tell('changed', paths),
});

const folder = createOpenedFolder({
  // This one is opened at the next start.
  onOpened: (root) => {
    showTitle(null);
    if (root !== null) settings.change({ lastRoot: root }).catch((cause: unknown) => console.error(cause));
  },
  onChanged: (paths) => tell('changed', paths),
  onFollowLost: () => tell('followLost'),
});
/** The folder chosen in the dialog, until the page has closed what it has open and asks for it (openPicked). */
let picked: string | null = null;

const showMenu = (lang: Lang): void => Menu.setApplicationMenu(buildMenu(lang, (action) => tell('menu', action), () => void dialogs.showAbout()));

/** What the title of the window says: file, or only the folder. */
function showTitle(file: string | null): void {
  theWindow()?.setTitle(windowTitle(APP_NAME, folder.name(), file));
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

/** The handlers of window.konaiNote, one for each method that asks something of this process. */
const handlers: { [K in Exclude<keyof KonaiNoteApi<never>, 'pathOf' | 'onChanged' | 'onFollowLost' | 'onMenu' | 'onFlush'>]: (...args: unknown[]) => ReturnType<KonaiNoteApi<never>[K]> } = {
  settings: async () => settings.now,
  saveSettings: async (value) => {
    const before = settings.now;
    const saved = settings.change({ ...checkSettings(value, before), lastRoot: before.lastRoot, window: before.window });
    const { lang, theme } = settings.now;
    if (lang !== before.lang) showMenu(lang);
    nativeTheme.themeSource = theme;
    await saved;
  },
  opened: async () => folder.now(),
  showing: async (file) => showTitle(file === null ? null : str(file)),
  pickFolder: async () => {
    const chosen = await dialogs.chooseFolder();
    if (chosen === null) return false;
    picked = chosen;
    return true;
  },
  openPicked: async () => {
    if (picked === null) throw new Error('no folder was picked');
    const root = picked;
    picked = null;
    folder.open(root);
    return folder.now();
  },
  follow: async () => folder.follow(),
  list: async (dir) => {
    const root = folder.root();
    const entries = await projectFs.list(root, str(dir));
    // Not before the list is on its way.
    setImmediate(() => void clearLeftovers(root, entries));
    return entries;
  },
  read: async (rel, held) => projectFs.read(folder.root(), str(rel), held === undefined ? undefined : num(held)),
  write: async (rel, text) => orWhyNot(projectFs.write(folder.root(), str(rel), str(text)).then(() => null)),
  writeBytes: async (rel, data) => orWhyNot(projectFs.writeBytes(folder.root(), str(rel), bytes(data)).then(() => null)),
  createFile: async (rel, data) => orWhyNot(projectFs.createFile(folder.root(), str(rel), bytes(data))),
  writableDir: async (dir) => writableDir(folder.root(), str(dir)),
  copyText: async (text) => clipboard.writeText(str(text)),
  create: async (rel, dir) => projectFs.create(folder.root(), str(rel), bool(dir)),
  // Both questions are asked here, whatever the page has asked before: no call of it does this without the person.
  rename: async (from, to) => projectFs.rename(folder.root(), str(from), str(to), (a, b) => dialogs.confirm(say('renameConfirm', { from: shownName(a), to: shownName(b) }), say('renameOk'))),
  trash: async (rel) => {
    const file = await projectFs.changeablePath(folder.root(), str(rel));
    const still = projectFs.holding(file);
    if (!await dialogs.confirm(say('trashConfirm', { name: shownName(path.basename(file)) }), say('trashOk'))) return false;
    still();
    await shell.trashItem(file);
    return true;
  },
  confirm: async (message, okLabel) => dialogs.confirm(str(message), str(okLabel)),
  openWithOs: async (rel) => {
    // openPath does not reject: it gives the reason, or '' when it worked.
    const reason = await shell.openPath(await projectFs.openablePath(folder.root(), str(rel)));
    if (reason) throw new Error(reason);
  },
  revealInFolder: async (rel) => shell.showItemInFolder(await projectFs.existingPath(folder.root(), str(rel))),
  fetchImage: async (url) => fetchImage(str(url), ask),
  relativePath: async (absolute) => projectFs.relativePath(folder.root(), str(absolute)),
};
for (const [name, handler] of Object.entries(handlers)) {
  ipc.handle(name, handler);
}

allowPictures();

/** The background of the note in both themes (editor/theme.css): what is seen before the page is there. */
const backgroundColor = (): string => (nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff');

function createWindow(): void {
  const { window: saved } = settings.now;
  const win = new BrowserWindow({
    ...placeFor(saved),
    minWidth: SMALLEST.width,
    minHeight: SMALLEST.height,
    title: windowTitle(APP_NAME, folder.name(), null),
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
  saveBeforeClosing(win, { ipc, dialogs, say, settled: () => settings.settled() });
}

app.whenReady().then(async () => {
  answerPictures(folder.root);
  settings = openSettings(path.join(app.getPath('userData'), 'settings.json'), { ...DEFAULTS, lang: langOf(app.getLocale()) });
  const { lang, theme, lastRoot } = settings.now;
  // The page has its colours by this as well (prefers-color-scheme): from its first moment, nothing has to tell it.
  nativeTheme.themeSource = theme;
  nativeTheme.on('updated', () => { for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(backgroundColor()); });
  showMenu(lang);
  folder.start(lastRoot);
  await cutOff(session.defaultSession);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => app.quit());
