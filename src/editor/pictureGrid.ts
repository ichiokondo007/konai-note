// The cards of a folder with pictures: one for each, with its name. A drawing of konai-draw is marked, and has a card
// before its picture is made. Only the pictures near what is seen are loaded, and those that are far again are let go: a
// folder may have thousands. Not loading="lazy": that says neither how far ahead it loads, nor lets anything go.
import type { Entry } from '../core/api.ts';
import { saidInstead } from '../core/drawings.ts';
import type { Key } from '../core/i18n.ts';
import { basename, dirname, isWithin } from '../core/paths.ts';
import { cardAfter, nextTo, picturesIn, type Picture } from '../core/pictures.ts';
import { showContextMenu } from './contextMenu.ts';
import { element } from './dom.ts';
import type { Drawings } from './drawings.ts';
import { createQueue } from './queue.ts';
import { newAssetUrl, noticeView } from './viewers.ts';

export interface PictureGrid {
  readonly element: HTMLElement;
  /** These files, or what is in these folders, may be others now: only the cards of them are loaded again. */
  changed(paths: string[]): void;
  /** The language is another one. */
  relabel(): void;
  /** To be called when it is taken off the screen: nothing is loaded or held for it any more. */
  close(): void;
}

export interface PictureGridHost {
  readonly drawings: Drawings;
  say(key: Key): string;
  onOpen(path: string): void;
  /** The picture is to go into the clipboard. */
  onCopy(path: string): void;
}

/** How long after a read of the folder that failed it is tried again, and twice as long each time after that, up to the second. */
const AGAIN_MS = 1000;
const AGAIN_AT_MOST_MS = 60_000;

interface Card {
  readonly element: HTMLElement;
  readonly picture: Picture;
  /** What is known of the picture now. */
  show(now: Picture): void;
  /** Near what is seen, or far from it. */
  near(isSo: boolean): void;
  /**
   * Loads the picture again, if it is near. The old one stays until the new one is there; and one that is on its way is
   * not broken off: where much changes, none would ever come to its end.
   */
  renew(): void;
  relabel(): void;
  close(): void;
}

function createCard(picture: Picture, say: (key: Key) => string): Card {
  const name = basename(picture.path);
  const place = element('div', 'card-picture');
  const nameText = element('span', 'card-name');
  nameText.textContent = name;
  const card = element('div', 'card', place, nameText);
  card.dataset.path = picture.path;
  card.title = name;
  card.tabIndex = -1;
  card.setAttribute('role', 'option');
  const mark = element('span', 'card-mark');
  mark.textContent = '✎';

  let isNear = false;
  let img: HTMLImageElement | null = null;
  /** The one that is being loaded. */
  let coming: HTMLImageElement | null = null;
  /** The file was changed since that was begun. */
  let isDue = false;
  /** What stands in the place of the picture. */
  let said: Key | null = null;

  /** null: the picture is to be shown. isThere: whether its file can be. */
  function textFor(isThere: boolean): Key | null {
    const key = saidInstead(picture.drawing, isThere);
    // The list has it.
    return key === 'imageNotFound' ? 'binary' : key;
  }

  function label(): void {
    card.setAttribute('aria-label', [name, picture.drawing ? say('drawing') : '', said ? say(said) : ''].filter(Boolean).join(' — '));
  }

  function put(next: HTMLImageElement | Key | null): void {
    img?.removeAttribute('src');
    [img, said] = typeof next === 'string' ? [null, next] : [next, null];
    if (said) {
      const text = element('span', 'card-said');
      text.textContent = say(said);
      place.replaceChildren(text);
    } else place.replaceChildren(...(img ? [img] : []));
    label();
  }

  function stopLoading(): void {
    coming?.removeAttribute('src');
    coming = null;
    isDue = false;
  }

  function load(): void {
    stopLoading();
    const instead = textFor(picture.isThere);
    if (instead !== null) return instead === said ? undefined : put(instead);
    const next = new Image();
    next.alt = '';
    // A press that slips a little is still a press.
    next.draggable = false;
    // One that takes the place of another is not to be seen before it is decoded.
    next.decoding = img ? 'sync' : 'async';
    coming = next;
    const loaded = (isThere: boolean): void => {
      if (coming !== next) return;
      coming = null;
      const key = textFor(isThere);
      if (key === null) put(next);
      // It may be half written: the old one stays when it is loaded again at once.
      else if (key !== said && !(isDue && img)) put(key);
      if (isDue) load();
    };
    next.addEventListener('load', () => loaded(true));
    next.addEventListener('error', () => loaded(false));
    next.src = newAssetUrl(picture.path);
  }

  function renew(): void {
    if (!isNear) return;
    if (coming && textFor(picture.isThere) === null) isDue = true;
    else load();
  }

  function show(now: Picture): void {
    const wasThere = picture.isThere;
    picture = now;
    if (!now.drawing) mark.remove();
    else if (!mark.isConnected) card.append(mark);
    label();
    // What is on its way goes by what is known when it is there.
    if (now.isThere !== wasThere || textFor(now.isThere) !== null || (!coming && textFor(img !== null) !== said)) renew();
  }
  show(picture);

  return {
    element: card,
    get picture() { return picture; },
    show,
    near: (isSo) => {
      if (isSo === isNear) return;
      isNear = isSo;
      if (isSo) return load();
      stopLoading();
      if (img) put(null);
    },
    renew,
    relabel: () => (said ? put(said) : label()),
    close: () => {
      stopLoading();
      img?.removeAttribute('src');
    },
  };
}

