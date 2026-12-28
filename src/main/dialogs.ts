// What this process asks and tells the person, in the OS's own dialogs. They belong to the window when there is one.
import { dialog, type BrowserWindow, type MessageBoxOptions, type OpenDialogOptions } from 'electron';
import type { Key } from '../core/i18n.ts';

// Put in by scripts/build.mjs: the version of package.json, and the commit it was built from (`dev` when unknown).
declare const KONAI_NOTE_VERSION: string;
declare const KONAI_NOTE_COMMIT: string;

export interface Dialogs {
  /** Asks the person; false unless they press okLabel. */
  confirm(message: string, okLabel: string): Promise<boolean>;
  /** Whether to close without the page's answer. The question goes away by itself when that comes. */
  closeWithoutAnswer(answer: Promise<unknown>): Promise<boolean>;
  /** The folder the person chooses; null when they cancel. */
  chooseFolder(): Promise<string | null>;
  /** The file the person chooses as konai-draw, a link not followed; null when they cancel. */
  chooseKonaiDraw(): Promise<string | null>;
  /** Which build this is, to say when something is wrong with it. */
  showAbout(): Promise<void>;
}

export function createDialogs(appName: string, window: () => BrowserWindow | undefined, say: (key: Key, vars?: Record<string, string>) => string): Dialogs {
  function showMessageBox(options: MessageBoxOptions) {
    const win = window();
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  }

  let answersYes = (): boolean => false;
  // The smoke test: no one is there to answer. Not in the app that ships (scripts/bundles.mjs).
  KONAI_NOTE_DEBUG: answersYes = () => process.env.KONAI_NOTE_CONFIRM === 'yes';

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

  async function showAbout(): Promise<void> {
    const detail = say('aboutDetail', { version: KONAI_NOTE_VERSION, commit: KONAI_NOTE_COMMIT });
    await showMessageBox({ type: 'info', title: say('about'), message: appName, detail, buttons: [say('ok')], noLink: true });
  }

  async function closeWithoutAnswer(answer: Promise<unknown>): Promise<boolean> {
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

  async function chosen(options: OpenDialogOptions): Promise<string | null> {
    const win = window();
    const { canceled, filePaths } = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    return canceled ? null : filePaths[0] || null;
  }

  return {
    confirm,
    closeWithoutAnswer,
    chooseFolder: () => chosen({ properties: ['openDirectory'] }),
    chooseKonaiDraw: () => chosen({
      title: say('chooseKonaiDraw'),
      // On Linux it is often in ~/.local/bin.
      properties: ['openFile', 'showHiddenFiles'],
      ...(process.platform === 'win32' ? { filters: [{ name: 'konai-draw', extensions: ['exe'] }] } : {}),
    }),
    showAbout,
  };
}
