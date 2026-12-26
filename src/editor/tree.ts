// The file list on the left. A folder is read when it is opened, so a big one costs nothing until then.
import type { Entry } from '../core/api.ts';
import { basename, dirname, isWithin, join, noteName, validName } from '../core/paths.ts';
import { t, type Key, type Lang } from '../core/i18n.ts';
import { showContextMenu, type MenuItem } from './contextMenu.ts';

export type TreeAction = 'newNote' | 'newFolder' | 'rename' | 'delete';

export interface Tree {
  /** Reads dir and the open folders under it again (the whole list without dir). */
  refresh(dir?: string): Promise<void>;
  /** Marks the row of the opened file, opening the folders it is in. */
  select(path: string): void;
  /** For the smoke test: see treeAction in debug.ts. */
  act(action: TreeAction, path: string, name?: string): Promise<string | null>;
}

/** What the list asks for. A change gives why it was not done, or null; it does not reject. */
export interface TreeRequests {
  open(path: string): Promise<void>;
  create(path: string, dir: boolean): Promise<Key | null>;
  rename(from: string, to: string): Promise<Key | null>;
  /** Asks the person first, and tells them a failure. */
  trash(path: string): Promise<Key | null>;
  openWithOs(path: string): void;
}

/** The input that stands in the list, for a new name. */
interface NameInput {
  element: HTMLInputElement;
  /** What Enter does. Gives the reason shown under the input when the name was not taken, or null. */
  enter(): Promise<string | null>;
  close(): void;
}

interface Row { entry: Entry; element: HTMLElement }

