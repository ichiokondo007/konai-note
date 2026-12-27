// The cards of a folder with pictures: which there are, and where the keys go among them.
import type { Drawing, Entry } from './api.ts';
import { basename, compareEntries, dirname, fileKind } from './paths.ts';

const named = (path: string): { name: string; dir: boolean } => ({ name: basename(path), dir: false });

/** isThere: there is a file of it. drawing: what it is made from; it has its place before its picture is made. */
export interface Picture { path: string; isThere: boolean; drawing: Drawing | undefined }

/**
 * The pictures right in dir, in the order of the file list, by what was read of dir (entries) and all drawings.
 * platform is navigator.platform: Windows finds a file by its name in other capitals, too.
 */
export function picturesIn(dir: string, entries: Entry[], drawings: Drawing[], platform: string): Picture[] {
  const nameOf = (path: string): string => (platform.startsWith('Win') ? path.toLowerCase() : path);
  const notMade = new Map(drawings.filter(({ picture }) => nameOf(dirname(picture)) === nameOf(dir)).map((one) => [nameOf(one.picture), one]));
  const pictures = entries.filter((entry) => !entry.dir && fileKind(entry.name) === 'image').map(({ path }): Picture => {
    const drawing = notMade.get(nameOf(path));
    notMade.delete(nameOf(path));
    return { path, isThere: true, drawing };
  });
  if (notMade.size === 0) return pictures;
  for (const drawing of notMade.values()) pictures.push({ path: drawing.picture, isThere: false, drawing });
  return pictures.sort((a, b) => compareEntries(named(a.path), named(b.path)));
}

/** Where to go on from a picture that is gone: the one after it in order, or else the last one; null: there is none. */
export function nextTo(gone: string, order: string[]): string | null {
  return order.find((path) => compareEntries(named(path), named(gone)) > 0) ?? order.at(-1) ?? null;
}

/** The card that a key goes to from the one at `at`; null: the key is not one of these. columns: the cards in a row. */
export function cardAfter(key: string, at: number, count: number, columns: number): number | null {
  const last = count - 1;
  switch (key) {
    case 'ArrowLeft': return Math.max(at - 1, 0);
    case 'ArrowRight': return Math.min(at + 1, last);
    case 'ArrowUp': return at < columns ? at : at - columns;
    // Into the last row also where that is shorter.
    case 'ArrowDown': return Math.floor(at / columns) === Math.floor(last / columns) ? at : Math.min(at + columns, last);
    case 'Home': return 0;
    case 'End': return last;
    default: return null;
  }
}
