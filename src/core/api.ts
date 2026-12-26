// What the page and the main process share: the types of window.konaiNote.
// Every path here is relative to the opened folder and separated by `/`; the folder itself is ''.

export interface Entry { name: string; path: string; dir: boolean }

export type FileContent =
  | { kind: 'text'; text: string }
  | { kind: 'binary' }
  | { kind: 'notUtf8' }
  | { kind: 'tooLarge'; bytes: number }
  | { kind: 'missing' };

export type View = 'preview' | 'source' | 'split';

/** What the menu bar asks of the page. */
export type MenuAction = 'openFolder' | 'toggleSide';

/** root is the folder's absolute path in the OS's form, only to be shown; null when no folder is open. */
export interface Opened { root: string | null; rootName: string; file: string | null }

/**
 * A failure rejects. Its message is for the developer only (Electron puts its own words before it, and it may hold
 * absolute paths): the page must not match on it or show it, but say what failed in its own words.
 */
export interface KonaiNoteApi {
  opened(): Promise<Opened>;
  /** The folder picked becomes the opened one. null when the user cancels. */
  pickFolder(): Promise<Opened | null>;
  /** In the order to show. `.git` is left out. */
  list(dir: string): Promise<Entry[]>;
  read(path: string): Promise<FileContent>;
  write(path: string, text: string): Promise<void>;
  /** Makes the folders on the way. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Fails when the name is taken. */
  create(path: string, dir: boolean): Promise<void>;
  /** Fails when `to` is taken. */
  rename(from: string, to: string): Promise<void>;
  trash(path: string): Promise<void>;
  confirm(message: string, okLabel: string): Promise<boolean>;
  openWithOs(path: string): Promise<void>;
  /** The paths changed by something other than this app. */
  onChanged(cb: (paths: string[]) => void): void;
  onMenu(cb: (action: MenuAction) => void): void;
}
