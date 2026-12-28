// The pictures of a note: what is shown for each, and how a pasted or dropped file becomes one. What is shown never
// gets into the Markdown.
import type { Drawing } from '../core/api.ts';
import { bytesIn, isPicture, nameOfCopy } from '../core/copiedPicture.ts';
import { saidInstead } from '../core/drawings.ts';
import type { Key } from '../core/i18n.ts';
import { imageName, type NoteImage } from '../core/imageName.ts';
import { ASSET } from '../core/mayWrite.ts';
import { basename, fileKind, isExternal, isWithin, relativeLink, resolveLink, uniqueName } from '../core/paths.ts';
import { showContextMenu } from './contextMenu.ts';
import type { CopiedPicture } from './copiedPicture.ts';
import type { Drawings } from './drawings.ts';
import type { Pasted } from './files.ts';
import { createQueue } from './queue.ts';
import { assetUrl } from './viewers.ts';

const MAX_BYTES = 20 * 1024 * 1024;

/** Why a file was not put into the note: key is what the person is told. Nothing went wrong in the app. */
class Refused extends Error {
  readonly key: Key;
  constructor(key: Key) {
    super(key);
    this.key = key;
  }
}

/** The names in asset/; none when it is not there yet. */
async function assetNames(): Promise<Set<string>> {
  const api = window.konaiNote;
  // A folder cannot be read: that rejects.
  const kind = await api.read(ASSET).then((file) => file.kind, () => 'folder');
  if (kind === 'missing') return new Set();
  if (kind !== 'folder') throw new Refused('assetIsFile');
  return new Set((await api.list(ASSET)).map((entry) => entry.name));
}

const inTurn = createQueue();

/** Puts a picture into asset/, under a name that is free there, and gives the link to it as seen from the note. */
export function saveToAsset(noteFile: string, name: string, bytes: Uint8Array): Promise<string> {
  // One at a time: two of the same name must not both find it free.
  return inTurn(async () => {
    const taken = await assetNames();
    for (;;) {
      const free = uniqueName(name, taken);
      const path = `${ASSET}/${free}`;
      const made = await window.konaiNote.createFile(path, bytes);
      if (made === true) return relativeLink(noteFile, path);
      if (made !== false) throw new Error(made);
      // Something else has taken it just now.
      taken.add(free);
    }
  });
}

/** The link to write for a pasted or dropped file. A picture that is in the project already is not copied. */
export async function linkFor(noteFile: string, file: File): Promise<string> {
  const api = window.konaiNote;
  const from = api.pathOf(file);
  // A picture in the clipboard has no name of its own; the browser calls it this.
  const nameless = from === '' && file.name === 'image.png';
  const name = imageName({ name: nameless ? '' : file.name, type: file.type }, new Date());
  if (name === null) throw new Refused('notPicture');
  const here = from === '' ? null : await api.relativePath(from);
  if (here !== null && fileKind(here) === 'image') {
    const link = relativeLink(noteFile, here);
    // A name that cannot be linked (one with `:`) is copied under another.
    if (resolveLink(noteFile, link) === here) return link;
  }
  if (file.size > MAX_BYTES) throw new Refused('pictureTooLarge');
  return saveToAsset(noteFile, name, new Uint8Array(await file.arrayBuffer()));
}

/** The link to write for a picture that was copied in this app: to itself, or to a copy when it is not in this folder. */
async function linkForCopied(noteFile: string, { html, path, type, base64 }: CopiedPicture): Promise<string> {
  const here = await window.konaiNote.copiedPicture(html);
  if (here !== null) return relativeLink(noteFile, here);
  const own = nameOfCopy(path, type);
  const name = own === null ? null : imageName({ name: own, type }, new Date());
  if (name === null) throw new Refused('notPicture');
  if (bytesIn(base64) > MAX_BYTES) throw new Refused('pictureTooLarge');
  const bytes = Uint8Array.fromBase64(base64);
  if (!isPicture(bytes, type)) throw new Refused('notPicture');
  return saveToAsset(noteFile, name, bytes);
}

