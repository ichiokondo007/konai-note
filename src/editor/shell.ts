// The window's frame: the file list on the left, what is opened on the right, a bar under both. One thing is
// shown on the right at a time.
import type { MenuAction, Opened, View } from '../core/api.ts';
import { crepeLabels, type Key } from '../core/i18n.ts';
import { basename, dirname, fileKind, isWithin } from '../core/paths.ts';
import type { SaveState } from '../core/saving.ts';
import { nextView } from '../core/view.ts';
import { dropFiles, findIn, installDebug, pasteFile, selectedIn, typeAtEnd } from './debug.ts';
import { keepingFocus } from './keepFocus.ts';
import { listenToKeys } from './keys.ts';
import { createLanguage } from './language.ts';
import { createLastingLine } from './lastingLine.ts';
import { createMessageLine } from './messageLine.ts';
import { createNewNoteHint } from './newNoteHint.ts';
import { openNote, type Note, type ViewState } from './note.ts';
import { osActions } from './osActions.ts';
import { painted } from './painted.ts';
import { createSideEdge } from './sideEdge.ts';
import { createSettingsBar } from './settingsBar.ts';
import { createTextViewer, type TextViewer } from './textViewer.ts';
import { createTree, type Tree } from './tree.ts';
import { createViewButtons, whyNot } from './viewButtons.ts';
import { noticeView, pictureView } from './viewers.ts';

/** What is on the right. kind is a FileKind, a FileContent's kind when that cannot be shown, `failed`, or `none`. text: a file that is only shown. */
interface Shown { file: string | null; kind: string; note: Note | null; text?: TextViewer }
const NOTHING: Shown = { file: null, kind: 'none', note: null };

/** What the bottom bar says of a note. */
const STATE_TEXTS: Record<SaveState, Key> = { saved: 'saved', saving: 'saving', unsaved: 'unsaved', failed: 'saveFailed' };
/** What it says when something about the note did not work. */
const VIEW_MESSAGES: Key[] = ['viewFailed', 'sourceOnly', 'noSplit'];
const NOTE_MESSAGES: Key[] = ['notSavable', 'noteNotClosed', 'chooseAbove', 'answerFirst', 'textCopied', 'copyFailed', 'outsideFailed', ...VIEW_MESSAGES];

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...children);
  return e;
}

