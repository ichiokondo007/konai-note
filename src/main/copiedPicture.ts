// A picture that is copied in the app and pasted into a note: what goes into the clipboard, and whether what comes back is
// still that picture of the opened folder. No electron here (copyPicture.ts has it), so that the tests run it as it is.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { copiedHtml, markIn } from '../core/copiedPicture.ts';
import { pictureType, relativeLink, resolveLink } from '../core/paths.ts';
import { pictureFile } from './projectFs.ts';

/** Stands for the opened folder in the clipboard, which any app can read: its path is not to be seen there. */
async function folderMark(root: string): Promise<string> {
  // The real one: a folder may be opened by a link to it, and on Windows by its name in other capitals.
  return createHash('sha256').update(await fs.realpath(root)).digest('hex').slice(0, 16);
}

/** The largest file that is copied: it takes about twelve times as much memory. */
const MAX_BYTES = 100 * 1024 * 1024;

/** The bytes of a picture of the folder, and the HTML for the clipboard. Fails when it is not there, is none, or is too large. */
export async function copyOf(root: string, rel: string): Promise<{ bytes: Buffer; html: string }> {
  const file = await pictureFile(root, rel);
  if (file === 'missing' || file === 'notPicture') throw new Error(`no picture to copy: ${file}`);
  if ((await fs.stat(file)).size > MAX_BYTES) throw new Error('the picture is too large to copy');
  const [bytes, folder] = await Promise.all([fs.readFile(file), folderMark(root)]);
  return { bytes, html: copiedHtml({ type: pictureType(path.basename(file))!, base64: bytes.toString('base64'), folder, path: rel }) };
}

/** See KonaiNoteApi. Any app may have written html. */
export async function copiedPicture(root: string, html: string): Promise<string | null> {
  const mark = markIn(html);
  if (!mark || mark.folder !== await folderMark(root)) return null;
  // Only a path as the app itself writes it, with no `..` in it, and one that a link can lead to.
  if (resolveLink('', relativeLink('', mark.path)) !== mark.path) return null;
  const file = await pictureFile(root, mark.path);
  return file === 'missing' || file === 'notPicture' ? null : mark.path;
}
