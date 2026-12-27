// Shows a file by its kind: a note to be edited, a text or a picture to be looked at, or why it cannot be shown.
import { saidInstead } from '../core/drawings.ts';
import type { Key } from '../core/i18n.ts';
import { fileKind } from '../core/paths.ts';
import type { Drawings } from './drawings.ts';
import type { MessageLine } from './messageLine.ts';
import type { Note } from './note.ts';
import { osActions, type OsRequests } from './osActions.ts';
import { createTextViewer, type TextViewer } from './textViewer.ts';
import { noticeView, pictureView } from './viewers.ts';

/**
 * kind is a FileKind, or a FileContent's kind when that cannot be shown. text: a file that is only shown. picture: a file
 * that is one by its name, and what of saidInstead stands in its place.
 */
export interface FileView { kind: string; note: Note | null; text?: TextViewer; picture?: { said: Key | null } }

export interface FileViewHost {
  say(key: Key, vars?: Record<string, string>): string;
  message: MessageLine;
  os: OsRequests;
  drawings: Drawings;
  /** Puts the note with this text into the same place. */
  openNote(text: string): Promise<Note>;
}

/** Puts what path is into host. */
export async function showFile(host: HTMLElement, path: string, { say, message, os, drawings, openNote }: FileViewHost): Promise<FileView> {
  /** A message with the button that opens the file in the OS's app, or shows it in its folder. */
  const withOs = (text: string): HTMLElement => noticeView(text, osActions({ path, dir: false }, say, os)[0]);
  const kind = fileKind(path);
  if (kind === 'image') {
    const view = await pictureView(path);
    const drawing = drawings.of(path);
    const said = saidInstead(drawing, view !== null);
    const shown = { note: null, picture: { said } };
    if (said === null || drawing) {
      host.append(said === null ? view! : noticeView(say(said)));
      return { kind, ...shown };
    }
    const gone = (await window.konaiNote.read(path)).kind === 'missing';
    host.append(gone ? noticeView(say('missing')) : withOs(say('binary')));
    return { kind: gone ? 'missing' : 'binary', ...shown };
  }
  if (kind === 'konai') {
    host.append(noticeView(say('konai')));
    return { kind, note: null };
  }
  const file = await window.konaiNote.read(path);
  if (file.kind === 'text') {
    if (kind === 'markdown') {
      const note = await openNote(file.text);
      // Now, not when something is typed.
      if (file.notSavable) message.show('notSavable');
      return { kind, note };
    }
    const text = createTextViewer(file.text, say);
    host.append(text.element);
    return { kind, note: null, text };
  }
  if (file.kind === 'missing') host.append(noticeView(say('missing')));
  else if (file.kind === 'tooLarge') host.append(withOs(say('tooLarge', { size: (file.bytes / 1024 / 1024).toFixed(1) })));
  else host.append(withOs(say(file.kind)));
  return { kind: file.kind, note: null };
}
