// What the page and the main process share: the types of window.konaiNote.
// Every path here is relative to the opened folder and separated by `/`; the folder itself is ''.

import type { WriteFailure } from './saving.ts';
import type { Settings } from './settings.ts';

export interface Entry { name: string; path: string; dir: boolean }

export type FileContent =
  /** notSavable: a note that write would refuse as it is now (a link to what is no note, a read-only file). */
  | { kind: 'text'; text: string; notSavable?: true }
  | { kind: 'binary' }
  | { kind: 'notUtf8' }
  | { kind: 'tooLarge'; bytes: number }
  | { kind: 'missing' };

export type View = 'preview' | 'source' | 'split';

/** What the menu bar asks of the page. */
export const MENU_ACTIONS = ['newNote', 'openFolder', 'save', 'undo', 'redo', 'find', 'toggleSide', 'preview', 'source', 'split', 'nextView', 'textLarger', 'textSmaller', 'textNormal'] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

export function isMenuAction(v: unknown): v is MenuAction {
  return (MENU_ACTIONS as readonly unknown[]).includes(v);
}

/** A picture from outside. type is by its content, not only by what the server says. */
export interface FetchedImage { bytes: Uint8Array; type: string }

/**
 * root is the folder's absolute path in the OS's form, only to be shown; null when no folder is open. fullPathNeeded: the command line named something that cannot be
 * found, because it is not known where that was typed. notFound: what it named, as it was typed, when nothing is there.
 * sandboxed is of the app, not of the folder.
 */
export interface Opened { root: string | null; rootName: string; file: string | null; fullPathNeeded: boolean; notFound: string | null; sandboxed: boolean }

/**
 * How the save before the window closes went. unsaved: not all is on the disk, and the person is asked. told: it is, but
 * something was refused meanwhile, and the window stays, so that the person can see what the page says of it.
 */
export type Flushed = 'saved' | 'unsaved' | 'told';

/**
 * A failure rejects. Its message is for the developer only (Electron puts its own words before it, and it may hold
 * absolute paths): the page must not match on it or show it, but say what failed in its own words.
 * OsFile is what a file is called where this is used (the browser's File): it is not known here.
 */
export interface KonaiNoteApi<OsFile> {
  settings(): Promise<Settings>;
  /**
   * Holds for the whole app at once (the colours of the page come from there, too), also when it rejects because it
   * could not be written. lastRoot, konaiDraw and window are the main process's own: what is given for them does not count.
   */
  saveSettings(settings: Settings): Promise<void>;
  opened(): Promise<Opened>;
  /** What is shown now, for the title of the window; null: nothing. */
  showing(path: string | null): Promise<void>;
  /** Asks for a folder; false when the user cancels. The opened folder stays as it is until openPicked. */
  pickFolder(): Promise<boolean>;
  /** The folder picked last becomes the opened one. Save and close what is open before: its paths are of the old one. */
  openPicked(): Promise<Opened>;
  /** In the order to show. `.git` is left out. */
  list(dir: string): Promise<Entry[]>;
  /**
   * Files that are too large to open or binary are not read. A note that is open may have grown to that by its own
   * text: heldBytes, the most its text can take, lets a file of that size through (64 MB at most), whatever is in it.
   */
  read(path: string, heldBytes?: number): Promise<FileContent>;
  /** For a note only (mayWrite.ts). null when it is written. It also rejects: when it is not known why it failed. */
  write(path: string, text: string): Promise<WriteFailure | null>;
  /** As write. Makes the folders on the way. */
  writeBytes(path: string, bytes: Uint8Array): Promise<WriteFailure | null>;
  /**
   * writeBytes for a new file, a note or a picture in asset/: true when it is made (a failure is a text, and no more
   * false than that); false, and nothing written, when the name is taken.
   */
  createFile(path: string, bytes: Uint8Array): Promise<boolean | WriteFailure>;
  /** The nearest folder that takes files: dir, or one that it is in; dir when none does. */
  writableDir(dir: string): Promise<string>;
  /** Puts text into the clipboard, to the byte. */
  copyText(text: string): Promise<void>;
  /** An empty note, or a folder. Fails when the name is taken. */
  create(path: string, dir: boolean): Promise<void>;
  /**
   * Fails when `to` is taken. The person is asked when a file gets another ending (sameEnding): false, and nothing done,
   * when they say no.
   */
  rename(from: string, to: string): Promise<boolean>;
  /** Asks the person: false, and nothing done, when they say no. */
  trash(path: string): Promise<boolean>;
  confirm(message: string, okLabel: string): Promise<boolean>;
  /** Rejects unless the file itself (a symlink followed) is of a kind to open: see openKind.ts. */
  openWithOs(path: string): Promise<void>;
  /** Shows it, selected, in the OS's file manager; nothing is started. */
  revealInFolder(path: string): Promise<void>;
  /**
   * Gets a picture from the internet: only to be called when the person has asked for it. null when it is not to be
   * had, or is not a picture, or over 10 MB.
   */
  fetchImage(url: string): Promise<FetchedImage | null>;
  /** Where a file of the OS is in the opened folder; null when it is not in it. */
  relativePath(absolute: string): Promise<string | null>;
  /** The absolute path of a file that was dropped or pasted; '' when it is not on the disk (a screenshot). */
  pathOf(file: OsFile): string;
  /** The paths that were changed, by this app or anything else, from follow on. */
  onChanged(cb: (paths: string[]) => void): void;
  /** The changes in the opened folder cannot be followed any more: the folder is gone, or the OS does not go on. */
  onFollowLost(cb: () => void): void;
  /**
   * Starts to tell the changes in the opened folder (onChanged), also again after they were lost; false when that does
   * not work. In a folder of many thousands others it holds the main process up for a while: only to be called when all
   * is shown. What was changed until then is not told: it has to be looked for.
   */
  follow(): Promise<boolean>;
  onMenu(cb: (action: MenuAction) => void): void;
  /** The window is about to close: cb saves, and gives how that went. */
  onFlush(cb: () => Promise<Flushed>): void;
}
