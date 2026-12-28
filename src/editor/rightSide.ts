// What is open on the right: one thing at a time, a note, another file, the pictures of a folder or nothing. It is changed
// in turns, and a note that cannot be saved stays there, with what was typed.
import type { Flushed } from '../core/api.ts';
import { crepeLabels, type Key } from '../core/i18n.ts';
import { basename, dirname, isWithin } from '../core/paths.ts';
import { picturesIn } from '../core/pictures.ts';
import { element } from './dom.ts';
import type { Drawings } from './drawings.ts';
import { showFile, type FileView } from './fileView.ts';
import type { Frame } from './frame.ts';
import type { GoOn } from './goOn.ts';
import { keepingFocus } from './keepFocus.ts';
import { createNewNoteHint } from './newNoteHint.ts';
import { openNote, type Note } from './note.ts';
import type { OsRequests } from './osActions.ts';
import { createPictureGrid, type PictureGrid } from './pictureGrid.ts';
import { createSinglePicture } from './singlePicture.ts';
import type { Turns } from './turns.ts';
import { createViewChoice, VIEW_MESSAGES, type ViewChoice } from './viewChoice.ts';
import { noticeView } from './viewers.ts';

export interface RightSide {
  /** What is there, a file or a folder; null: nothing. */
  readonly file: string | null;
  /** See FileView; also `pictures` (of a folder), `failed`, or `none`. */
  readonly kind: string;
  /** When that is a note. */
  readonly note: Note | null;
  /** When that is a folder with pictures. */
  readonly pictures: PictureGrid | null;
  /** The views of the note. */
  readonly views: ViewChoice;
  /** In its turn, as the person asked: not when they have asked for another one by then. */
  open(path: string): Promise<void>;
  /** As open, for the pictures right in the folder dir. When it has none, nothing is changed. */
  openPictures(dir: string): Promise<void>;
  /** Opens a note that was just made, ready to type in. */
  openNew(path: string): Promise<void>;
  /** What was asked for and is still waiting is not opened: all of it, or only where isGone says so of the path. */
  dropWaiting(isGone?: (path: string) => boolean): void;
  /** Saves the note, as the person asked: when that was the way out, what they wanted before goes on. */
  save(): Promise<void>;
  /**
   * Saves the note before the window closes, not in its turn. Gives `told` when the person was told meanwhile of a file
   * that did not become a picture: that is still to be seen. Rejects when the note cannot be saved.
   */
  saveLast(): Promise<Flushed>;
  /**
   * These files, or what is in these folders, may have been changed ('', or none: all): the note and its pictures follow,
   * a picture by itself, and those of a folder.
   */
  changed(paths: string[]): void;
  /** Opens the search in what is there. */
  find(): void;
  /** There is a note in the list, or none: then the empty side says how to make one. */
  listed(seesNote: boolean): void;
  /** The language is another one: it is put on what is there in its turn. */
  relabel(): Promise<void>;

  // The rest is for a turn that has begun (Turns).
  /** Shows path in the place of what is there, when that can be left. */
  show(path: string): Promise<void>;
  /** The same, for the pictures in dir. */
  showPictures(dir: string): Promise<void>;
  /** Saves the note. Gives why it cannot be saved, which the person is told, or null. */
  flush(): Promise<Key | null>;
  /** The same, and empties the side when it is saved. */
  close(): Promise<Key | null>;
  /** Empties the side, and saves nothing. */
  drop(): Promise<void>;
}

export interface RightSideHost {
  /** path is there, or on its way: the list is to mark it. */
  onShown(path: string, keyboard: 'follows' | 'stays'): void;
  onNewNote(): void;
}

/** What is on the right. kind may also be `pictures`, `failed`, or `none`. */
interface Shown extends FileView { file: string | null; pictures?: PictureGrid }
const NOTHING: Shown = { file: null, kind: 'none', note: null };

/** What the bottom bar says when something about the note did not work. */
const NOTE_MESSAGES: Key[] = ['notSavable', 'noteNotClosed', 'chooseAbove', 'answerFirst', 'textCopied', 'pictureCopied', 'pictureCopiedForNotes', 'copyFailed', 'outsideFailed', ...VIEW_MESSAGES];