export function createTree(host: HTMLElement, lang: Lang, on: TreeRequests): Tree {
  host.setAttribute('role', 'tree');
  host.setAttribute('aria-label', t(lang, 'fileList'));
  host.tabIndex = 0;

  /** The folders to show open. One inside a closed folder stays here, and is open again when that one is. */
  const open = new Set<string>();
  /** What was read of each folder; null when it could not be read. */
  const read = new Map<string, Entry[] | null>();
  let rows: Row[] = [];
  let selected: string | null = null;
  /** The row the keyboard is on. */
  let cursor: string | null = null;
  let input: NameInput | null = null;
  /** The list was to be shown anew while the input stood in it. */
  let stale = false;

  /** The last request for each folder: what an earlier one brings is out of date. */
  const requests = new Map<string, Promise<Entry[] | null>>();

  /** Reads dir. When it is asked for again meanwhile, waits for the last request and gives what that one brings. */
  async function load(dir: string): Promise<Entry[] | null> {
    let request = window.konaiNote.list(dir).catch((cause: unknown) => {
      console.error(cause);
      return null;
    });
    requests.set(dir, request);
    let entries = await request;
    for (let last = requests.get(dir)!; last !== request; last = requests.get(dir)!) {
      request = last;
      entries = await request;
    }
    read.set(dir, entries);
    return entries;
  }

  /** dir and the open folders in it. From the top down: an open folder that is gone is not asked for. */
  async function loadOpen(dir: string): Promise<void> {
    const entries = await load(dir) ?? [];
    await Promise.all(entries.filter((e) => e.dir && open.has(e.path)).map((e) => loadOpen(e.path)));
  }

  async function refresh(dir = ''): Promise<void> {
    await loadOpen(dir);
    render();
  }

  function rowOf(entry: Entry, depth: number): HTMLElement {
    const element = document.createElement('div');
    element.className = 'row';
    element.id = `row-${rows.length}`;
    element.dataset.path = entry.path;
    element.title = entry.name;
    element.style.setProperty('--depth', String(depth));
    element.setAttribute('role', 'treeitem');
    element.setAttribute('aria-level', String(depth + 1));
    if (entry.dir) element.setAttribute('aria-expanded', String(open.has(entry.path)));
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) element.classList.add('faint');
    const name = document.createElement('span');
    name.textContent = entry.name;
    element.append(name);
    return element;
  }

  function render(): void {
    // Moving the input would take the focus from it, and break off a conversion of Japanese input.
    if (input) {
      stale = true;
      return;
    }
    stale = false;
    const elements: HTMLElement[] = [];
    rows = [];
    const add = (dir: string, depth: number): void => {
      const entries = read.get(dir);
      if (entries === null) {
        const note = document.createElement('div');
        note.className = 'row unreadable';
        note.style.setProperty('--depth', String(depth));
        note.textContent = t(lang, 'folderUnreadable');
        elements.push(note);
      }
      for (const entry of entries ?? []) {
        const element = rowOf(entry, depth);
        rows.push({ entry, element });
        elements.push(element);
        if (entry.dir && open.has(entry.path)) add(entry.path, depth + 1);
      }
    };
    add('', 0);
    host.replaceChildren(...elements);
    mark();
  }

  /** Shows which row is selected and which one the keyboard is on. */
  function mark(): void {
    host.removeAttribute('aria-activedescendant');
    for (const { entry, element } of rows) {
      element.setAttribute('aria-selected', String(entry.path === selected));
      element.classList.toggle('cursor', entry.path === cursor);
      if (entry.path === cursor) host.setAttribute('aria-activedescendant', element.id);
    }
  }

  function moveTo(path: string): void {
    cursor = path;
    mark();
    scrollToCursor();
  }

  function scrollToCursor(): void {
    rows.find((row) => row.entry.path === cursor)?.element.scrollIntoView({ block: 'nearest' });
  }

  function openDir(dir: string): void {
    open.add(dir);
    void refresh(dir);
  }

  function closeDir(dir: string): void {
    open.delete(dir);
    render();
  }

  function activate(entry: Entry): void {
    moveTo(entry.path);
    if (!entry.dir) void on.open(entry.path);
    else if (open.has(entry.path)) closeDir(entry.path);
    else openDir(entry.path);
  }

  // --- New, rename, delete ---
  /**
   * Puts an input in place, for a name in dir. own is what has the name now, when there is something. submit makes it
   * so, and gives why that failed. When it is done the input is gone and what has the name now is on the cursor.
   */
  function askName(place: HTMLElement, dir: string, action: Exclude<TreeAction, 'delete'>, own: Entry | null, submit: (path: string) => Promise<Key | null>): NameInput {
    const before = [...place.childNodes];
    const box = document.createElement('span');
    box.className = 'edit-box';
    const element = document.createElement('input');
    element.value = own?.name ?? '';
    element.spellcheck = false;
    element.setAttribute('aria-label', t(lang, action));
    const reason = document.createElement('div');
    reason.className = 'reason';
    reason.setAttribute('role', 'alert');
    box.append(element, reason);
    place.classList.add('edit');
    place.replaceChildren(box);

    let busy = false;
    const typed = (): string => (element.value === own?.name ? own.name : element.value.trim());
    const wanted = (): string => (action === 'newNote' ? noteName(typed()) : typed());

    function problem(): Key | null {
      if (!validName(typed())) return 'badName';
      const name = wanted().toLowerCase();
      const taken = read.get(dir)?.some((e) => e.path !== own?.path && e.name.toLowerCase() === name);
      return taken ? 'nameTaken' : null;
    }

    function say(key: Key | null): string | null {
      const text = key && t(lang, key);
      reason.textContent = text;
      element.setAttribute('aria-invalid', String(key !== null));
      if (key) reason.scrollIntoView({ block: 'nearest' });
      return text;
    }

    function close(): void {
      if (input !== self) return;
      input = null;
      const focused = document.activeElement === element;
      if (own) {
        place.classList.remove('edit');
        place.replaceChildren(...before);
      } else place.remove();
      if (focused) host.focus({ preventScroll: true });
      if (stale) render();
    }

    async function enter(): Promise<string | null> {
      if (busy) return null;
      if (own && typed() === own.name) {
        close();
        return null;
      }
      const wrong = problem();
      if (wrong) return say(wrong);
      const path = join(dir, wanted());
      busy = true;
      element.readOnly = true;
      const failure = await submit(path);
      busy = false;
      element.readOnly = false;
      if (failure) {
        element.focus();
        return say(failure);
      }
      close();
      await refresh(dir);
      moveTo(path);
      return null;
    }

    element.addEventListener('input', () => say(element.value === '' ? null : problem()));
    element.addEventListener('keydown', (e) => {
      // These keys are the conversion's while Japanese is typed.
      if (e.isComposing) return;
      if (e.key === 'Enter') void enter();
      else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
    });
    element.addEventListener('blur', () => {
      // When the window loses the focus the input keeps its own, and stays.
      if (!busy && document.activeElement !== element) close();
    });

    const self: NameInput = { element, enter, close };
    input = self;
    element.focus();
    const dot = element.value.lastIndexOf('.');
    element.setSelectionRange(0, own && !own.dir && dot > 0 ? dot : element.value.length);
    return self;
  }

  /** The input for something new, first in dir; null when dir is gone. */
  async function askNew(action: 'newNote' | 'newFolder', dir: string): Promise<NameInput | null> {
    input?.close();
    if (dir !== '') {
      await reveal(dir);
      open.add(dir);
    }
    await refresh(dir);
    const parent = rows.find((row) => row.entry.path === dir);
    if (dir !== '' && !parent) return null;
    input?.close();
    const place = document.createElement('div');
    place.className = 'row';
    place.style.setProperty('--depth', parent ? parent.element.getAttribute('aria-level') : '0');
    if (parent) parent.element.after(place);
    else host.prepend(place);
    return askName(place, dir, action, null, async (path) => {
      const failure = await on.create(path, action === 'newFolder');
      if (failure === null && action === 'newNote') await on.open(path);
      return failure;
    });
  }

  /** The input in the place of path's name; null when path is gone. */
  async function askRename(path: string): Promise<NameInput | null> {
    input?.close();
    await reveal(path);
    await refresh(dirname(path));
    const row = rows.find((r) => r.entry.path === path);
    if (!row) return null;
    input?.close();
    return askName(row.element, dirname(path), 'rename', row.entry, async (to) => {
      const failure = await on.rename(path, to);
      if (failure === null) {
        const wasOpen = forget(path);
        for (const dir of wasOpen) open.add(to + dir.slice(path.length));
      }
      return failure;
    });
  }

  async function remove(path: string): Promise<string | null> {
    const at = rows.findIndex((row) => row.entry.path === path);
    const failure = await on.trash(path);
    // Also when it failed: it may be gone already.
    await refresh(dirname(path));
    if (!rows.some((row) => row.entry.path === path)) {
      forget(path);
      // The keyboard goes on from the same place.
      const next = rows[Math.min(at, rows.length - 1)];
      if (cursor === path && next) moveTo(next.entry.path);
    }
    return failure && t(lang, failure);
  }

  /** Nothing is at path any more. Gives the folders there that were open. */
  function forget(path: string): string[] {
    const wasOpen = [...open].filter((dir) => isWithin(dir, path));
    for (const dir of wasOpen) open.delete(dir);
    for (const dir of [...read.keys()]) if (isWithin(dir, path)) read.delete(dir);
    if (selected !== null && isWithin(selected, path)) selected = null;
    return wasOpen;
  }

  /** The menu for a row, or for the project's folder where there is none. */
  function showMenu(at: { x: number; y: number }, entry: Entry | null): void {
    const dir = !entry ? '' : entry.dir ? entry.path : dirname(entry.path);
    const items: MenuItem[] = [
      { label: t(lang, 'newNote'), run: () => void askNew('newNote', dir) },
      { label: t(lang, 'newFolder'), run: () => void askNew('newFolder', dir) },
    ];
    if (entry) {
      items.push(
        { label: t(lang, 'rename'), key: 'F2', run: () => void askRename(entry.path) },
        { label: t(lang, 'delete'), key: 'Delete', run: () => void remove(entry.path) },
        { label: t(lang, 'openWithOs'), run: () => on.openWithOs(entry.path) },
      );
      moveTo(entry.path);
      host.classList.add('menu-open');
    }
    showContextMenu(at, items, (focusLeft) => {
      host.classList.remove('menu-open');
      if (!focusLeft) host.focus({ preventScroll: true });
    });
  }

  // --- The mouse and the keys ---
  /** The row an event is on; null on nothing, undefined in the input. */
  function rowAt(e: Event): Row | null | undefined {
    if (!(e.target instanceof Element)) return null;
    if (e.target.closest('.edit')) return undefined;
    const element = e.target.closest('.row');
    return rows.find((row) => row.element === element) ?? null;
  }

  host.addEventListener('click', (e) => {
    const row = rowAt(e);
    if (row) activate(row.entry);
  });

  host.addEventListener('contextmenu', (e) => {
    const row = rowAt(e);
    if (row === undefined) return;
    e.preventDefault();
    showMenu({ x: e.clientX, y: e.clientY }, row?.entry ?? null);
  });

  host.addEventListener('keydown', (e) => {
    // What is typed in the input is not for the list.
    if (e.target !== host) return;
    const current = rows.find((row) => row.entry.path === cursor);
    if (current && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
      e.preventDefault();
      const { left, bottom } = current.element.getBoundingClientRect();
      showMenu({ x: left + 24, y: bottom }, current.entry);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (current && (e.key === 'F2' || e.key === 'Delete')) {
      e.preventDefault();
      // A key held down must not go on to the next row.
      if (!e.repeat) void (e.key === 'F2' ? askRename(current.entry.path) : remove(current.entry.path));
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    const at = rows.findIndex((row) => row.entry.path === cursor);
    if (at < 0) {
      // The keyboard is not in the list yet.
      if (rows[0]) moveTo(rows[0].entry.path);
      return;
    }
    const { entry } = rows[at];
    const isOpen = entry.dir && open.has(entry.path);
    const next = rows[at + 1]?.entry.path;
    if (e.key === 'Enter') activate(entry);
    else if (e.key === 'ArrowUp') moveTo(rows[Math.max(at - 1, 0)].entry.path);
    else if (e.key === 'ArrowDown') moveTo(next ?? entry.path);
    else if (e.key === 'ArrowLeft') {
      if (isOpen) closeDir(entry.path);
      else if (dirname(entry.path) !== '') moveTo(dirname(entry.path));
    } else if (entry.dir && !isOpen) openDir(entry.path);
    else if (next !== undefined && dirname(next) === entry.path) moveTo(next);
  });

  /** Opens the folders that path is in. */
  async function reveal(path: string): Promise<void> {
    const steps = [path];
    for (let dir = dirname(path); dir !== ''; dir = dirname(dir)) steps.unshift(dir);
    let changed = false;
    for (const step of steps) {
      const parent = dirname(step);
      const find = (): Entry | undefined => read.get(parent)?.find((e) => e.path === step);
      if (!find()) {
        // Made after its folder was read, or that was never read.
        await load(parent);
        changed = true;
      }
      if (!find()) break;
      if (step === path || open.has(step)) continue;
      open.add(step);
      await load(step);
      changed = true;
    }
    if (changed) render();
    scrollToCursor();
  }

  return {
    refresh,
    select: (path) => {
      selected = path;
      cursor = path;
      mark();
      void reveal(path);
    },
    act: async (action, path, name = '') => {
      if (action === 'delete') return remove(path);
      const asked = await (action === 'rename' ? askRename(path) : askNew(action, path));
      if (!asked) throw new Error(`not in the list: ${path}`);
      asked.element.value = name;
      return asked.enter();
    },
  };
}
