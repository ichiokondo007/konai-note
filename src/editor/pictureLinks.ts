// From what was pasted or dropped to the link that is written into the note for it: a picture that is in the project
// already is only linked, and any other is put into asset/ first.
import { bytesIn, isPicture, nameOfCopy } from '../core/copiedPicture.ts';
import type { Key } from '../core/i18n.ts';
import { imageName } from '../core/imageName.ts';
import { ASSET } from '../core/mayWrite.ts';
import { fileKind, relativeLink, resolveLink, uniqueName } from '../core/paths.ts';
import type { CopiedPicture } from './copiedPicture.ts';
import { createQueue } from './queue.ts';

const MAX_BYTES = 20 * 1024 * 1024;

/** Why a file was not put into the note: key is what the person is told. Nothing went wrong in the app. */
export class Refused extends Error {
  readonly key: Key;
  constructor(key: Key) {
    super(key);
    this.key = key;
  }
}

/** What there is under the name of the folder for pictures. */
function assetKind(): Promise<string> {
  // A folder cannot be read: that rejects.
  return window.konaiNote.read(ASSET).then(({ kind }) => kind, () => 'folder');
}

/** A file has its name, so that no picture and no drawing can be made. */
export async function isAssetFile(): Promise<boolean> {
  return !['missing', 'folder'].includes(await assetKind());
}

/** The names in asset/; none when it is not there yet. */
async function assetNames(): Promise<Set<string>> {
  const kind = await assetKind();
  if (kind === 'missing') return new Set();
  if (kind !== 'folder') throw new Refused('assetIsFile');
  return new Set((await window.konaiNote.list(ASSET)).map((entry) => entry.name));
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
export async function linkForCopied(noteFile: string, { html, path, type, base64 }: CopiedPicture): Promise<string> {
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