export function createRightSide(
  frame: Frame, say: (key: Key, vars?: Record<string, string>) => string, { turns, goOn, os, drawings }: { turns: Turns; goOn: GoOn; os: OsRequests; drawings: Drawings },
  on: RightSideHost,
): RightSide {
  const { content, message, settings } = frame;
  const { inTurn } = turns;
  let shown = NOTHING;
  const noteNow = (): Note | null => shown.note;
  const views = createViewChoice(frame, noteNow);
  const hint = createNewNoteHint(content, say, on.onNewNote);
  let seesNote = true;
  // Not while a file is on its way.
  const showHint = (): void => hint.show(shown === NOTHING && !seesNote && !content.querySelector('.host'));

  /** How often something was asked for. */
  let asks = 0;
  /** Which of these was the last thing to be opened: one that was asked for before it and is still waiting is not. */
  let wanted = 0;
  /** Those that are still waiting, and the path each one is about. */
  const waiting = new Map<number, string>();
  /** Saves the person has asked for that are on their way. */
  let trying = 0;
  /** Goes up each time the person is told of files that did not become pictures. */
  let refusals = 0;
  /** What was changed while a file is being opened: its pictures may be older. null: none is. */
  let missed: string[] | null = null;

  /** Has work show path in its turn. ask: which of the asks it is. */
  function openWith(path: string, work: () => Promise<void>, ask = ++asks): Promise<void> {
    wanted = ask;
    waiting.set(ask, path);
    goOn.forget();
    return inTurn('failed', async () => {
      if (!waiting.delete(ask) || wanted !== ask) return;
      message.clear();
      await work();
      if (shown.file === path || shown.note?.bar !== 'failed') return;
      goOn.later(path, async () => {
        await openWith(path, work);
        // From the bar that is gone, back to where it was asked for.
        if (document.activeElement === document.body) frame.list.focus({ preventScroll: true });
      });
    });
  }
  const open = (path: string): Promise<void> => openWith(path, () => show(path));

  async function openPictures(dir: string): Promise<void> {
    const ask = ++asks;
    waiting.set(ask, dir);
    // One that cannot be read says so in the list.
    const entries = await window.konaiNote.list(dir).catch(() => []);
    const isWanted = waiting.delete(ask) && wanted < ask;
    if (!isWanted || picturesIn(dir, entries, drawings.all, navigator.platform).length === 0) return;
    await openWith(dir, () => showPictures(dir), ask);
  }

  /** Opens a picture from its card: the keyboard is on the way back then. */
  async function openCard(path: string): Promise<void> {
    await open(path);
    if (shown.file === path && document.activeElement === document.body) single.focusBack();
  }

  const single = createSinglePicture(frame.back, turns, drawings, {
    now: () => (shown.file !== null && shown.picture ? { path: shown.file, said: shown.picture.said } : null),
    showAnew: async () => {
      const path = shown.file!;
      const host = element('div', 'host');
      shown = { file: path, ...await showIn(host, path) };
      content.replaceChildren(host);
    },
    onBack: (path) => void openWith(dirname(path), () => showPictures(dirname(path), path)),
  });

  async function openNew(path: string): Promise<void> {
    await open(path);
    // Not when the person has gone on to something else.
    if (shown.file === path && document.activeElement === frame.list) shown.note?.focus();
  }

  /** Does what saves the open note. Gives why it cannot be saved, which the person is told, or null. */
  async function saving(work: 'flush' | 'close'): Promise<Key | null> {
    try {
      await shown.note?.[work]();
      return null;
    } catch (cause) {
      const bar = shown.note?.bar ?? null;
      const failure = bar === null ? 'noteNotClosed' : bar === 'failed' ? 'chooseAbove' : 'answerFirst';
      message.tell(failure, cause);
      return failure;
    }
  }

  async function close(): Promise<Key | null> {
    const failure = await saving('close');
    if (!failure) empty();
    return failure;
  }

  function empty(): void {
    drawings.app.left();
    shown.text?.close();
    shown.pictures?.close();
    shown = NOTHING;
    message.clear(NOTE_MESSAGES);
    frame.showPath('');
    frame.showSaveState(null);
    views.show(null);
    single.showBack('');
    content.replaceChildren();
    showHint();
  }

  async function show(path: string, keyboard: 'follows' | 'stays' = 'follows'): Promise<void> {
    // The note that is open stays as it is, with its undo history.
    if (shown.note?.path !== path && await close()) return;
    on.onShown(path, keyboard);
    if (shown.note) return;
    frame.showPath(path);
    single.showBack(path);
    const host = element('div', 'host');
    // Also in the place of the hint.
    content.replaceChildren(host);
    missed = [];
    try {
      shown = { file: path, ...await showIn(host, path) };
      // A notice that came while it was being opened found nothing to tell.
      void shown.note?.checkFile();
      shown.note?.picturesChanged(missed);
      single.changed(missed);
    } catch (cause) {
      console.error(cause);
      host.replaceChildren(noticeView(say('failed')));
      shown = { file: path, kind: 'failed', note: null };
    } finally {
      missed = null;
    }
  }

  const showIn = (host: HTMLElement, path: string): Promise<FileView> =>
    showFile(host, path, { say, message, os, drawings, openNote: (text) => openShownNote(host, path, text) });

  /** from: the picture in it that was seen by itself before. */
  async function showPictures(dir: string, from: string | null = null): Promise<void> {
    if (shown.pictures && shown.file === dir) return;
    if (await close()) return;
    on.onShown(dir, 'follows');
    frame.showPath(dir);
    const pictures = createPictureGrid(dir, from, { drawings, say, onOpen: (path) => void openCard(path), onCopy: (path) => void copyPicture(path) });
    content.replaceChildren(element('div', 'host', pictures.element));
    shown = { file: dir, kind: 'pictures', note: null, pictures };
  }

  /**
   * How it went is told wherever the person is by then, as they are to paste it there. That it worked does not take the
   * place of what is said of a note they have gone on to.
   */
  async function copyPicture(path: string): Promise<void> {
    message.clear(NOTE_MESSAGES);
    const { pictures } = shown;
    try {
      const how = await window.konaiNote.copyPicture(path);
      // What was said of an earlier copy is over: the clipboard has this one.
      message.clear(['pictureCopied', 'pictureCopiedForNotes']);
      if (shown.pictures === pictures || message.isEmpty) message.show(how === 'copied' ? 'pictureCopied' : 'pictureCopiedForNotes');
    } catch (cause) {
      message.tell('copyFailed', cause);
    }
  }

  function changed(paths: string[]): void {
    const all = paths.length > 0 ? paths : [''];
    if (shown.pictures) return shown.pictures.changed(all);
    if (shown.picture) return single.changed(all);
    const { note } = shown;
    if (!note) return void missed?.push(...all);
    if (all.some((path) => isWithin(note.path, path))) void note.checkFile();
    note.picturesChanged(all);
  }

  /** Shows path anew, in the place of what is there of it. */
  async function showAgain(path: string): Promise<void> {
    empty();
    await show(path, 'stays');
  }

  async function openShownNote(host: HTMLElement, path: string, text: string): Promise<Note> {
    /** Takes away what was said last of files that were to be pictures in it. */
    let forgetRefusal = (): void => {};
    const note = await openNote(host, path, text, settings.now.view, {
      say,
      drawings,
      labels: () => crepeLabels(settings.now.lang),
      onState: (state) => {
        frame.showSaveState(state);
        // What the person was told of the note is over.
        if (state === 'saved') message.clear(NOTE_MESSAGES);
        // Saved by itself: the person may be busy with something else by now.
        if (state === 'unsaved' || (state === 'saved' && trying === 0)) goOn.forget();
      },
      onView: (state) => {
        views.show(state);
        message.renew();
      },
      onFrontMatter: () => void views.showFrontMatter(),
      onRefused: (why, more = 0) => {
        if (why === null) return forgetRefusal();
        refusals++;
        if (more > 0) forgetRefusal = message.show('morePictures', () => ({ first: say(why), count: String(more) }));
        else forgetRefusal = message.show(why);
      },
      onOutsideFailed: (cause) => message.tell('outsideFailed', cause),
      onMoved: (to) => {
        shown = { ...shown, file: to };
        frame.showPath(to);
        on.onShown(to, 'stays');
        goOn.now();
      },
      onRetry: () => void save(note),
      onCopy: () => {
        window.konaiNote.copyText(note.text()).then(() => message.show('textCopied'), (cause: unknown) => message.tell('copyFailed', cause));
      },
      onDiscard: () => void giveUp(note),
      onUnreadable: () => void inTurn('failed', async () => {
        if (shown.note !== note) return;
        await note.discard();
        await showAgain(note.path);
      }),
    });
    return note;
  }

  /** The person has asked for it: when that was the way out, what they wanted before goes on. */
  async function save(note = shown.note): Promise<void> {
    if (!note) return;
    trying++;
    await note.save();
    trying--;
    if (shown.note === note && note.bar === null) goOn.now();
  }

  /** After asking: what cannot be saved is dropped, and the file is shown as it is, or what the person wanted before. */
  function giveUp(note: Note): Promise<void> {
    return inTurn('failed', async () => {
      if (shown.note !== note) return;
      const { path } = note;
      const ask = (gone: boolean): Promise<boolean> => window.konaiNote.confirm(say(gone ? 'discardAll' : 'discardConfirm', { name: basename(path) }), say('discardChanges'));
      if (!await note.giveUp(ask)) return;
      empty();
      if (goOn.now()) return;
      await show(path, 'stays');
      shown.note?.focus();
    });
  }

  function relabel(): Promise<void> {
    showHint();
    return keepingFocus(content, noteNow, () => inTurn('viewFailed', async () => {
      await shown.note?.relabel();
      shown.text?.relabel();
      if (shown.pictures) return shown.pictures.relabel();
      // A message in the place of a file.
      if (shown.file !== null && !shown.note && content.querySelector('.notice')) await showAgain(shown.file);
    }));
  }

  return {
    get file() { return shown.file; },
    get kind() { return shown.kind; },
    get note() { return shown.note; },
    get pictures() { return shown.pictures ?? null; },
    views,
    open,
    openPictures,
    openNew,
    dropWaiting: (isGone = () => true) => { for (const [ask, path] of waiting) if (isGone(path)) waiting.delete(ask); },
    save,
    saveLast: async () => {
      const before = refusals;
      await shown.note?.flush();
      return refusals === before ? 'saved' : 'told';
    },
    changed,
    find: () => (shown.note ?? shown.text)?.find(),
    listed: (sees) => {
      if (sees === seesNote) return;
      seesNote = sees;
      showHint();
    },
    relabel,
    show,
    showPictures,
    flush: () => saving('flush'),
    close,
    drop: async () => {
      await shown.note?.discard();
      empty();
    },
  };
}