export async function startShell(app: HTMLElement): Promise<void> {
  const api = window.konaiNote;
  const first = await api.settings();
  const language = createLanguage(first.lang);
  const { say, label } = language;

  let shown = NOTHING;
  const noteNow = (): Note | null => shown.note;
  let tree: Tree | null = null;

  // --- The frame ---
  const project = element('button', 'project');
  const pick = element('button', '');
  label(() => { pick.textContent = say('openFolderMenu'); });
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
  label(() => {
    toggle.title = say('toggleSide');
    toggle.setAttribute('aria-label', say('toggleSide'));
  });
  toggle.addEventListener('click', toggleSide);
  const views = createViewButtons(language, (view) => void chooseView(view));
  const content = element('div', 'content');
  const main = element('main', 'main', element('div', 'main-top', fileName, views.notice, views.element, toggle), content);
  const hint = createNewNoteHint(content, say, () => void newNote());
  let seesNote = true;
  // Not while a file is on its way.
  const showHint = (): void => hint.show(shown === NOTHING && !seesNote && !content.querySelector('.host'));
  /** Of the note that is open. */
  let saveState: SaveState | null = null;
  const stateText = element('span', 'save-state');
  label(() => {
    showSaveState();
    // The width it always has: see style.css.
    stateText.dataset.texts = Object.values(STATE_TEXTS).map((key) => say(key)).join('\n');
  });
  const pathText = element('span', 'path');
  const message = createMessageLine(language);
  const watchLine = createLastingLine(language, 'watch-lost', 'watchLost', { key: 'watchAgain', run: () => void followFolder() });
  const unprotectedLine = createLastingLine(language, 'unprotected', 'unprotected');
  const settings = createSettingsBar(first, language, {
    onLanguage: () => void relabel(),
    onFailed: (cause) => message.tell('settingsFailed', cause),
    onSaved: () => message.clear(['settingsFailed']),
  });
  const status = element('footer', 'status', stateText, pathText, message.element, unprotectedLine.element, watchLine.element, settings.element);
  const edge = createSideEdge(side, language, { wanted: () => settings.now.sideWidth, onChosen: (width) => settings.change({ sideWidth: width }) });
  const panes = element('div', 'panes', side, edge, main);
  const frame = element('div', 'frame', status);
  app.replaceChildren(frame);

  function toggleSide(): void {
    // The welcome has no list.
    if (!tree) return;
    settings.change({ sidebar: !settings.now.sidebar });
    showSide();
  }
  function showSide(): void {
    side.classList.toggle('closed', !settings.now.sidebar);
    edge.hidden = !settings.now.sidebar;
    toggle.setAttribute('aria-expanded', String(settings.now.sidebar));
  }
  showSide();

  function showSaveState(): void {
    stateText.textContent = saveState ? say(STATE_TEXTS[saveState]) : '';
    stateText.classList.toggle('failed', saveState === 'failed');
  }

  function showPath(path: string): void {
    pathText.textContent = path;
    // The first thing in the bar to be cut.
    pathText.title = path;
    api.showing(path || null).catch((cause: unknown) => console.error(cause));
  }

  /** The frame has the new language already; the rest of the page takes it on in its turn. */
  function relabel(): Promise<void> {
    tree?.relabel();
    if (!tree) showWelcome();
    showHint();
    return keepingFocus(content, noteNow, () => inTurn('viewFailed', async () => {
      await shown.note?.relabel();
      shown.text?.relabel();
      // A message in the place of a file.
      if (shown.file !== null && !shown.note && content.querySelector('.notice')) await showAgain(shown.file);
    }));
  }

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
    return enqueue(work).catch((cause: unknown) => message.tell(failure, cause));
  }

  /** The file asked for last: one that was asked for before it and is still waiting is not opened. */
  let wanted: string | null = null;
  /**
   * What the person wanted when the note could not be saved and left. It goes on when they have found a way out (another
   * name, trying again or giving up), unless they have typed or done something else since. path: the file it is about.
   */
  let goOn: { path: string | null; run(): Promise<void> } | null = null;
  /** Once: two presses on a button must not do it twice. Gives whether there was something. */
  function proceed(): boolean {
    const next = goOn;
    goOn = null;
    void next?.run();
    return next !== null;
  }
  /** Saves the person has asked for that are on their way. */
  let trying = 0;
  function open(path: string): Promise<void> {
    wanted = path;
    goOn = null;
    return inTurn('failed', async () => {
      if (wanted !== path) return;
      message.clear();
      await show(path);
      if (shown.file === path || shown.note?.bar !== 'failed') return;
      goOn = {
        path,
        run: async () => {
          await open(path);
          // From the bar that is gone, back to where it was asked for.
          if (document.activeElement === document.body) list.focus({ preventScroll: true });
        },
      };
    });
  }

  async function openNew(path: string): Promise<void> {
    await open(path);
    // Not when the person has gone on to something else.
    if (shown.file === path && document.activeElement === list) shown.note?.focus();
  }

  /** Does what saves the open note. When it cannot be saved, the person is told why, and it is given. */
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

  /** Empties the right side. When the note there cannot be saved, it stays, with what was typed: see saving. */
  async function close(): Promise<Key | null> {
    const failure = await saving('close');
    if (!failure) empty();
    return failure;
  }

  function empty(): void {
    shown.text?.close();
    shown = NOTHING;
    message.clear(NOTE_MESSAGES);
    fileName.textContent = '';
    showPath('');
    saveState = null;
    showSaveState();
    showViews(null);
    content.replaceChildren();
    showHint();
  }

  // --- The views of a note ---
  /** The one that was asked for and is not there yet. */
  let comingView: View | null = null;
  let viewState: ViewState | null = null;

  /** null: no note is open. */
  function showViews(state: ViewState | null): void {
    viewState = state;
    views.show(state);
  }

  async function chooseView(view: View): Promise<void> {
    const { note } = shown;
    if (!note) return;
    comingView = view;
    message.clear(VIEW_MESSAGES);
    try {
      if (!await keepingFocus(content, noteNow, () => note.setView(view))) {
        if (shown.note === note) message.show(whyNot(viewState!.bytes));
        return;
      }
      // The next note opens in it, unless that is large.
      if (view !== settings.now.view) settings.change({ view });
    } catch (cause) {
      message.tell('viewFailed', cause);
    } finally {
      if (comingView === view) comingView = null;
    }
  }

  /** Its top in the source: the front matter. */
  async function showFrontMatter(): Promise<void> {
    await chooseView('source');
    const { note } = shown;
    if (!note || !('goTo' in note.pane)) return;
    note.pane.goTo(0);
    note.focus();
  }

  function chooseNextView(): void {
    if (!shown.note || !viewState) return;
    const from = comingView ?? shown.note.view;
    const next = nextView(from, viewState.bytes);
    if (next === from) message.show(whyNot(viewState.bytes));
    else void chooseView(next);
  }

  async function show(path: string, keyboard: 'follows' | 'stays' = 'follows'): Promise<void> {
    // The note that is open stays as it is, with its undo history.
    if (shown.note?.path !== path && await close()) return;
    tree?.select(path, keyboard);
    if (shown.note) return;
    fileName.textContent = basename(path);
    showPath(path);
    const host = element('div', 'host');
    // Also in the place of the hint.
    content.replaceChildren(host);
    try {
      shown = { file: path, ...await fill(host, path) };
      // A notice that came while it was being opened found no note to tell.
      void shown.note?.checkFile();
    } catch (cause) {
      console.error(cause);
      host.replaceChildren(noticeView(say('failed')));
      shown = { file: path, kind: 'failed', note: null };
    }
  }

  /** Shows path anew, in the place of what is there of it. */
  async function showAgain(path: string): Promise<void> {
    empty();
    await show(path, 'stays');
  }

  /** Puts what path is into host. */
  async function fill(host: HTMLElement, path: string): Promise<Omit<Shown, 'file'>> {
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
      if (kind === 'markdown') {
        const note = await openShownNote(host, path, file.text);
        // Now, not when something is typed.
        if (file.notSavable) message.show('notSavable');
        return { kind, note };
      }
      const text = createTextViewer(file.text, say);
      host.append(text.element);
      return { kind, note: null, text };
    }
    if (file.kind === 'missing') host.append(noticeView(say('missing')));
    else if (file.kind === 'tooLarge') host.append(withOs(say('tooLarge', { size: (file.bytes / 1024 / 1024).toFixed(1) }), path));
    else host.append(withOs(say(file.kind), path));
    return { kind: file.kind, note: null };
  }

  async function openShownNote(host: HTMLElement, path: string, text: string): Promise<Note> {
    /** Takes away what was said last of files that were to be pictures in it. */
    let forgetRefusal = (): void => {};
    const note = await openNote(host, path, text, settings.now.view, {
      say,
      labels: () => crepeLabels(settings.now.lang),
      onState: (state) => {
        saveState = state;
        showSaveState();
        // What the person was told of the note is over.
        if (state === 'saved') message.clear(NOTE_MESSAGES);
        // Saved by itself: the person may be busy with something else by now.
        if (state === 'unsaved' || (state === 'saved' && trying === 0)) goOn = null;
      },
      onView: showViews,
      onFrontMatter: () => void showFrontMatter(),
      onRefused: (why, more = 0) => {
        if (why === null) forgetRefusal();
        else if (more > 0) forgetRefusal = message.show('morePictures', () => ({ first: say(why), count: String(more) }));
        else forgetRefusal = message.show(why);
      },
      onOutsideFailed: (cause) => message.tell('outsideFailed', cause),
      onMoved: (to) => {
        shown = { ...shown, file: to };
        fileName.textContent = basename(to);
        showPath(to);
        tree?.select(to, 'stays');
        proceed();
      },
      onRetry: () => void save(note),
      onCopy: () => {
        api.copyText(note.text()).then(() => message.show('textCopied'), (cause: unknown) => message.tell('copyFailed', cause));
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
  async function save(note: Note): Promise<void> {
    trying++;
    await note.save();
    trying--;
    if (shown.note === note && note.bar === null) proceed();
  }

  /** After asking: what cannot be saved is dropped, and the file is shown as it is, or what the person wanted before. */
  function giveUp(note: Note): Promise<void> {
    return inTurn('failed', async () => {
      if (shown.note !== note) return;
      const { path } = note;
      const ask = (gone: boolean): Promise<boolean> => api.confirm(say(gone ? 'discardAll' : 'discardConfirm', { name: basename(path) }), say('discardChanges'));
      if (!await note.giveUp(ask)) return;
      empty();
      if (proceed()) return;
      await show(path, 'stays');
      shown.note?.focus();
    });
  }

  /** A message with the button that opens the file in the OS's app, or shows it in its folder. */
  function withOs(text: string, path: string): HTMLElement {
    return noticeView(text, osActions({ path, dir: false }, say, { openWithOs, revealInFolder })[0]);
  }

  // --- Changes from the list ---
  /** Does work in its turn. Gives why it was not done (`failure` when it rejects), or null. */
  function change<T>(failure: Key, work: () => Promise<Key | null | T>): Promise<Key | null | T> {
    const from = tree;
    return enqueue(async () => {
      // The paths are of the folder that was open when it was asked for.
      if (tree !== from) throw new Error('another folder was opened meanwhile');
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
    const file = shown.file !== null && isWithin(shown.file, path) ? shown.file : null;
    if (file !== null) {
      const failure = await saving('flush');
      if (failure) return failure;
      content.inert = true;
    }
    try {
      if (!await work()) return false;
      if (file !== null) {
        await shown.note?.discard();
        empty();
      }
    } finally {
      content.inert = false;
    }
    // It is not there any more.
    if (goOn?.path && isWithin(goOn.path, path)) goOn = null;
    if (file !== null && movedTo !== null) await show(movedTo + file.slice(path.length));
    return null;
  }

  /** Asks for its name in the list: beside the open note, or in the project's folder. */
  async function newNote(): Promise<void> {
    if (!tree) return pickFolder();
    // The input is in the list.
    if (!settings.now.sidebar) toggleSide();
    await tree.newNote(shown.note ? dirname(shown.note.path) : '');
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

  function openWithOs(path: string): void {
    api.openWithOs(path).catch((cause: unknown) => message.tell('openWithOsFailed', cause));
  }

  function revealInFolder(path: string): void {
    api.revealInFolder(path).catch((cause: unknown) => message.tell('revealFailed', cause));
  }

  // --- The folder ---
  function pickFolder(): Promise<void> {
    return inTurn('folderFailed', async () => {
      message.clear();
      goOn = null;
      if (await api.pickFolder()) await openPicked();
    });
  }

  async function openPicked(): Promise<void> {
    // Before the main process changes folders: what is written later would go into the new one.
    if (await close()) {
      if (shown.note?.bar === 'failed') goOn = { path: null, run: () => inTurn('folderFailed', openPicked) };
      return;
    }
    await showProject(await api.openPicked());
    followSoon().catch((cause: unknown) => console.error(cause));
  }

  /** What the welcome says. */
  let welcome = (): string => say('welcome');
  function showWelcome(): void {
    frame.replaceChildren(noticeView(welcome(), { label: say('openFolder'), run: () => { void pickFolder(); } }), status);
  }

  function listed(sees: boolean): void {
    if (sees === seesNote) return;
    seesNote = sees;
    showHint();
  }

  /** The right side must be empty by now. */
  async function showProject(opened: Opened): Promise<void> {
    // Files of the old folder that are still waiting are not opened.
    wanted = null;
    watchLine.show(false);
    unprotectedLine.show(!opened.sandboxed);
    const { fullPathNeeded, notFound } = opened;
    welcome = () => (notFound === null ? say(fullPathNeeded ? 'fullPathNeeded' : 'welcome') : say('notFound', { path: notFound }));
    if (opened.root === null) return showWelcome();
    project.textContent = opened.rootName;
    project.title = opened.root;
    // A new element: the old list may still be waiting for a folder it was reading.
    const old = list;
    list = element('div', 'tree');
    old.replaceWith(list);
    seesNote = true;
    showHint();
    tree = createTree(list, say, { open, openNew, create, rename, trash, openWithOs, revealInFolder, listed });
    frame.replaceChildren(panes, status);
    await tree.refresh();
    if (opened.file !== null) await show(opened.file);
  }

  /** Follows the changes in the folder from now on. What was changed before that is looked for: no one tells of it. */
  async function followFolder(): Promise<void> {
    const from = tree;
    const now = await api.follow();
    if (!from || tree !== from) return;
    watchLine.show(!now);
    if (!now) return;
    void shown.note?.checkFile();
    // What is in the project's folder, and in all that are open.
    void tree.refreshAround(['']);
  }

  /** followFolder, when what the folder was opened with can be seen: the main process may be busy with it for a second. */
  async function followSoon(): Promise<void> {
    if (!tree) return;
    await painted();
    await followFolder();
  }

  // --- Keys and the menu bar ---
  /** In the note, but in an ordinary input (a link's address, a picture's caption) on what was typed there. */
  function stepHistory(step: 'undo' | 'redo'): void {
    const at = document.activeElement;
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) document.execCommand(step);
    else shown.note?.[step]();
  }

  function act(action: MenuAction): void {
    switch (action) {
      case 'newNote': void newNote(); break;
      case 'openFolder': void pickFolder(); break;
      case 'save': if (shown.note) void save(shown.note); break;
      case 'undo':
      case 'redo': stepHistory(action); break;
      case 'find': (shown.note ?? shown.text)?.find(); break;
      case 'toggleSide': toggleSide(); break;
      case 'preview':
      case 'source':
      case 'split': void chooseView(action); break;
      case 'nextView': chooseNextView(); break;
      case 'textLarger': settings.resize(1); break;
      case 'textSmaller': settings.resize(-1); break;
      case 'textNormal': settings.resize(0); break;
      default: action satisfies never;
    }
  }
  listenToKeys(act);
  api.onMenu(act);

  // Another window may be about to read the file.
  window.addEventListener('blur', () => void shown.note?.pause());

  api.onChanged((paths) => {
    const { note } = shown;
    if (note && paths.some((path) => isWithin(note.path, path))) void note.checkFile();
    void tree?.refreshAround(paths);
  });

  api.onFollowLost(() => watchLine.show(true));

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

  // For the smoke test: not in the app that ships (scripts/bundles.mjs).
  KONAI_NOTE_DEBUG: installDebug({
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
    selected: () => selectedIn(openedNote().pane),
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
  followSoon().catch((cause: unknown) => console.error(cause));
}
