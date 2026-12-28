// The page: puts its parts together (the frame, what is open on the right, the folder and its changes), and hands them
// what comes from the keys, the menu bar and the main process.
import type { MenuAction } from '../core/api.ts';
import { dropFiles, findIn, installDebug, pasteFile, selectedIn, typeAtEnd } from './debug.ts';
import { createDrawings } from './drawings.ts';
import { createEntryChanges } from './entryChanges.ts';
import { createFrame } from './frame.ts';
import { createGoOn } from './goOn.ts';
import { keepInputHistory, stepInInput } from './inputHistory.ts';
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
    onKeyboardFree: () => right.note?.focus(),
  });
  const turns = createTurns(frame.message);
  const goOn = createGoOn();
  const os = createOsRequests(frame.message);
  const drawings = createDrawings(frame, say, () => right.note ?? right.pictures ?? right.file);
  const right = createRightSide(frame, say, { turns, goOn, os, drawings }, {
    onShown: (path, keyboard) => folder.tree?.select(path, keyboard),
    onNewNote: () => void changes.newNote(),
  });
  const folder = createProjectFolder(frame, say, { turns, goOn, right }, {
    open: right.open,
    openPictures: right.openPictures,
    openNew: right.openNew,
    create: (path, dir) => changes.create(path, dir),
    rename: (from, to) => changes.rename(from, to),
    trash: (path) => changes.trash(path),
    ...os,
  });
  const changes = createEntryChanges(frame, { turns, goOn, right, folder });

  /** The frame has the new language already; the rest of the page takes it on in its turn. */
  function relabel(): Promise<void> {
    folder.relabel();
    return right.relabel();
  }

  // --- Keys and the menu bar ---
  /**
   * In the note, but in an ordinary input (a link's address, a picture's caption) on what was typed there. Not while a
   * question over the note has the keyboard: what is under it would change, and not be seen. Nor while
   * the note is being renamed or deleted: what is changed in it then is saved nowhere.
   */
  function stepHistory(step: 'undo' | 'redo'): void {
    const at = document.activeElement;
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) stepInInput(step);
    else if (at?.closest('[role="dialog"]')) return;
    else if (!frame.content.inert) right.note?.[step]();
  }

  function act(action: MenuAction): void {
    switch (action) {
      case 'newNote': void changes.newNote(); break;
      case 'openFolder': void folder.pick(); break;
      case 'save': void right.save(); break;
      case 'chooseKonaiDraw': void drawings.app.choose(); break;
      case 'undo':
      case 'redo': stepHistory(action); break;
      case 'find': right.find(); break;
      case 'toggleSide': frame.toggleSide(); break;
      case 'preview':
      case 'source':
      case 'split': void right.views.choose(action); break;
      case 'nextView': right.views.next(); break;
      case 'textLarger': frame.settings.resize(1); break;
      case 'textSmaller': frame.settings.resize(-1); break;
      case 'textNormal': frame.settings.resize(0); break;
      default: action satisfies never;
    }
  }
  listenToKeys(act);
  keepInputHistory();
  api.onMenu(act);

  // Another window may be about to read the file.
  window.addEventListener('blur', () => void right.note?.pause());

  api.onChanged((paths) => {
    right.changed(paths);
    void folder.tree?.refreshAround(paths);
  });

  api.onFollowLost(() => frame.showWatchLost(true));

  api.onFlush(async () => {
    try {
      // Not in its turn: a dialog or a slow file may be holding the others up.
      return await right.saveLast();
    } catch (cause) {
      console.error(cause);
      return 'unsaved';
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
    drawReady: () => drawings.app.ready(),
    drawOpen: drawings.app.open,
    drawMake: async (name) => {
      const made = await drawings.make(name);
      return { made, listed: typeof made === 'string' ? null : drawings.all.find(({ drawing }) => drawing === made.drawing)?.state ?? null };
    },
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
