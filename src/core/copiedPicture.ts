// What the clipboard has of a picture that was copied in this app, beside the picture itself: HTML with the whole picture
// in it, so that other apps can show it, and a mark that says where it is from. By the mark a note gets a link to it, and
// not a second file. Any app can write such a mark: what it says is only believed when the main process has looked
// (copiedPicture.ts there).
import { imageType } from './outsideImage.ts';
import { basename, pictureEnding, pictureType } from './paths.ts';

export const MARK = 'data-konai-note';

/** folder stands for the opened folder, by its path. path is that of the picture in it. */
export interface Mark { folder: string; path: string }

/** The most letters of a mark that are read: more than any path has, also when each letter is written as `&quot;`. */
const MAX_MARK = 200_000;

/** As it has to be written in an attribute, and as browsers write it: that is what comes back. */
const ESCAPED: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;', '\u00a0': '&nbsp;' };
const LETTERS = Object.fromEntries(Object.entries(ESCAPED).map(([letter, written]) => [written, letter]));

/** type and base64: the whole picture. */
export function copiedHtml({ type, base64, folder, path }: Mark & { type: string; base64: string }): string {
  const mark = `${folder}/${path}`.replace(/[&"<>\u00a0]/g, (letter) => ESCAPED[letter]!);
  return `<img src="data:${type};base64,${base64}" ${MARK}="${mark}">`;
}

/** The first mark in html; null when there is none. html may be a text of many MB, from any app: it is gone through once. */
export function markIn(html: string): Mark | null {
  const start = `${MARK}="`;
  const at = html.indexOf(start);
  if (at < 0) return null;
  const rest = html.slice(at + start.length, at + start.length + MAX_MARK);
  const end = rest.indexOf('"');
  const [, folder, path] = /^([0-9a-f]{16})\/(.+)$/s.exec(rest.slice(0, Math.max(end, 0))) ?? [];
  if (folder === undefined || path === undefined) return null;
  return { folder, path: path.replace(/&(?:amp|quot|lt|gt|nbsp);/g, (written) => LETTERS[written]!) };
}

/**
 * What a copy of the picture is to be called, for imageName: as it was; or only the ending of its type, where the name says
 * something else. null when the type is not that of a picture.
 */
export function nameOfCopy(path: string, type: string): string | null {
  const ending = pictureEnding(type);
  if (ending === null) return null;
  const name = basename(path);
  return pictureType(name) === type ? name : `.${ending}`;
}

/** How many bytes a base64 text is, without decoding it. */
export function bytesIn(base64: string): number {
  return Math.floor(base64.length * 3 / 4) - (/=*$/.exec(base64.slice(-2))![0].length);
}

/**
 * Whether bytes, which any app may have written, are a picture. It may be of another kind than type says: a PNG that is
 * called .jpg is shown like any other. Only an SVG is taken by its type, as it has no beginning to know it by.
 */
export function isPicture(bytes: Uint8Array, type: string): boolean {
  return bytes.length > 0 && (type === 'image/svg+xml' || imageType(bytes, type) !== null);
}
