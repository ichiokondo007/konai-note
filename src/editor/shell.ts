// The window's frame: the file list on the left, what is opened on the right, a bar under both. One thing is
// shown on the right at a time.
import type { Opened } from '../core/api.ts';
import { langOf, t, type Key } from '../core/i18n.ts';
import { basename, fileKind } from '../core/paths.ts';
import { installDebug } from './debug.ts';
import { openNote, type Note } from './note.ts';
import { createTree, type Tree } from './tree.ts';
import { noticeView, pictureView, textView } from './viewers.ts';

/** What is on the right. kind is a FileKind, a FileContent's kind when that cannot be shown, `failed`, or `none`. */
interface Shown { file: string | null; kind: string; note: Note | null }
const NOTHING: Shown = { file: null, kind: 'none', note: null };

function element(tag: string, className: string, ...children: Node[]): HTMLElement {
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
  project.addEventListener('click', () => menu.togglePopover());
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
  const frame = element('div', 'frame', element('div', 'panes', side, main), element('footer', 'status'));

  function toggleSide(): void {
    const closed = side.classList.toggle('closed');
    toggle.setAttribute('aria-expanded', String(!closed));
  }
  toggle.setAttribute('aria-expanded', 'true');

  // --- What is on the right ---
  // One change at a time: what was there is closed (and saved) before the next one is made.
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = queue.then(work);
    queue = done.catch(() => undefined);
    return done;
  }

  /** The file asked for last: one that was asked for before it and is still waiting is not opened. */
  let wanted: string | null = null;
  function open(path: string): Promise<void> {
    wanted = path;
    return inTurn(async () => { if (wanted === path) await show(path); });
  }

  async function close(): Promise<void> {
    await shown.note?.close();
    shown = NOTHING;
    fileName.textContent = '';
    content.replaceChildren();
  }

  async function show(path: string): Promise<void> {
    tree?.select(path);
    // The note that is open stays as it is, with its undo history.
    if (shown.note?.path === path) return;
    await close();
    fileName.textContent = basename(path);
    const host = element('div', 'host');
    content.append(host);
    try {
      shown = { file: path, ...await fill(host, path) };
    } catch {
      host.replaceChildren(noticeView(say('failed')));
      shown = { file: path, kind: 'failed', note: null };
    }
  }

  /** Puts what path is into host. */
  async function fill(host: HTMLElement, path: string): Promise<{ kind: string; note: Note | null }> {
    const kind = fileKind(path);
    if (kind === 'image') {
      host.append(pictureView(path, () => host.replaceChildren(withOs(say('binary'), path))));
      return { kind, note: null };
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
  function withOs(message: string, path: string): HTMLElement {
    const view = noticeView(message, {
      label: say('openWithOs'),
      run: () => {
        api.openWithOs(path).catch(() => view.replaceWith(noticeView(say('openWithOsFailed'))));
      },
    });
    return view;
  }

  // --- The folder ---
  function pickFolder(): Promise<void> {
    return inTurn(async () => {
      // Before the main process changes folders: what is written later would go into the new one.
      await shown.note?.flush();
      const opened = await api.pickFolder();
      if (opened) await showProject(opened);
    });
  }

  async function showProject(opened: Opened): Promise<void> {
    wanted = null;
    await close();
    if (opened.root === null) {
      app.replaceChildren(noticeView(say('welcome'), { label: say('openFolder'), run: () => { void pickFolder(); } }));
      return;
    }
    project.textContent = opened.rootName;
    project.title = opened.root;
    // A new element: the old list may still be waiting for a folder it was reading.
    const old = list;
    list = element('div', 'tree');
    old.replaceWith(list);
    tree = createTree(list, lang, { open: (path) => { void open(path); } });
    app.replaceChildren(frame);
    await tree.refresh();
    if (opened.file !== null) await show(opened.file);
  }

  // Taken before the editor gets it, where Ctrl+B would be bold.
  window.addEventListener('keydown', (e) => {
    const mod = navigator.platform.startsWith('Mac') ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'b') return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggleSide();
  }, { capture: true });
  api.onMenu((action) => {
    if (action === 'openFolder') void pickFolder();
    else toggleSide();
  });

  const start = await api.opened();
  await inTurn(() => showProject(start));

  installDebug({
    open,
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
