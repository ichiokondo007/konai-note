// The window's frame: the file list on the left, what is opened on the right, a bar under both. One thing is
// shown on the right at a time.
import type { Opened, View } from '../core/api.ts';
import { langOf, t, type Key } from '../core/i18n.ts';
import { basename, fileKind, isWithin } from '../core/paths.ts';
import type { SaveState } from '../core/saving.ts';
import { canShow, nextView } from '../core/view.ts';
import { dropFiles, findIn, installDebug, pasteFile, typeAtEnd } from './debug.ts';
import { openNote, type Note, type ViewState } from './note.ts';
import { osActions } from './osActions.ts';
import { createTree, type Tree } from './tree.ts';
import { noticeView, pictureView, textView } from './viewers.ts';

/** What is on the right. kind is a FileKind, a FileContent's kind when that cannot be shown, `failed`, or `none`. */
interface Shown { file: string | null; kind: string; note: Note | null }
const NOTHING: Shown = { file: null, kind: 'none', note: null };

/** What the bottom bar says of a note. */
const STATE_TEXTS: Record<SaveState, Key> = { saved: 'saved', saving: 'saving', unsaved: 'unsaved', failed: 'saveFailed' };
/** The buttons for the views, in their order. */
const VIEWS: [View, Key][] = [['preview', 'viewPreview'], ['source', 'viewSource'], ['split', 'viewSplit']];
/** What it says when something about the note did not work. */
const VIEW_MESSAGES: Key[] = ['viewFailed', 'sourceOnly', 'noSplit'];
const NOTE_MESSAGES: Key[] = ['noteNotClosed', 'answerFirst', 'outsideFailed', ...VIEW_MESSAGES];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...children);
  return e;
}

