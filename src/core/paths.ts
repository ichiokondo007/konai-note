// Paths and names. Every path here is relative to the project and separated by `/`, with no leading `/`;
// the project itself is ''.
import type { Key } from './i18n.ts';

export type FileKind = 'markdown' | 'image' | 'konai' | 'other';

/** What the app calls a picture: by the ending of its name, and the type it is given to the page with. */
const PICTURE_TYPES = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['gif', 'image/gif'], ['webp', 'image/webp'],
  ['svg', 'image/svg+xml'], ['bmp', 'image/bmp'], ['avif', 'image/avif'],
]);

/** The type of a picture by its name; null when it is none. */
export function pictureType(name: string): string | null {
  return PICTURE_TYPES.get(/\.([^.]+)$/.exec(name)?.[1]!.toLowerCase() ?? '') ?? null;
}

/** The usual ending of a picture of this type; null when it is not one of these. */
export function pictureEnding(type: string): string | null {
  return [...PICTURE_TYPES].find(([, its]) => its === type)?.[0] ?? null;
}

export function fileKind(name: string): FileKind {
  if (/\.(md|markdown)$/i.test(name)) return 'markdown';
  if (pictureType(name) !== null) return 'image';
  return /\.konai$/i.test(name) ? 'konai' : 'other';
}

export function dirname(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), 0));
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function join(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`;
}

/** Whether path is dir itself or something in it. */
export function isWithin(path: string, dir: string): boolean {
  return dir === '' || path === dir || path.startsWith(`${dir}/`);
}

/**
 * Whether two names of files end alike, without case: by the ending the OS chooses what opens a file, or runs it. A name
 * with a dot only at its start (`.bashrc`, `.md`) is one of its own, and is like no other.
 */
export function sameEnding(a: string, b: string): boolean {
  const [endA, endB] = [a, b].map((name) => {
    const dot = name.lastIndexOf('.');
    return dot === 0 ? `whole ${name.toLowerCase()}` : dot < 0 ? '' : name.slice(dot).toLowerCase();
  });
  return endA === endB;
}

/** The name of a new note: `.md` is added unless it is that of one. `Mr.Smith` or `README.ja` has no extension. */
export function noteName(name: string): string {
  return fileKind(name) === 'markdown' ? name : `${name}.md`;
}

/**
 * The link to toFile as seen from fromFile's folder. A space, a line break, any of %#?()<>` and an & that begins an entity
 * of HTML (`&copy;` would be read as ©) are written %xx, everything else as it is.
 * A name with `:` cannot be linked: resolveLink refuses it.
 */
export function relativeLink(fromFile: string, toFile: string): string {
  const from = dirname(fromFile).split('/').filter(Boolean);
  const to = toFile.split('/');
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same] === to[same]) same++;
  const link = [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/');
  return link.replace(/[ \r\n%#?()<>`]|&(?=#?[a-z\d]+;)/gi, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}

/** %xx back to characters; a run that is not valid UTF-8 (or a lone `%`) stays as it is. */
function decode(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/**
 * The path in the project that a link written in fromFile points to. null for an external link (`scheme:` or `//`),
 * a `#…` alone, and anything outside the project. `#…` and `?…` are dropped.
 */
export function resolveLink(fromFile: string, link: string): string | null {
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) return null;
  const target = decode(link.replace(/[?#].*/s, ''));
  // On Windows `..\` and a drive letter (`D:`, hidden as %3A) would get out of the project; no file name has a NUL.
  if (target === '' || /[\\:\0]/.test(target)) return null;
  const parts = target.startsWith('/') ? [] : dirname(fromFile).split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts.join('/');
}

export function isExternal(link: string): boolean {
  return /^(https?:|\/\/)/i.test(link);
}

/** A name that is not in taken: `a.png`, then `a-2.png`, `a-3.png`… Case is ignored. */
export function uniqueName(name: string, taken: ReadonlySet<string>): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = name.slice(stem.length);
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem}-${n}${ext}`;
  return candidate;
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

/** Folders first, then by name. */
export function compareEntries(a: { name: string; dir: boolean }, b: { name: string; dir: boolean }): number {
  return Number(b.dir) - Number(a.dir) || collator.compare(a.name, b.name);
}

/** Windows keeps the device names for itself, with any extension. */
const OF_WINDOWS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** Whether it can be a file's name, on Windows as well. */
export function validName(name: string): boolean {
  if (OF_WINDOWS.test(name)) return false;
  // A trailing `.` also rules out `.` and `..`.
  return name !== '' && !/[/\\<>:"|?*\x00-\x1f]|[. ]$/.test(name);
}

/** Why it cannot be the name of a new file, or null. platform is navigator.platform: how long it may be differs. */
export function whyNotName(name: string, platform: string): Extract<Key, 'badName' | 'nameOfWindows' | 'nameTooLong'> | null {
  if (OF_WINDOWS.test(name)) return 'nameOfWindows';
  if (!validName(name)) return 'badName';
  return (platform.startsWith('Win') ? name.length : new TextEncoder().encode(name).length) > 255 ? 'nameTooLong' : null;
}