/** from: the picture that was seen by itself before, from which the person comes back to its card. */
export function createPictureGrid(dir: string, from: string | null, { drawings, say, onOpen, onCopy }: PictureGridHost): PictureGrid {
  const list = element('div', 'cards');
  list.setAttribute('role', 'listbox');
  const nameList = (): void => list.setAttribute('aria-label', say('pictures'));
  nameList();
  const scroller = element('div', 'pictures', list);
  // It has the keyboard when the last card is gone.
  scroller.tabIndex = -1;

  const cards = new Map<string, Card>();
  /** Their paths, as they are on the page. */
  let order: string[] = [];
  /** The card that Tab goes to: only one, and the arrow keys go on from there. */
  let current = from;
  /** What was read of dir; null: nothing yet. */
  let entries: Entry[] | null = null;
  let closed = false;

  // Half as much again above and below what is seen.
  const watcher = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) {
      const card = cards.get((target as HTMLElement).dataset.path!);
      if (card?.element === target) card.near(isIntersecting);
    }
  }, { root: scroller, rootMargin: '50% 0px' });

  function setCurrent(path: string | null): void {
    if (current !== null && cards.has(current)) cards.get(current)!.element.tabIndex = -1;
    current = path;
    if (path !== null) cards.get(path)!.element.tabIndex = 0;
  }

  function focusCurrent(options?: FocusOptions): void {
    ((current === null ? undefined : cards.get(current)?.element) ?? scroller).focus(options);
  }

  /** Puts the cards on the page that there are to be now. Those that stay are not touched: they keep focus and place. */
  function put(): void {
    if (closed || !entries) return;
    const wasOnCard = list.contains(document.activeElement);
    const wasAtNothing = document.activeElement === scroller && order.length === 0;
    const pictures = picturesIn(dir, entries, drawings.all, navigator.platform);
    order = pictures.map(({ path }) => path);
    const kept = new Set(order);
    for (const [path, card] of [...cards]) {
      if (kept.has(path)) continue;
      watcher.unobserve(card.element);
      card.close();
      card.element.remove();
      cards.delete(path);
    }
    let next = list.firstElementChild;
    for (const picture of pictures) {
      let card = cards.get(picture.path);
      if (card) card.show(picture);
      else {
        card = createCard(picture, say);
        cards.set(picture.path, card);
        watcher.observe(card.element);
      }
      if (card.element === next) next = next.nextElementSibling;
      else list.insertBefore(card.element, next);
    }
    setCurrent(current === null ? order[0] ?? null : cards.has(current) ? current : nextTo(current, order));
    showNone();
    if ((wasOnCard && !list.contains(document.activeElement)) || wasAtNothing) focusCurrent({ preventScroll: true });
  }

  /** Says that there is no picture, or that it is not known, when it is so. */
  function showNone(): void {
    if (order.length === 0) scroller.replaceChildren(noticeView(say(entries ? 'noPictures' : 'folderUnreadable')));
    else if (!list.isConnected) scroller.replaceChildren(list);
  }

  /** What the notices were about since dir was last read. */
  let changes = new Set<string>();
  let isWaiting = false;
  /** The next try, when it could not be read, and how long that waits. */
  let again = 0;
  let wait = AGAIN_MS;
  const inOrder = createQueue();
  /** Reads dir, after what is being read; asked for several times until then, once. */
  function read(): void {
    if (isWaiting) return;
    isWaiting = true;
    clearTimeout(again);
    void inOrder(async () => {
      isWaiting = false;
      if (closed) return;
      const about = changes;
      changes = new Set();
      const isFirst = entries === null;
      try {
        entries = await entriesOf();
        if (closed) return;
        wait = AGAIN_MS;
        put();
        renew(about);
      } catch (cause) {
        if (closed) return;
        console.error(cause);
        // The cards that are there stay as they are. No one tells when it can be read again.
        for (const path of about) changes.add(path);
        again = window.setTimeout(() => {
          wait = Math.min(wait * 2, AGAIN_AT_MOST_MS);
          read();
        }, wait);
        if (entries) put();
        else showNone();
      }
      if (isFirst && from !== null) comeBack();
    });
  }

  /** What is in dir: nothing when it is gone. Rejects when that cannot be told now. */
  async function entriesOf(): Promise<Entry[]> {
    try {
      return await window.konaiNote.list(dir);
    } catch (cause) {
      // A folder cannot be read as a file: what can, or is missing, is none.
      if (await window.konaiNote.read(dir).then(() => true, () => false)) return [];
      throw cause;
    }
  }

  /** The person comes from the picture that was seen by itself. */
  function comeBack(): void {
    // They may have gone on to somewhere else meanwhile.
    if ([document.body, scroller].includes(document.activeElement as HTMLElement)) focusCurrent({ preventScroll: true });
    if (current !== null) cards.get(current)?.element.scrollIntoView({ block: 'center' });
  }

  /** Whether a path, in small letters, is dir or a folder that dir is in. */
  const isAll = (path: string): boolean => isWithin(dir.toLowerCase(), path);
  /** Loads those again that the paths are about. */
  function renew(about: Set<string>): void {
    const all = [...about].some(isAll);
    for (const [path, card] of cards) if (all || about.has(path.toLowerCase())) card.renew();
  }

  read();
  const stopDrawings = drawings.onChange(() => {
    // That a picture was made is told before its file is: not to say meanwhile that there is none, it is looked for.
    if ([...cards.values()].some(({ picture }) => picture.drawing?.making && !picture.isThere)) read();
    else put();
  });

  // --- The mouse and the keys ---
  const pathAt = (e: Event): string | null => (e.target instanceof Element ? e.target.closest<HTMLElement>('.card')?.dataset.path ?? null : null);

  list.addEventListener('focusin', (e) => {
    const path = pathAt(e);
    if (path !== null) setCurrent(path);
  });
  list.addEventListener('click', (e) => {
    const path = pathAt(e);
    if (path !== null) onOpen(path);
  });
  list.addEventListener('keydown', (e) => {
    const path = pathAt(e);
    if (path === null || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) onOpen(path);
      return;
    }
    const all = [...list.children] as HTMLElement[];
    const nextRow = all.findIndex((card) => card.offsetTop !== all[0]!.offsetTop);
    const to = cardAfter(e.key, order.indexOf(path), order.length, nextRow < 0 ? order.length : nextRow);
    if (to === null) return;
    e.preventDefault();
    all[to]!.focus();
  });
  list.addEventListener('contextmenu', (e) => {
    const path = pathAt(e);
    const card = path === null ? undefined : cards.get(path);
    if (!card) return;
    e.preventDefault();
    const { path: picture, isThere, drawing } = card.picture;
    const { left, top } = card.element.getBoundingClientRect();
    showContextMenu(e.button === 2 ? { x: e.clientX, y: e.clientY } : { x: left + 24, y: top + 24 }, [
      ...(isThere ? [{ label: say('menuCopy'), run: () => onCopy(picture) }] : []),
      ...(drawing ? [{ label: say('redraw'), run: () => drawings.redraw(drawing) }] : []),
    ], (focusLeft) => { if (!focusLeft && !closed) focusCurrent({ preventScroll: true }); });
  });

  return {
    element: scroller,
    changed: (paths) => {
      // Windows finds a file by its name in other capitals, too; elsewhere, one picture more is loaded again.
      const about = paths.map((path) => path.toLowerCase()).filter((path) => isAll(path) || dirname(path) === dir.toLowerCase());
      if (about.length === 0) return;
      for (const path of about) changes.add(path);
      wait = AGAIN_MS;
      read();
    },
    relabel: () => {
      nameList();
      for (const card of cards.values()) card.relabel();
      if (scroller.querySelector('.notice')) showNone();
    },
    close: () => {
      closed = true;
      clearTimeout(again);
      stopDrawings();
      watcher.disconnect();
      for (const card of cards.values()) card.close();
      cards.clear();
    },
  };
}
