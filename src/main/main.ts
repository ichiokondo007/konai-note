// The main process: puts its parts together, and starts the app with its window.
import { app, BrowserWindow, Menu, nativeTheme, session } from 'electron';
import type { WebContents } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { langOf, t, type Key, type Lang } from '../core/i18n.ts';
import { DEFAULTS } from '../core/settings.ts';
import { SMALLEST } from '../core/windowPlace.ts';
import { windowTitle } from '../core/windowTitle.ts';
import { askThrough } from './ask.ts';
import { allowPictures, answerPictures } from './asset.ts';
import { answerPage } from './calls.ts';
import { saveBeforeClosing } from './closing.ts';
import { createDialogs } from './dialogs.ts';
import { createIpc } from './ipc.ts';
import { buildMenu } from './menu.ts';
import { createGuard, sameAddress } from './network.ts';
import { createOpenedFolder } from './openedFolder.ts';
import { limitPermissions } from './permissions.ts';
import { cutOff, keepQuiet } from './quiet.ts';
import { openSettings, type SettingsFile } from './settingsFile.ts';
import { showTextMenu } from './textMenu.ts';
import { placeFor, rememberPlace } from './window.ts';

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
const say = (key: Key, vars?: Record<string, string>): string => t(settings.now.lang, key, vars);

/** There is one at most. */
const theWindow = (): BrowserWindow | undefined => BrowserWindow.getAllWindows()[0];
const dialogs = createDialogs(APP_NAME, theWindow, say);

/** To the page, when it is there. */
const tell = (channel: string, ...args: unknown[]): void => theWindow()?.webContents.send(channel, ...args);

const folder = createOpenedFolder({
  // This one is opened at the next start.
  onOpened: (root) => {
    showTitle(null);
    if (root !== null) settings.change({ lastRoot: root }).catch((cause: unknown) => console.error(cause));
  },
  onChanged: (paths) => tell('changed', paths),
  onFollowLost: () => tell('followLost'),
});
const showMenu = (lang: Lang): void => Menu.setApplicationMenu(buildMenu(lang, (action) => tell('menu', action), () => void dialogs.showAbout()));

/** What the title of the window says: file, or only the folder. */
function showTitle(file: string | null): void {
  theWindow()?.setTitle(windowTitle(APP_NAME, folder.name(), file));
}

answerPage({
  ipc, folder, dialogs, ask: askThrough(guard), say,
  settings: () => settings,
  onShowing: showTitle,
  onLanguage: showMenu,
  onChanged: (paths) => tell('changed', paths),
});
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
