// Answers what the page asks through window.konaiNote (core/api.ts), and checks what it sends. The page is not trusted
// with a path or a question: what it may do to the disk is decided here and in projectFs.ts.
import { clipboard, nativeTheme, shell } from 'electron';
import path from 'node:path';
import type { KonaiNoteApi } from '../core/api.ts';
import type { Key, Lang } from '../core/i18n.ts';
import { checkSettings } from '../core/settings.ts';
import { shownName } from '../core/shownName.ts';
import { copiedPicture } from './copiedPicture.ts';
import { copyPicture } from './copyPicture.ts';
import type { Dialogs } from './dialogs.ts';
import type { DrawCalls } from './drawCalls.ts';
import type { DrawingPictures } from './drawingPictures.ts';
import { fetchImage, type Ask } from './fetchImage.ts';
import type { Ipc } from './ipc.ts';
import { createLeftovers } from './leftovers.ts';
import type { OpenedFolder } from './openedFolder.ts';
import * as projectFs from './projectFs.ts';
import type { SettingsFile } from './settingsFile.ts';
import { writableDir } from './writableDir.ts';
import { orWhyNot } from './writeFailure.ts';

export interface CallsHost {
  ipc: Ipc;
  folder: OpenedFolder;
  /** Those of the opened folder; null when none is open. */
  pictures(): DrawingPictures | null;
  draw: DrawCalls;
  dialogs: Dialogs;
  /** For the pictures from outside. */
  ask: Ask;
  say(key: Key, vars?: Record<string, string>): string;
  /** There from when the app is ready, and no page asks before that. */
  settings(): SettingsFile;
  /** What is shown in the page now; null: nothing. */
  onShowing(file: string | null): void;
  onLanguage(lang: Lang): void;
  /** For what the watcher does not tell. */
  onChanged(paths: string[]): void;
}

// What the page sends is checked with these before use.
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

export function answerPage({ ipc, folder, pictures, draw, dialogs, ask, say, settings, onShowing, onLanguage, onChanged }: CallsHost): void {
  const clearLeftovers = createLeftovers({
    trash: (abs) => shell.trashItem(abs),
    // The watcher says nothing of these names.
    onGone: (paths) => onChanged(paths),
  });

  /** The folder chosen in the dialog, until the page has closed what it has open and asks for it (openPicked). */
  let picked: string | null = null;

  /** The handlers of window.konaiNote, one for each method that asks something of this process. */
  const handlers: { [K in Exclude<keyof KonaiNoteApi<never>, 'pathOf' | `on${string}`>]: (...args: unknown[]) => ReturnType<KonaiNoteApi<never>[K]> } = {
    settings: async () => settings().now,
    saveSettings: async (value) => {
      const before = settings().now;
      const saved = settings().change({ ...checkSettings(value, before), lastRoot: before.lastRoot, konaiDraw: before.konaiDraw, window: before.window });
      const { lang, theme } = settings().now;
      if (lang !== before.lang) onLanguage(lang);
      nativeTheme.themeSource = theme;
      await saved;
    },
    opened: async () => folder.now(),
    showing: async (file) => onShowing(file === null ? null : str(file)),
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
    follow: async () => {
      const followed = folder.follow();
      // What has changed until now is not told; and when it does not work, this is all that will be known of the drawings.
      void pictures()?.lookAtAll();
      return followed;
    },
    drawings: async () => pictures()?.all ?? [],
    redraw: async (drawing) => {
      const now = pictures();
      if (!now) throw new Error('no folder is open');
      return now.redraw(str(drawing));
    },
    konaiDraw: async (again) => draw.konaiDraw(bool(again)),
    newDrawing: async (name) => draw.newDrawing(str(name)),
    openDrawing: async (drawing) => draw.openDrawing(str(drawing)),
    chooseKonaiDraw: async () => draw.chooseKonaiDraw(),
    stopWaiting: async () => draw.stopWaiting(),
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
    copyPicture: async (rel) => copyPicture(folder.root(), str(rel)),
    copiedPicture: async (html) => copiedPicture(folder.root(), str(html)),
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
}
