// What may be written for the page: notes, and the pictures that are put into them. The main process decides with this,
// for the path as it was asked for and for the file itself (after symlinks): an a.md that leads to a script is no note.
import { basename, dirname, fileKind, validName } from './paths.ts';

/** The folder for the pictures of the notes, at the top of the project. */
export const ASSET = 'asset';

/** Other names for a text that nothing runs: a note may be a link to one. */
const OTHER_TEXT = /\.(mdown|mkdn?|mdx|rst|adoc|txt|text)$|^(readme|license|changelog)$/i;

/** real is the path or the name of the file itself; that of path, when it is no link. */
export function isNoteFile(path: string, real: string): boolean {
  return fileKind(basename(path)) === 'markdown' && (fileKind(basename(real)) === 'markdown' || OTHER_TEXT.test(basename(real)));
}

/** A picture right in asset/, under a name that every OS takes: as images.ts makes them. */
export function isAssetPicture(path: string, real: string): boolean {
  const name = basename(path);
  return dirname(path) === ASSET && validName(name) && fileKind(name) === 'image' && fileKind(basename(real)) === 'image';
}
