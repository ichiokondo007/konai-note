// The file list on the left. A folder is read when it is opened, so a big one costs nothing until then.
import type { Entry } from '../core/api.ts';
import { dirname } from '../core/paths.ts';
import { t, type Lang } from '../core/i18n.ts';

export interface Tree {
  /** Reads dir and the open folders under it again (the whole list without dir). */
  refresh(dir?: string): Promise<void>;
  /** Marks the row of the opened file, opening the folders it is in. */
  select(path: string): void;
}

interface Row { entry: Entry; element: HTMLElement }

export function createTree(host: HTMLElement, lang: Lang, on: { open(path: string): void }): Tree {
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

  /** The last request for each folder: what an earlier one brings after it is out of date. */
  const requests = new Map<string, symbol>();

  async function load(dir: string): Promise<Entry[] | null> {
    const request = Symbol();
    requests.set(dir, request);
    const entries = await window.konaiNote.list(dir).catch((cause: unknown) => {
      console.error(cause);
      return null;
    });
    if (requests.get(dir) === request) read.set(dir, entries);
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
    if (!entry.dir) on.open(entry.path);
    else if (open.has(entry.path)) closeDir(entry.path);
    else openDir(entry.path);
  }

  host.addEventListener('click', (e) => {
    const element = e.target instanceof Element ? e.target.closest('.row') : null;
    const row = rows.find((r) => r.element === element);
    if (row) activate(row.entry);
  });

  host.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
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
    const dirs: string[] = [];
    for (let dir = dirname(path); dir !== ''; dir = dirname(dir)) dirs.unshift(dir);
    let changed = false;
    for (const dir of dirs) {
      const siblings = read.get(dirname(dir)) ?? await load(dirname(dir));
      if (!siblings?.some((e) => e.dir && e.path === dir)) break;
      if (open.has(dir)) continue;
      open.add(dir);
      await load(dir);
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
  };
}
