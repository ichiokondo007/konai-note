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
export const MENU_ACTIONS = ['newNote', 'openFolder', 'save', 'chooseKonaiDraw', 'undo', 'redo', 'find', 'toggleSide', 'preview', 'source', 'split', 'nextView', 'textLarger', 'textSmaller', 'textNormal'] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

export function isMenuAction(v: unknown): v is MenuAction {
  return (MENU_ACTIONS as readonly unknown[]).includes(v);
}

/** A picture from outside. type is by its content, not only by what the server says. */
export interface FetchedImage { bytes: Uint8Array; type: string }

/**
 * A drawing of konai-draw and its picture (drawings.ts), as they are named on the disk; the picture may not be there yet.
 * empty: there is nothing in it to be drawn; notDrawing: it cannot be read as a drawing. Neither gets a new picture, and
 * the old one stays. One that another program holds just now is as it was before, or drawn when it is new. making: its
 * picture waits to be made, or is being made: with some konai-draw that takes 10 seconds and more for each. One that
 * could not be made is tried again later, and is not making until then.
 */
export interface Drawing { drawing: string; picture: string; state: 'drawn' | 'empty' | 'notDrawing'; making: boolean }

/**
 * same: the picture stays as it was, as it is the right one, or another one came from outside meanwhile. none: there is
 * no konai-draw. failed: also when konai-draw gives no answer, and when another folder was opened meanwhile.
 */
export type Redrawn = 'made' | 'same' | 'empty' | 'notDrawing' | 'none' | 'failed';

/** drawing and picture are the paths of what is on the disk by now; null: there is none (see newDrawing). */
export type NewDrawing = { kind: 'made' | 'taken'; drawing: string | null; picture: string | null };

/**
 * What konai-draw is on this computer. old: it opens no drawing that it is given, but makes pictures. noAnswer: not in
 * time. none: there is none.
 */
export type DrawKind = 'ready' | 'old' | 'noAnswer' | 'none';
/**
 * The same of a file that a person chose; none: it is not konai-draw. The rest was never started. installer: that of
 * konai-draw or of anything else. otherApp: by its name it is not konai-draw. inFolder: it, or the link to it, is in the
 * opened folder, and nothing that is there is run. notExecutable: the person has to allow first that it is run (Linux).
 */
export type ChosenKind = DrawKind | 'installer' | 'otherApp' | 'inFolder' | 'notExecutable';

/** opened: konai-draw was started with the drawing; see onNotOpened. stopped: by stopWaiting. */
export type Opening = 'opened' | 'failed' | 'stopped' | Exclude<DrawKind, 'ready'>;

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
  /**
   * Puts a picture into the clipboard. noteOnly: other apps may not be able to paste it. It is of a kind that they do
   * not know (SVG and others), a JPEG that is turned by its EXIF or has over 12.5 megapixels, or broken. Rejects when it is
   * not there, or over 100 MB, and the clipboard is as it was.
   */
  copyPicture(path: string): Promise<'copied' | 'noteOnly'>;
  /**
   * The path of the picture, when html, which was pasted, is one that was copied in the folder that is open now (as
   * copyPicture writes it; its src may be left out), and it is still there. null for anything else.
   */
  copiedPicture(html: string): Promise<string | null>;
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
  /** All that there are, by their names. Empty after a folder was opened, until it was looked at: that comes with follow. */
  drawings(): Promise<Drawing[]>;
  /** The drawings are others now, or something of one is; all of them are given each time. */
  onDrawings(cb: (all: Drawing[]) => void): void;
  /**
   * Makes the picture of a drawing anew, whatever is there, also in place of one that a person has made. It may take a
   * minute; half a minute more when konai-draw has to be asked first what it is, also again after it gave no answer; and
   * longer when another one is being made. How it went is only told here, not by onDrawFailed.
   */
  redraw(drawing: string): Promise<Redrawn>;
  /**
   * A picture could not be made by itself. Told once for each reason, and again after one was made. null: what was told of
   * that, here or by redraw, is over: no drawing is left whose picture could not be made, or another folder was opened.
   */
  onDrawFailed(cb: (why: 'none' | 'failed' | null) => void): void;
  /**
   * Which konai-draw there is. It may take half a minute: it is started to be asked, and what it was is remembered until
   * its file is another one. again: it is asked anew. stopped: by stopWaiting.
   */
  konaiDraw(again: boolean): Promise<DrawKind | 'stopped'>;
  /**
   * An empty drawing of this name (drawingName), which is in the list and was told by onDrawings before this answers.
   * taken: there is a drawing or a picture of this name, in capitals or not, and nothing is made.
   */
  newDrawing(name: string): Promise<NewDrawing | WriteFailure>;
  /**
   * Opens a drawing (one of asset/konai/) in konai-draw. Rejects for anything else, and when it is not there. Asked again
   * before this has answered: the same answer, and one start.
   */
  openDrawing(drawing: string): Promise<Opening>;
  /** konai-draw was started with a drawing by openDrawing, for the last time, and ended with a failure within a minute. */
  onNotOpened(cb: () => void): void;
  /**
   * Asks the person where konai-draw is, and looks whether that is one: from then on (onLooking) it may take half a minute.
   * One that is ready or old goes into the settings, and the pictures that wait for one are made; else all stays. slow:
   * each of its starts takes over five seconds. isKept: it is in the settings; one that is ready or old, but could not be
   * written there, holds until the app ends. null: the person cancelled, or stopWaiting, or they have chosen another file
   * since: it may be called again while a file is looked at.
   */
  chooseKonaiDraw(): Promise<{ kind: ChosenKind; slow: boolean; isKept: boolean } | null>;
  /** The person has chosen a file: chooseKonaiDraw is looking at it now, and at none that was chosen before. */
  onLooking(cb: () => void): void;
  /** Ends the waiting for konaiDraw, openDrawing and chooseKonaiDraw: they answer at once, and start nothing any more. */
  stopWaiting(): Promise<void>;
  onMenu(cb: (action: MenuAction) => void): void;
  /** The window is about to close: cb saves, and gives how that went. */
  onFlush(cb: () => Promise<Flushed>): void;
}
