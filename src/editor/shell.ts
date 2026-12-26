// The window's frame: the file list on the left, what is opened on the right, a bar under both. One thing is
// shown on the right at a time.
import type { Opened } from '../core/api.ts';
import { langOf, t, type Key } from '../core/i18n.ts';
import { basename, fileKind, isWithin } from '../core/paths.ts';
import { installDebug } from './debug.ts';
import { openNote, type Note } from './note.ts';
import { createTree, type Tree } from './tree.ts';
import { noticeView, pictureView, textView } from './viewers.ts';

/** What is on the right. kind is a FileKind, a FileContent's kind when that cannot be shown, `failed`, or `none`. */
interface Shown { file: string | null; kind: string; note: Note | null }
const NOTHING: Shown = { file: null, kind: 'none', note: null };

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
  const content = element('div', 'content');
  const main = element('main', 'main', element('div', 'main-top', fileName, toggle), content);
  // TODO(Task 6, Task 9): the state of saving and the path on the left, the settings on the right.
  const message = element('span', 'message');
  message.setAttribute('role', 'status');
  const status = element('footer', 'status', message);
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

  /** Empties the right side. false when the note there could not be saved: it stays, with what was typed. */
  async function close(): Promise<boolean> {
    try {
      await shown.note?.close();
    } catch (cause) {
      tell('noteNotClosed', cause);
      return false;
    }
    shown = NOTHING;
    fileName.textContent = '';
    content.replaceChildren();
    return true;
  }

  async function show(path: string, keyboard: 'follows' | 'stays' = 'follows'): Promise<void> {
    message.textContent = '';
    // The note that is open stays as it is, with its undo history.
    if (shown.note?.path !== path && !await close()) return;
    tree?.select(path, keyboard);
    if (shown.note) return;
    fileName.textContent = basename(path);
    const host = element('div', 'host');
    content.append(host);
    try {
      shown = { file: path, ...await fill(host, path) };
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
      if (kind === 'markdown') return { kind, note: await openNote(host, path, file.text) };
      host.append(textView(file.text));
      return { kind, note: null };
    }
    if (file.kind === 'missing') host.append(noticeView(say('missing')));
    else if (file.kind === 'tooLarge') host.append(withOs(say('tooLarge', { size: (file.bytes / 1024 / 1024).toFixed(1) }), path));
    else host.append(withOs(say(file.kind), path));
    return { kind: file.kind, note: null };
  }

  /** A message with the button that opens the file in the OS's app. */
  function withOs(text: string, path: string): HTMLElement {
    return noticeView(text, {
      label: say('openWithOs'),
      run: () => openWithOs(path),
    });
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
    if (file !== null && !await close()) return 'noteNotClosed';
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

  // --- The folder ---
  function pickFolder(): Promise<void> {
    return inTurn('folderFailed', async () => {
      message.textContent = '';
      if (!await api.pickFolder()) return;
      // Before the main process changes folders: what is written later would go into the new one.
      if (await close()) await showProject(await api.openPicked());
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
    tree = createTree(list, lang, { open, openNew, create, rename, trash, openWithOs });
    frame.replaceChildren(panes, status);
    await tree.refresh();
    if (opened.file !== null) await show(opened.file);
  }

  // --- Keys and the menu bar ---
  window.addEventListener('keydown', (e) => {
    const mod = navigator.platform.startsWith('Mac') ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'l') return;
    // Whatever has the focus does not get it as well.
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggleSide();
  }, { capture: true });

  /** In the note, but in an ordinary input (a link's address, a picture's caption) on what was typed there. */
  function stepHistory(step: 'undo' | 'redo'): void {
    const at = document.activeElement;
    if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) document.execCommand(step);
    else shown.note?.[step]();
  }

  api.onMenu((action) => {
    switch (action) {
      case 'openFolder': void pickFolder(); break;
      case 'undo':
      case 'redo': stepHistory(action); break;
      case 'toggleSide': toggleSide(); break;
      default: action satisfies never;
    }
  });

  await inTurn('folderFailed', async () => showProject(await api.opened()));

  installDebug({
    open,
    treeAction: async (action, path, name) => {
      if (!tree) throw new Error('no folder is open');
      return tree.act(action, path, name);
    },
    state: () => ({
      file: shown.file,
      kind: shown.kind,
      dirty: shown.note?.dirty ?? false,
      view: 'preview',
      text: shown.note?.text() ?? null,
      tree: [...app.querySelectorAll<HTMLElement>('.tree [data-path]')].map((row) => row.dataset.path!),
    }),
  });
}
