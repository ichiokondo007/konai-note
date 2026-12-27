// The window's frame: the file list on the left, what is opened on the right, a bar under both. One thing is
// shown on the right at a time.
import type { MenuAction } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import { dirname, isWithin } from '../core/paths.ts';
import { dropFiles, findIn, installDebug, pasteFile, selectedIn, typeAtEnd } from './debug.ts';
import { createFrame } from './frame.ts';
import { createGoOn } from './goOn.ts';
import { listenToKeys } from './keys.ts';
import { createLanguage } from './language.ts';
import type { Note } from './note.ts';
import { createOsRequests } from './osActions.ts';
import { createProjectFolder } from './projectFolder.ts';
import { createRightSide } from './rightSide.ts';
import { createTurns } from './turns.ts';

export async function startShell(app: HTMLElement): Promise<void> {
  const api = window.konaiNote;
  const first = await api.settings();
  const language = createLanguage(first.lang);
  const { say } = language;

  const frame = createFrame(app, first, language, {
    onPickFolder: () => void folder.pick(),
    onView: (view) => void right.views.choose(view),
    onLanguage: () => void relabel(),
    onWatchAgain: () => void folder.follow(),
  });
  const { content, message, settings } = frame;
  const turns = createTurns(message);
  const { enqueue } = turns;
  const goOn = createGoOn();
  const os = createOsRequests(message);
  const right = createRightSide(frame, say, { turns, goOn, os }, {
    onShown: (path, keyboard) => folder.tree?.select(path, keyboard),
    onNewNote: () => void newNote(),
  });
  const folder = createProjectFolder(frame, say, { turns, goOn, right }, { open: right.open, openNew: right.openNew, create, rename, trash, ...os });

  /** The frame has the new language already; the rest of the page takes it on in its turn. */
  function relabel(): Promise<void> {
    folder.relabel();
    return right.relabel();
  }

  // --- Changes from the list ---
  /** Does work in its turn. Gives why it was not done (`failure` when it rejects), or null. */
  function change<T>(failure: Key, work: () => Promise<Key | null | T>): Promise<Key | null | T> {
    const from = folder.tree;
    return enqueue(async () => {
      // The paths are of the folder that was open when it was asked for.
      if (folder.tree !== from) throw new Error('another folder was opened meanwhile');
      message.clear();
      return work();
    }).catch((cause: unknown) => {
      console.error(cause);
      return failure;
    });
  }

  /**
   * Moves or deletes path; false when work is (the person was asked, and said no). What is open there is saved before,
   * and nothing can be typed in it until that is over: it stays as it is when nothing was done, and else is closed, with
   * nothing left to write to the old place, and opened where it is now (movedTo; null: nowhere).
   */
  async function changeEntry(path: string, work: () => Promise<boolean>, movedTo: string | null): Promise<Key | null | false> {
    const file = right.file !== null && isWithin(right.file, path) ? right.file : null;
    if (file !== null) {
      const failure = await right.flush();
      if (failure) return failure;
      content.inert = true;
    }
    try {
      if (!await work()) return false;
      if (file !== null) await right.drop();
    } finally {
      content.inert = false;
    }
    // It is not there any more.
    goOn.forget((other) => isWithin(other, path));
    if (file !== null && movedTo !== null) await right.show(movedTo + file.slice(path.length));
    return null;
  }

  /** Asks for its name in the list: beside the open note, or in the project's folder. */
  async function newNote(): Promise<void> {
    const { tree } = folder;
    if (!tree) return folder.pick();
    // The input is in the list.
    if (!settings.now.sidebar) frame.toggleSide();
    await tree.newNote(right.note ? dirname(right.note.path) : '');
  }

  function create(path: string, dir: boolean): Promise<Key | null> {
    return change('createFailed', async () => {
      await api.create(path, dir);
      return null;
    });
  }

  function rename(from: string, to: string): Promise<Key | null | false> {
    return change('renameFailed', () => changeEntry(from, () => api.rename(from, to), to));
  }

  /** There is no input to say a failure under, so the bar says it. */
  async function trash(path: string): Promise<Key | null> {
    const failure = await change('trashFailed', () => changeEntry(path, () => api.trash(path), null));
    if (!failure) return null;
    message.show(failure);
    return failure;
  }

  // --- Keys and the menu bar ---
  /** In the note, but in an ordinary input (a link's address, a picture's caption) on what was typed there. */
  function stepHistory(step: 'undo' | 'redo'): void {
    const at = document.activeElement;
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) document.execCommand(step);
    else right.note?.[step]();
  }

  function act(action: MenuAction): void {
    switch (action) {
      case 'newNote': void newNote(); break;
      case 'openFolder': void folder.pick(); break;
      case 'save': void right.save(); break;
      case 'undo':
      case 'redo': stepHistory(action); break;
      case 'find': right.find(); break;
      case 'toggleSide': frame.toggleSide(); break;
      case 'preview':
      case 'source':
      case 'split': void right.views.choose(action); break;
      case 'nextView': right.views.next(); break;
      case 'textLarger': settings.resize(1); break;
      case 'textSmaller': settings.resize(-1); break;
      case 'textNormal': settings.resize(0); break;
      default: action satisfies never;
    }
  }
  listenToKeys(act);
  api.onMenu(act);

  // Another window may be about to read the file.
  window.addEventListener('blur', () => void right.note?.pause());

  api.onChanged((paths) => {
    const { note } = right;
    if (note && paths.some((path) => isWithin(note.path, path))) void note.checkFile();
    void folder.tree?.refreshAround(paths);
  });

  api.onFollowLost(() => frame.showWatchLost(true));

  api.onFlush(async () => {
    try {
      // Not in its turn: a dialog or a slow file may be holding the others up.
      await right.note?.flush();
      return true;
    } catch (cause) {
      console.error(cause);
      return false;
    }
  });

  await folder.openFirst();

  function openedNote(): Note {
    if (!right.note) throw new Error('no note is open');
    return right.note;
  }

  // For the smoke test: not in the app that ships (scripts/bundles.mjs).
  KONAI_NOTE_DEBUG: installDebug({
    open: right.open,
    treeAction: async (action, path, name) => {
      if (!folder.tree) throw new Error('no folder is open');
      return folder.tree.act(action, path, name);
    },
    type: async (text) => typeAtEnd(openedNote().pane, text),
    paste: async (bytes, name) => pasteFile(openedNote().pane, bytes, name),
    drop: async (files) => dropFiles(openedNote().pane, files),
    setView: right.views.choose,
    find: async (query) => {
      openedNote().find();
      return findIn(app, query);
    },
    bar: () => right.note?.bar ?? null,
    selected: () => selectedIn(openedNote().pane),
    barAction: (which) => openedNote().answer(which),
    state: () => ({
      file: right.file,
      kind: right.kind,
      dirty: right.note?.dirty ?? false,
      view: right.note?.view ?? 'preview',
      text: right.note?.text() ?? null,
      tree: [...app.querySelectorAll<HTMLElement>('.tree [data-path]')].map((row) => row.dataset.path!),
    }),
  });
  folder.followSoon().catch((cause: unknown) => console.error(cause));
}