export async function startShell(app: HTMLElement): Promise<void> {
  const api = window.konaiNote;
  // TODO(Task 9): from the settings.
  const lang = langOf(navigator.language);
  document.documentElement.lang = lang;
  const say = (key: Key, vars?: Record<string, string>): string => t(lang, key, vars);

  let shown = NOTHING;
  let tree: Tree | null = null;

  // --- The frame ---
  const project = element('button', 'project');
  const pick = element('button', '');
  pick.textContent = say('openFolderMenu');
  // A popover closes by itself on Esc and on a press outside.
  const menu = element('div', 'menu', pick);
  menu.popover = 'auto';
  // Not a click handler: the press would close the menu and the click open it again.
  project.popoverTargetElement = menu;
  pick.addEventListener('click', () => {
    menu.hidePopover();
    void pickFolder();
  });

  let list = element('div', 'tree');
  const side = element('nav', 'side', element('div', 'side-top', project, menu), list);
  const fileName = element('span', 'file-name');
  const toggle = element('button', 'toggle-side');
  toggle.title = say('toggleSide');
  toggle.setAttribute('aria-label', say('toggleSide'));
  toggle.addEventListener('click', toggleSide);
  // Why the note is not in the view the person had last, or that one is being made.
  const viewNotice = element('span', 'view-notice');
  const viewButtons = VIEWS.map(([view, key]) => {
    const button = element('button', '');
    button.textContent = say(key);
    button.addEventListener('click', () => void chooseView(view));
    // A press leaves the keyboard in the note.
    button.addEventListener('mousedown', (e) => e.preventDefault());
    return button;
  });
  const views = element('div', 'views', ...viewButtons);
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', say('views'));
  views.hidden = true;
  const content = element('div', 'content');
  const main = element('main', 'main', element('div', 'main-top', fileName, viewNotice, views, toggle), content);
  // TODO(Task 9): the path after the state of saving, the settings on the right.
  const saveState = element('span', 'save-state');
  const message = element('span', 'message');
  message.setAttribute('role', 'status');
  const status = element('footer', 'status', saveState, message);
  const panes = element('div', 'panes', side, main);
  const frame = element('div', 'frame', status);
  app.replaceChildren(frame);

  function toggleSide(): void {
    // The welcome has no list.
    if (!tree) return;
    const closed = side.classList.toggle('closed');
    toggle.setAttribute('aria-expanded', String(!closed));
  }
  toggle.setAttribute('aria-expanded', 'true');

  // --- What is on the right ---
  // One change at a time: what was there is closed (and saved) before the next one is made.
  let queue: Promise<void> = Promise.resolve();
  /** Rejects when work does; what comes after it goes on. */
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const done = queue.then(work);
    queue = done.then(() => undefined, () => undefined);
    return done;
  }

  /** Never rejects: when work does, the person is told `failure`. */
  function inTurn(failure: Key, work: () => Promise<void>): Promise<void> {
    return enqueue(work).catch((cause: unknown) => tell(failure, cause));
  }

  /** Says in the bottom bar what failed, until the next thing is opened. */
  function tell(failure: Key, cause: unknown): void {
    console.error(cause);
    message.textContent = say(failure);
  }

  /** Takes the message away when it is one of these. */
  function clearMessage(keys: Key[]): void {
    if (keys.some((key) => message.textContent === say(key))) message.textContent = '';
  }

  /** The file asked for last: one that was asked for before it and is still waiting is not opened. */
  let wanted: string | null = null;
  function open(path: string): Promise<void> {
    wanted = path;
    return inTurn('failed', async () => { if (wanted === path) await show(path); });
  }

  async function openNew(path: string): Promise<void> {
    await open(path);
    // Not when the person has gone on to something else.
    if (shown.file === path && document.activeElement === list) shown.note?.focus();
  }

  /**
   * Empties the right side. When the note there cannot be saved, it stays, with what was typed; the person is told
   * why, and it is given.
   */
  async function close(): Promise<Key | null> {
    try {
      await shown.note?.close();
    } catch (cause) {
      const failure = shown.note?.bar ? 'answerFirst' : 'noteNotClosed';
      tell(failure, cause);
      return failure;
    }
    empty();
    return null;
  }

  function empty(): void {
    shown = NOTHING;
    fileName.textContent = '';
    saveState.textContent = '';
    showViews(null);
    content.replaceChildren();
  }

  // --- The views of a note ---
  /** The one the person chose last: the next note opens in it, unless it is large. TODO(Task 9): in the settings. */
  let wantedView: View = 'preview';
  /** The one that was asked for and is not there yet. */
  let comingView: View | null = null;
  let viewState: ViewState | null = null;

  /** Why a note of this size cannot be shown in a view. */
  const whyNot = (bytes: number): Key => (canShow(bytes, 'preview') ? 'noSplit' : 'sourceOnly');

  /** null: no note is open. */
  function showViews(state: ViewState | null): void {
    viewState = state;
    views.hidden = !state;
    viewNotice.textContent = state?.making ? say('makingPreview') : state?.forced ? say('openedAsSource') : '';
    viewNotice.title = viewNotice.textContent;
    if (!state) return;
    for (const [i, [view]] of VIEWS.entries()) {
      const button = viewButtons[i]!;
      const barred = view !== state.view && !canShow(state.bytes, view);
      button.setAttribute('aria-pressed', String(view === state.view));
      button.disabled = barred;
      button.title = barred ? say(whyNot(state.bytes)) : '';
    }
  }

  async function chooseView(view: View): Promise<void> {
    const { note } = shown;
    if (!note) return;
    comingView = view;
    clearMessage(VIEW_MESSAGES);
    const wasInNote = content.contains(document.activeElement);
    try {
      if (!await note.setView(view)) {
        if (shown.note === note) message.textContent = say(whyNot(viewState!.bytes));
        return;
      }
      wantedView = view;
      // The pane that had the focus is gone. The person may have gone on to somewhere else meanwhile.
      const at = document.activeElement;
      if (shown.note === note && wasInNote && (at === document.body || content.contains(at))) note.focus();
    } catch (cause) {
      tell('viewFailed', cause);
    } finally {
      if (comingView === view) comingView = null;
    }
  }

  function chooseNextView(): void {
    if (!shown.note || !viewState) return;
    const from = comingView ?? shown.note.view;
    const next = nextView(from, viewState.bytes);
    if (next === from) message.textContent = say(whyNot(viewState.bytes));
    else void chooseView(next);
  }

  async function show(path: string, keyboard: 'follows' | 'stays' = 'follows'): Promise<void> {
    message.textContent = '';
    // The note that is open stays as it is, with its undo history.
    if (shown.note?.path !== path && await close()) return;
    tree?.select(path, keyboard);
    if (shown.note) return;
    fileName.textContent = basename(path);
    const host = element('div', 'host');
    content.append(host);
    try {
      shown = { file: path, ...await fill(host, path) };
      // A notice that came while it was being opened found no note to tell.
      void shown.note?.follow();
    } catch (cause) {
      console.error(cause);
      host.replaceChildren(noticeView(say('failed')));
      shown = { file: path, kind: 'failed', note: null };
    }
  }

  /** Puts what path is into host. */
  async function fill(host: HTMLElement, path: string): Promise<{ kind: string; note: Note | null }> {
    const kind = fileKind(path);
    if (kind === 'image') {
      const picture = await pictureView(path);
      if (picture) {
        host.append(picture);
        return { kind, note: null };
      }
      const gone = (await api.read(path)).kind === 'missing';
      host.append(gone ? noticeView(say('missing')) : withOs(say('binary'), path));
      return { kind: gone ? 'missing' : 'binary', note: null };
    }
    if (kind === 'konai') {
      host.append(noticeView(say('konai')));
      return { kind, note: null };
    }
    const file = await api.read(path);
    if (file.kind === 'text') {
      if (kind === 'markdown') return { kind, note: await openShownNote(host, path, file.text) };
      host.append(textView(file.text));
      return { kind, note: null };
    }
    if (file.kind === 'missing') host.append(noticeView(say('missing')));
    else if (file.kind === 'tooLarge') host.append(withOs(say('tooLarge', { size: (file.bytes / 1024 / 1024).toFixed(1) }), path));
    else host.append(withOs(say(file.kind), path));
    return { kind: file.kind, note: null };
  }

  async function openShownNote(host: HTMLElement, path: string, text: string): Promise<Note> {
    /** What was said last of files that were to be pictures in it. */
    let refusal = '';
    const note = await openNote(host, path, text, wantedView, {
      say,
      onState: (state) => {
        saveState.textContent = say(STATE_TEXTS[state]);
        saveState.classList.toggle('failed', state === 'failed');
        // What the person was told of the note is over.
        if (state === 'saved') clearMessage(NOTE_MESSAGES);
      },
      onView: showViews,
      onRefused: (why, more = 0) => {
        if (why === null) {
          if (message.textContent === refusal) message.textContent = '';
          return;
        }
        refusal = more > 0 ? say('morePictures', { first: say(why), count: String(more) }) : say(why);
        message.textContent = refusal;
      },
      onOutsideFailed: (cause) => tell('outsideFailed', cause),
      onUnreadable: () => void inTurn('failed', async () => {
        if (shown.note !== note) return;
        await note.discard();
        empty();
        await show(path, 'stays');
      }),
    });
    return note;
  }

  /** A message with the button that opens the file in the OS's app, or shows it in its folder. */
  function withOs(text: string, path: string): HTMLElement {
    return noticeView(text, osActions({ path, dir: false }, say, { openWithOs, revealInFolder })[0]);
  }

  // --- Changes from the list ---
  /** Does work in its turn. Gives why it was not done (`failure` when it rejects), or null. */
  function change(failure: Key, work: () => Promise<Key | null>): Promise<Key | null> {
    const from = tree;
    return enqueue(async () => {
      // The paths are of the folder that was open when it was asked for.
      if (tree !== from) throw new Error('another folder was opened meanwhile');
      message.textContent = '';
      return work();
    }).catch((cause: unknown) => {
      console.error(cause);
      return failure;
    });
  }

  /**
   * Moves or deletes path. What is open there is saved and closed before, so that nothing is written to the old
   * place later, and opened again: where it is after the change (null: nowhere), or as it was when that failed.
   */
  async function changeEntry(path: string, work: () => Promise<void>, movedTo: string | null): Promise<Key | null> {
    const file = shown.file !== null && isWithin(shown.file, path) ? shown.file : null;
    const failure = file === null ? null : await close();
    if (failure) return failure;
    try {
      await work();
    } catch (cause) {
      if (file !== null) await show(file, 'stays');
      throw cause;
    }
    if (file !== null && movedTo !== null) await show(movedTo + file.slice(path.length));
    return null;
  }

  function create(path: string, dir: boolean): Promise<Key | null> {
    return change('createFailed', async () => {
      await api.create(path, dir);
      return null;
    });
  }

  function rename(from: string, to: string): Promise<Key | null> {
    return change('renameFailed', () => changeEntry(from, () => api.rename(from, to), to));
  }

  /** After asking. There is no input to say a failure under, so the bar says it. */
  async function trash(path: string): Promise<Key | null> {
    const failure = await change('trashFailed', async () => {
      if (!await api.confirm(say('trashQuestion', { name: basename(path) }), say('trashOk'))) return null;
      return changeEntry(path, () => api.trash(path), null);
    });
    if (failure) message.textContent = say(failure);
    return failure;
  }

  function openWithOs(path: string): void {
    api.openWithOs(path).catch((cause: unknown) => tell('openWithOsFailed', cause));
  }

  function revealInFolder(path: string): void {
    api.revealInFolder(path).catch((cause: unknown) => tell('revealFailed', cause));
  }

  // --- The folder ---
  function pickFolder(): Promise<void> {
    return inTurn('folderFailed', async () => {
      message.textContent = '';
      if (!await api.pickFolder()) return;
      // Before the main process changes folders: what is written later would go into the new one.
      if (!await close()) await showProject(await api.openPicked());
    });
  }

  /** The right side must be empty by now. */
  async function showProject(opened: Opened): Promise<void> {
    // Files of the old folder that are still waiting are not opened.
    wanted = null;
    if (opened.root === null) {
      frame.replaceChildren(noticeView(say('welcome'), { label: say('openFolder'), run: () => { void pickFolder(); } }), status);
      return;
    }
    project.textContent = opened.rootName;
    project.title = opened.root;
    // A new element: the old list may still be waiting for a folder it was reading.
    const old = list;
    list = element('div', 'tree');
    old.replaceWith(list);
    tree = createTree(list, lang, { open, openNew, create, rename, trash, openWithOs, revealInFolder });
    frame.replaceChildren(panes, status);
    await tree.refresh();
    if (opened.file !== null) await show(opened.file);
  }

  // --- Keys and the menu bar ---
  window.addEventListener('keydown', (e) => {
    const mod = navigator.platform.startsWith('Mac') ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const key = e.key.toLowerCase();
    const run = !mod || e.altKey ? null
      : key === 'l' && e.shiftKey ? toggleSide
      : key === 's' && !e.shiftKey ? save
      : key === 'f' && !e.shiftKey ? find
      // Shift or not: on some keyboards the letter needs it.
      : key === '/' ? chooseNextView
      : null;
    if (!run) return;
    // Whatever has the focus does not get it as well.
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) run();
  }, { capture: true });

  function save(): void {
    void shown.note?.save();
  }

  function find(): void {
    shown.note?.find();
  }

  /** In the note, but in an ordinary input (a link's address, a picture's caption) on what was typed there. */
  function stepHistory(step: 'undo' | 'redo'): void {
    const at = document.activeElement;
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) document.execCommand(step);
    else shown.note?.[step]();
  }

  api.onMenu((action) => {
    switch (action) {
      case 'openFolder': void pickFolder(); break;
      case 'save': save(); break;
      case 'undo':
      case 'redo': stepHistory(action); break;
      case 'find': find(); break;
      case 'toggleSide': toggleSide(); break;
      case 'preview':
      case 'source':
      case 'split': void chooseView(action); break;
      case 'nextView': chooseNextView(); break;
      default: action satisfies never;
    }
  });

  // Another window may be about to read the file.
  window.addEventListener('blur', () => void shown.note?.pause());

  api.onChanged((paths) => {
    const { note } = shown;
    if (note && paths.some((path) => isWithin(note.path, path))) void note.follow();
    void tree?.follow(paths);
  });

  api.onFlush(async () => {
    try {
      // Not in its turn: a dialog or a slow file may be holding the others up.
      await shown.note?.flush();
      return true;
    } catch (cause) {
      console.error(cause);
      return false;
    }
  });

  await inTurn('folderFailed', async () => showProject(await api.opened()));

  function openedNote(): Note {
    if (!shown.note) throw new Error('no note is open');
    return shown.note;
  }

  installDebug({
    open,
    treeAction: async (action, path, name) => {
      if (!tree) throw new Error('no folder is open');
      return tree.act(action, path, name);
    },
    type: async (text) => typeAtEnd(openedNote().pane, text),
    paste: async (bytes, name) => pasteFile(openedNote().pane, bytes, name),
    drop: async (files) => dropFiles(openedNote().pane, files),
    setView: chooseView,
    find: async (query) => {
      openedNote().find();
      return findIn(app, query);
    },
    bar: () => shown.note?.bar ?? null,
    barAction: (which) => openedNote().answer(which),
    state: () => ({
      file: shown.file,
      kind: shown.kind,
      dirty: shown.note?.dirty ?? false,
      view: shown.note?.view ?? 'preview',
      text: shown.note?.text() ?? null,
      tree: [...app.querySelectorAll<HTMLElement>('.tree [data-path]')].map((row) => row.dataset.path!),
    }),
  });
}
