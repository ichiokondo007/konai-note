// The file of an open note: where it is, what is known to be in it, and what the note's content would be as its text.
// When it is read and written is decided in noteSaving.ts and outsideChanges.ts.
import type { FileContent } from '../core/api.ts';
import type { FailureReason, WriteFailure } from '../core/saving.ts';
import { rewrap, unwrap, type Wrapped } from '../core/text.ts';
import type { NotePlace } from './images.ts';

/** A file's text: what the views show of it (content), and what the rest of it is. */
export interface FileParts { text: string; content: string; wrapped: Pick<Wrapped, 'bom' | 'eol'> }

export function splitFile(text: string): FileParts {
  const { bom, eol, frontMatter, body } = unwrap(text);
  return { text, content: frontMatter + body, wrapped: { bom, eol } };
}

export interface NoteFile extends NotePlace {
  /** The text last read from the file or written to it. */
  readonly disk: string;
  /** The size of it, as far as the note is that text. */
  readonly bytes: number;
  /** The text of the file for a content: for the one it was opened with or last written as, the file's own, to the byte. */
  textOf(content: string): string;
  /** The file as it is now, also when it has grown past what is opened: mine is the note's text. */
  read(mine: string): Promise<FileContent>;
  /** Read as any file that is opened: too large is too large. */
  readAnew(): Promise<FileContent>;
  /** gone: the file is not there, and its folder may be gone as well. Gives why it was not written, or null. */
  write(text: string, gone: boolean): Promise<WriteFailure | null>;
  /** Makes a new file with text, which is the note's from then on; when that is not done, all stays as it was. */
  makeNew(to: string, text: string): Promise<boolean | FailureReason>;
  /** The file has this text, which something else has written; the note has another. */
  found(text: string): void;
  /** The file has this text now, and it is that of this content. */
  holds(content: string, text: string): void;
  /** The note shows this file text from now on, whatever it was before. */
  shows(parts: FileParts): void;
}

export const byteLength = (text: string): number => new TextEncoder().encode(text).length;

/** onSize is called whenever bytes may be another. */
export function createNoteFile(path: string, first: FileParts, onSize: () => void): NoteFile {
  const api = window.konaiNote;
  /** A new file is being made for the note: a link that is written meanwhile must be right in that one. */
  let moving: Promise<unknown> | null = null;
  let disk = first.text;
  let { wrapped } = first;
  /** A content, and the text of the file for it. */
  let known = { content: first.content, text: first.text };
  /** The last one made: the same text is asked for several times in a row. */
  let last = known;
  let bytes = byteLength(first.text);

  function holds(content: string, text: string): void {
    disk = text;
    known = last = { content, text };
    bytes = byteLength(text);
    onSize();
  }

  return {
    now: () => path,
    settled: async () => {
      await moving;
      return path;
    },
    get disk() { return disk; },
    get bytes() { return bytes; },
    textOf: (content) => {
      if (content === known.content) return known.text;
      if (content !== last.content) last = { content, text: rewrap(wrapped, known.text, content) };
      return last.text;
    },
    // The note has no more than 3 bytes a letter.
    read: (mine) => api.read(path, 3 * Math.max(disk.length, mine.length)),
    readAnew: () => api.read(path),
    // writeBytes makes the folder.
    write: (text, gone) => (gone ? api.writeBytes(path, new TextEncoder().encode(text)) : api.write(path, text)),
    makeNew: async (to, text) => {
      const making = api.createFile(to, new TextEncoder().encode(text)).catch((cause: unknown) => {
        console.error(cause);
        return 'other' as const;
      }).then((made) => {
        if (made === true) path = to;
        return made;
      });
      moving = making;
      const made = await making;
      moving = null;
      return made;
    },
    found: (text) => { disk = text; },
    holds,
    shows: (parts) => {
      wrapped = parts.wrapped;
      holds(parts.content, parts.text);
    },
  };
}