/** A picture with a text in it, to stand in the place of one. */
function placeholder(text: string, detail = ''): string {
  const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const line = (y: number, size: number, kind: string, s: string): string =>
    `<text x="180" y="${y}" font-size="${size}" class="${kind}" text-anchor="middle" font-family="system-ui, sans-serif">${escape(s)}</text>`;
  // The colours of the page do not get in here, but its theme does.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="100">
<style>rect { fill: #f7f8f9; stroke: #c9ced3 } text { fill: #4b5563 } .detail { fill: #6b7280 }
@media (prefers-color-scheme: dark) { rect { fill: #232629; stroke: #555b61 } text { fill: #d3d7db } .detail { fill: #9aa1a9 } }</style>
<rect x="0.5" y="0.5" width="359" height="99" rx="8" stroke-dasharray="5 4"/>
${line(detail ? 47 : 55, 14, 'text', text)}${line(70, 12, 'detail', detail)}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export interface Images {
  /** The URL that shows the picture a note has written as src. */
  domUrl(src: string): string;
  /**
   * To be called before a pane is made: a picture of the project that was not there, and is in no pane now, is looked for
   * again. It may be there by then, also when no one has told that.
   */
  forget(): void;
  /** Loads the outside picture that a note has written as src: gives whether it is there then. null: it is not one to load. */
  press(src: string): Promise<boolean> | null;
  /** What is in pane can be changed, or not any more: Tab goes to the outside pictures only when it cannot. */
  named(pane: HTMLElement): void;
  /**
   * Makes the pasted or dropped files, or a copied picture, pictures of the note, in their order, and gives what to write
   * for them. Those that cannot be are left out, and the person is told why. Never rejects.
   */
  add(pasted: Iterable<Pasted>): Promise<NoteImage[]>;
  /** Resolves when nothing is on its way into the note any more. */
  settled(): Promise<void>;
  readonly busy: boolean;
  /**
   * These files, or what is in these folders, may be others now ('' is all): the pictures of them are loaded again, and
   * each stays until the new one is there.
   */
  changed(paths: string[]): void;
  /** The note is in another folder now: the pictures on the page are looked for from there. */
  moved(): void;
  /** The language is another one: what stands in the place of a picture has it, on the page too. */
  relabel(): void;
  destroy(): void;
}

export interface ImagesHost {
  readonly drawings: Drawings;
  say(key: Key): string;
  /** Tells the person why a file was not put in, and how many more were not. null: takes that away. */
  onRefused(why: Key | null, more?: number): void;
}

/** The picture that the mouse is on. Over one that is selected, Crepe has a layer. */
function pictureAt(target: EventTarget | null): HTMLImageElement | null {
  if (target instanceof HTMLImageElement) return target;
  return target instanceof Element ? target.closest('.image-wrapper')?.querySelector('img') ?? null : null;
}

/** The picture that is selected in a preview, in a line or in a block of its own, when a key comes to that. */
function selectedIn(target: EventTarget | null): HTMLImageElement | null {
  if (!(target instanceof Element && target.matches('.ProseMirror'))) return null;
  return target.querySelector<HTMLImageElement>(':is(.milkdown-image-inline, .milkdown-image-block).selected img');
}

let opened = 0;

/** What is shown for a picture. key: what it says in its place; null: the picture itself. */
interface Shown { url: string; key: Key | null }

/** The path of the note, which may get another one: as it is now, and as it is when no change of it is on its way. */
export interface NotePlace { now(): string; settled(): Promise<string> }

/** The pictures under root, for as long as the note is open. */
export function createImages(root: HTMLElement, place: NotePlace, on: ImagesHost): Images {
  // The page keeps a picture by its address, also when the file has changed: another address for each opened note.
  const version = ++opened;
  /**
   * What is shown now for each picture, by what is written in the note. No two have the same URL, by which an <img> is
   * known; also when they lead to one file: from another folder they may not.
   */
  const shown = new Map<string, Shown>();
  let urls = 0;
  let closed = false;

  function hostOf(src: string): string {
    try {
      return new URL(src, 'https://-/').host;
    } catch {
      // It is refused when it is pressed.
      return '';
    }
  }
  /** A text in the place of a picture. */
  function instead(src: string, key: Key): Shown {
    const host = isExternal(src) ? hostOf(src) : '';
    return { url: `${placeholder(on.say(key), host.length > 45 ? `…${host.slice(-44)}` : host)}#${++urls}`, key };
  }

  /** Shows something else for a picture, wherever it is in the note. */
  function show(src: string, next: Shown): void {
    const old = shown.get(src);
    shown.set(src, next);
    for (const img of root.querySelectorAll('img')) if (img.getAttribute('src') === old?.url) img.src = next.url;
    if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
  }

  /** The URLs that the panes show. Not to be asked in domUrl: an <img> is put in there after others were made, too. */
  const urlsOnPage = (): Set<string | null> => new Set([...root.querySelectorAll('img')].map((img) => img.getAttribute('src')));

  /** The picture that an <img> stands for, as it is written in the note. */
  function srcOf(target: EventTarget | null): string | null {
    if (!(target instanceof HTMLImageElement)) return null;
    const now = target.getAttribute('src');
    for (const [src, { url }] of shown) if (url === now) return src;
    return null;
  }

  // --- Those of the project ---
  /** null: it leads to nothing in the project. */
  const pathOf = (src: string): string | null => (isExternal(src) ? null : resolveLink(place.now(), src));
  const picture = (path: string): Shown => ({ url: `${assetUrl(path)}?${version}-${++urls}`, key: null });

  /** What is shown before it is known whether the picture is there. */
  function firstOf(src: string): Shown {
    if (isExternal(src)) return instead(src, 'imageOutside');
    const path = pathOf(src);
    const key = path === null ? 'imageNotFound' : saidInstead(on.drawings.of(path), true);
    return key === null ? picture(path!) : instead(src, key);
  }

  /** The last picture that is being loaded for each: one that was asked for before it does not count any more. */
  const coming = new Map<string, HTMLImageElement>();
  /**
   * Loads the picture of path again, and shows it when it is there, or what is said instead when it is not. One that is
   * not on the page is forgotten: domUrl gives it anew.
   */
  function renew(src: string, path: string): void {
    // It is there by now if it was asked for: a pane makes its pictures and puts them in at one go.
    if (!urlsOnPage().has(shown.get(src)!.url)) {
      shown.delete(src);
      coming.delete(src);
      return;
    }
    const next = picture(path);
    const img = new Image();
    coming.set(src, img);
    const loaded = (isThere: boolean): void => {
      if (closed || coming.get(src) !== img) return;
      coming.delete(src);
      const key = saidInstead(on.drawings.of(path), isThere);
      if (key === null) show(src, next);
      else if (key !== shown.get(src)?.key) show(src, instead(src, key));
    };
    img.addEventListener('load', () => loaded(true));
    img.addEventListener('error', () => loaded(false));
    img.src = next.url;
  }

  /** Calls work with each picture of the project that the note has. */
  function forInside(work: (src: string, path: string, now: Shown) => void): void {
    for (const [src, now] of [...shown]) {
      const path = pathOf(src);
      if (path !== null) work(src, path, now);
    }
  }

  // What a drawing is, is told after the note was opened, and when it changes. A picture that was just made is there by
  // then: it is looked for before anything else is said.
  const stopDrawings = on.drawings.onChange(() => forInside((src, path, { key }) => {
    if (saidInstead(on.drawings.of(path), key === null) !== key) renew(src, path);
  }));

  function drawingOf(img: HTMLImageElement | null): Drawing | undefined {
    const src = srcOf(img);
    const path = src === null ? null : pathOf(src);
    return path === null ? undefined : on.drawings.of(path);
  }

  // The cursor and the keyboard stay where they are.
  root.addEventListener('mousedown', (e) => { if (e.button === 2 && drawingOf(pictureAt(e.target))) e.preventDefault(); });
  /** A drawing has a menu of its own: the main process then hears nothing of the click. */
  root.addEventListener('contextmenu', (e) => {
    const byKey = e.button !== 2;
    const img = byKey ? selectedIn(e.target) : pictureAt(e.target);
    const drawing = drawingOf(img);
    if (!img || !drawing) return;
    e.preventDefault();
    const { left, top } = img.getBoundingClientRect();
    const before = document.activeElement;
    showContextMenu(byKey ? { x: left + 24, y: top + 24 } : { x: e.clientX, y: e.clientY }, [
      { label: on.say('redraw'), run: () => on.drawings.redraw(drawing) },
    ], (focusLeft) => { if (!focusLeft && before instanceof HTMLElement) before.focus({ preventScroll: true }); });
  });

  // --- Those from outside ---

  const loading = new Map<string, Promise<boolean>>();
  async function load(src: string): Promise<boolean> {
    show(src, instead(src, 'imageLoading'));
    const address = src.startsWith('//') ? `https:${src}` : src;
    const image = await window.konaiNote.fetchImage(address).catch((cause: unknown) => {
      console.error(cause);
      return null;
    });
    loading.delete(src);
    if (closed) return false;
    show(src, image ? { url: URL.createObjectURL(new Blob([new Uint8Array(image.bytes)], { type: image.type })), key: null } : instead(src, 'imageFailed'));
    return image !== null;
  }

  function press(src: string): Promise<boolean> | null {
    if (!isExternal(src) || (shown.get(src)?.key ?? null) === null) return null;
    const loaded = loading.get(src) ?? load(src);
    loading.set(src, loaded);
    return loaded;
  }

  /** What stands in the place of a picture has a name that says so. An outside one is a button: the name says what a press does. */
  function name(img: HTMLImageElement): void {
    const src = srcOf(img);
    const key = src === null ? null : shown.get(src)!.key;
    const isButton = src !== null && key !== null && isExternal(src);
    if (key === null) img.removeAttribute('aria-label');
    else img.setAttribute('aria-label', [img.alt, on.say(key), isButton ? hostOf(src) : ''].filter(Boolean).join(' — '));
    if (!isButton) {
      img.removeAttribute('role');
      // The keyboard may be on it.
      if (img.hasAttribute('tabindex')) img.tabIndex = -1;
      return;
    }
    img.setAttribute('role', 'button');
    // In a note that is typed in, the arrow keys go to it (outsideKeys.ts), and the focus stays with the text.
    if (img.closest<HTMLElement>('.ProseMirror')?.isContentEditable) img.removeAttribute('tabindex');
    else img.tabIndex = 0;
  }

  root.addEventListener('click', (e) => {
    const src = srcOf(e.target);
    if (src !== null) press(src);
  });
  root.addEventListener('keydown', (e) => {
    if (!(e.target instanceof HTMLImageElement) || (e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.metaKey || e.altKey) return;
    // Space would scroll as well.
    e.preventDefault();
    const src = srcOf(e.target);
    if (src !== null && !e.repeat) press(src);
  });
  // What stands in the place of a picture is loaded like one, and says so each time it is another. It does not bubble.
  root.addEventListener('load', ({ target }) => { if (target instanceof HTMLImageElement) name(target); }, { capture: true });
  // An error of a picture does not bubble.
  root.addEventListener('error', ({ target }) => {
    const src = srcOf(target);
    if (src === null) return;
    const path = pathOf(src);
    show(src, instead(src, isExternal(src) ? 'imageFailed' : saidInstead(path === null ? undefined : on.drawings.of(path), false)!));
  }, { capture: true });

  const adding = new Set<Promise<unknown>>();

  async function addAll(pasted: Pasted[]): Promise<NoteImage[]> {
    on.onRefused(null);
    const images: NoteImage[] = [];
    const refused: Key[] = [];
    for (const one of pasted) {
      try {
        const from = await place.settled();
        const link = await (one instanceof File ? linkFor(from, one) : linkForCopied(from, one));
        const path = resolveLink(from, link)!;
        images.push({ name: basename(path), link });
        // The note may have a link to it already, from when it was not there.
        changed([path]);
      } catch (cause) {
        if (!(cause instanceof Refused)) console.error(cause);
        refused.push(cause instanceof Refused ? cause.key : 'pictureFailed');
      }
    }
    if (refused[0]) on.onRefused(refused[0], refused.length - 1);
    return images;
  }

  function domUrl(src: string): string {
    // The whole picture is in the note.
    if (/^data:image\//i.test(src)) return src;
    const now = shown.get(src) ?? firstOf(src);
    shown.set(src, now);
    return now.url;
  }

  function forget(): void {
    const urls = urlsOnPage();
    for (const [src, { url, key }] of [...shown]) if (key !== null && !isExternal(src) && !urls.has(url)) shown.delete(src);
  }

  function changed(paths: string[]): void {
    // Windows finds a file by its name in other capitals, too; elsewhere, one picture more is loaded again.
    const lower = paths.map((path) => path.toLowerCase());
    forInside((src, path) => { if (lower.some((one) => isWithin(path.toLowerCase(), one))) renew(src, path); });
  }

  return {
    domUrl,
    forget,
    press,
    named: (pane) => { for (const img of pane.querySelectorAll('img')) name(img); },
    changed,
    moved: () => {
      // What is being loaded is from the old place.
      coming.clear();
      for (const src of [...shown.keys()]) if (!isExternal(src)) show(src, firstOf(src));
    },
    add: (pasted) => {
      const added = addAll([...pasted]);
      // Until the one who asked has written them into the note, too.
      const written = added.then(() => new Promise((resolve) => { setTimeout(resolve); }));
      adding.add(written);
      void written.then(() => adding.delete(written));
      return added;
    },
    settled: async () => { while (adding.size > 0) await Promise.all(adding); },
    get busy() { return adding.size > 0; },
    relabel: () => {
      for (const [src, { key }] of [...shown]) if (key) show(src, instead(src, key));
    },
    destroy: () => {
      closed = true;
      stopDrawings();
      for (const { url } of shown.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      shown.clear();
    },
  };
}
