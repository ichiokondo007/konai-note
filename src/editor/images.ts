// The pictures of a note: what is shown for each, and how a pasted or dropped file becomes one. What is shown never
// gets into the Markdown.
import type { Key } from '../core/i18n.ts';
import { imageName, type NoteImage } from '../core/imageName.ts';
import { ASSET } from '../core/mayWrite.ts';
import { basename, fileKind, isExternal, relativeLink, resolveLink, uniqueName } from '../core/paths.ts';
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

let saving: Promise<unknown> = Promise.resolve();

/** Puts a picture into asset/, under a name that is free there, and gives the link to it as seen from the note. */
export function saveToAsset(noteFile: string, name: string, bytes: Uint8Array): Promise<string> {
  // One at a time: two of the same name must not both find it free.
  const saved = saving.then(async () => {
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
  saving = saved.catch(() => undefined);
  return saved;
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
  /** Loads the outside picture that a note has written as src: gives whether it is there then. null: it is not one to load. */
  press(src: string): Promise<boolean> | null;
  /** What is in pane can be changed, or not any more: Tab goes to the outside pictures only when it cannot. */
  named(pane: HTMLElement): void;
  /**
   * Makes the pasted or dropped files pictures of the note, in their order, and gives what to write for them. Those
   * that cannot be are left out, and the person is told why. Never rejects.
   */
  take(files: Iterable<File>): Promise<NoteImage[]>;
  /** Resolves when nothing is on its way into the note any more. */
  settled(): Promise<void>;
  readonly busy: boolean;
  /** The note is in another folder now: the pictures on the page are looked for from there. */
  moved(): void;
  /** The language is another one: what is shown from now on has it, and the outside pictures on the page too. */
  relabel(): void;
  destroy(): void;
}

export interface ImagesHost {
  say(key: Key): string;
  /** Tells the person why a file was not put in, and how many more were not. null: takes that away. */
  onRefused(why: Key | null, more?: number): void;
}

let opened = 0;

/** The path of the note, which may get another one: as it is now, and as it is when no change of it is on its way. */
export interface NotePlace { now(): string; settled(): Promise<string> }

/** The pictures under root, for as long as the note is open. */
export function createImages(root: HTMLElement, place: NotePlace, on: ImagesHost): Images {
  // The page keeps a picture by its address, also when the file has changed: another address for each opened note.
  const version = ++opened;
  /** What is shown now for each outside picture, by what is written in the note. key: what it says; null: it is there. */
  const outside = new Map<string, { url: string; key: Key | null }>();
  /**
   * The URL that shows each picture of the project, by what is written in the note. No two have the same, also when they
   * lead to one file: from another folder they may not.
   */
  const inside = new Map<string, string>();
  let insides = 0;
  /** The URL of those that were not found, in the place of which something else is shown. */
  const lost = new WeakMap<HTMLImageElement, string>();
  let closed = false;
  let notFound = placeholder(on.say('imageNotFound'));

  let places = 0;
  function hostOf(src: string): string {
    try {
      return new URL(src, 'https://-/').host;
    } catch {
      // It is refused when it is pressed.
      return '';
    }
  }
  /** An outside picture that is not there. No two have the same URL: a press on one is known by it. */
  function waiting(src: string, key: Key): { url: string; key: Key } {
    const host = hostOf(src);
    return { url: `${placeholder(on.say(key), host.length > 45 ? `…${host.slice(-44)}` : host)}#${++places}`, key };
  }

  /** Shows another picture for an outside one, wherever it is in the note. */
  function show(src: string, next: { url: string; key: Key | null }): void {
    const old = outside.get(src);
    outside.set(src, next);
    for (const img of root.querySelectorAll('img')) if (img.getAttribute('src') === old?.url) img.src = next.url;
    if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url);
  }

  /** The outside picture that an <img> stands for, as it is written in the note. */
  function outsideOf(target: EventTarget | null): string | null {
    if (!(target instanceof HTMLImageElement)) return null;
    const shown = target.getAttribute('src');
    for (const [src, { url }] of outside) if (url === shown) return src;
    return null;
  }

  const loading = new Map<string, Promise<boolean>>();
  async function load(src: string): Promise<boolean> {
    show(src, waiting(src, 'imageLoading'));
    const address = src.startsWith('//') ? `https:${src}` : src;
    const image = await window.konaiNote.fetchImage(address).catch((cause: unknown) => {
      console.error(cause);
      return null;
    });
    loading.delete(src);
    if (closed) return false;
    show(src, image ? { url: URL.createObjectURL(new Blob([new Uint8Array(image.bytes)], { type: image.type })), key: null } : waiting(src, 'imageFailed'));
    return image !== null;
  }

  function press(src: string): Promise<boolean> | null {
    if ((outside.get(src)?.key ?? null) === null) return null;
    const loaded = loading.get(src) ?? load(src);
    loading.set(src, loaded);
    return loaded;
  }

  /** An outside picture that is not there is a button, with a name that says what a press does. */
  function name(img: HTMLImageElement): void {
    const src = outsideOf(img);
    const key = src === null ? null : outside.get(src)!.key;
    if (src === null || key === null) {
      img.removeAttribute('role');
      img.removeAttribute('aria-label');
      // The keyboard may be on it.
      if (img.hasAttribute('tabindex')) img.tabIndex = -1;
      return;
    }
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', [img.alt, on.say(key), hostOf(src)].filter(Boolean).join(' — '));
    // In a note that is typed in, the arrow keys go to it (outsideKeys.ts), and the focus stays with the text.
    if (img.closest<HTMLElement>('.ProseMirror')?.isContentEditable) img.removeAttribute('tabindex');
    else img.tabIndex = 0;
  }

  root.addEventListener('click', (e) => {
    const src = outsideOf(e.target);
    if (src !== null) press(src);
  });
  root.addEventListener('keydown', (e) => {
    if (!(e.target instanceof HTMLImageElement) || (e.key !== 'Enter' && e.key !== ' ') || e.ctrlKey || e.metaKey || e.altKey) return;
    // Space would scroll as well.
    e.preventDefault();
    const src = outsideOf(e.target);
    if (src !== null && !e.repeat) press(src);
  });
  // What stands in the place of a picture is loaded like one, and says so each time it is another. It does not bubble.
  root.addEventListener('load', ({ target }) => { if (target instanceof HTMLImageElement) name(target); }, { capture: true });
  // An error of a picture does not bubble.
  root.addEventListener('error', ({ target }) => {
    if (!(target instanceof HTMLImageElement)) return;
    const src = outsideOf(target);
    if (src !== null) show(src, waiting(src, 'imageFailed'));
    else if (target.src.startsWith('konai-asset:')) {
      lost.set(target, target.getAttribute('src')!);
      target.src = notFound;
    }
  }, { capture: true });

  const taking = new Set<Promise<unknown>>();

  async function takeAll(files: File[]): Promise<NoteImage[]> {
    on.onRefused(null);
    const images: NoteImage[] = [];
    const refused: Key[] = [];
    for (const file of files) {
      try {
        const from = await place.settled();
        const link = await linkFor(from, file);
        images.push({ name: basename(resolveLink(from, link)!), link });
      } catch (cause) {
        if (!(cause instanceof Refused)) console.error(cause);
        refused.push(cause instanceof Refused ? cause.key : 'pictureFailed');
      }
    }
    if (refused[0]) on.onRefused(refused[0], refused.length - 1);
    return images;
  }

  function domUrl(src: string): string {
    if (isExternal(src)) {
      if (!outside.has(src)) outside.set(src, waiting(src, 'imageOutside'));
      return outside.get(src)!.url;
    }
    // The whole picture is in the note.
    if (/^data:image\//i.test(src)) return src;
    const path = resolveLink(place.now(), src);
    if (path === null) return notFound;
    const url = inside.get(src) ?? `${assetUrl(path)}?${version}-${++insides}`;
    inside.set(src, url);
    return url;
  }

  return {
    domUrl,
    press,
    named: (pane) => { for (const img of pane.querySelectorAll('img')) name(img); },
    moved: () => {
      const before = new Map([...inside].map(([src, url]) => [url, src]));
      inside.clear();
      for (const img of root.querySelectorAll('img')) {
        const shown = img.getAttribute('src') ?? '';
        const src = before.get(shown === notFound ? lost.get(img) ?? '' : shown);
        if (src !== undefined) img.src = domUrl(src);
      }
    },
    take: (files) => {
      const taken = takeAll([...files]);
      // Until the one who asked has written them into the note, too.
      const written = taken.then(() => new Promise((resolve) => { setTimeout(resolve); }));
      taking.add(written);
      void written.then(() => taking.delete(written));
      return taken;
    },
    settled: async () => { while (taking.size > 0) await Promise.all(taking); },
    get busy() { return taking.size > 0; },
    relabel: () => {
      notFound = placeholder(on.say('imageNotFound'));
      for (const [src, { key }] of outside) if (key) show(src, waiting(src, key));
    },
    destroy: () => {
      closed = true;
      for (const { url } of outside.values()) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      outside.clear();
    },
  };
}
