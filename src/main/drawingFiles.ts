// The files of the drawings and their pictures in the opened folder. The page may write neither (mayWrite.ts): what is
// written here is made by the main process and by konai-draw.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DRAWINGS, drawingName, drawingOf, EMPTY_DRAWING, pictureOf } from '../core/drawings.ts';
import { ASSET } from '../core/mayWrite.ts';
import { basename, dirname, fileKind, join } from '../core/paths.ts';
import { changeablePath, createAt, locateChangeable, orNull, whileHeld, writablePath, writeAtomic } from './projectFs.ts';

/**
 * The file itself (symlinks followed) of a drawing, for konai-draw; fails when it is not right in asset/konai/, when it is
 * no .konai, whatever the name of a link to it says, and when nothing is there.
 */
export async function drawingFile(root: string, rel: string): Promise<string> {
  const { real } = await locateChangeable(root, rel);
  if (pictureOf(rel) === null || fileKind(path.basename(real)) !== 'konai') throw new Error('not a drawing');
  const file = path.join(await fs.realpath(root), real);
  if (!(await fs.stat(file)).isFile()) throw new Error('not a file');
  return file;
}

/** The paths of what is named as a drawing in asset/konai/, a folder or a link out of the project included; see drawingFile. */
export async function listDrawings(root: string): Promise<string[]> {
  let folder = '';
  for (const part of DRAWINGS.split('/')) {
    // Windows finds it in other capitals as well, but these paths are to be as on the disk.
    if (!(await namesIn(root, folder)).includes(part)) return [];
    folder = join(folder, part);
  }
  return (await namesIn(root, DRAWINGS)).map((name) => join(DRAWINGS, name)).filter((rel) => pictureOf(rel) !== null).sort();
}

/** drawing and picture are the paths of what is on the disk by now; null: there is none (see makeDrawing). */
export type NewDrawing = { kind: 'made' | 'taken'; drawing: string | null; picture: string | null };

/** The names in dir (in the project; '': the project itself); none when it is not there. */
async function namesIn(root: string, dir: string): Promise<string[]> {
  return await orNull(fs.readdir(dir === '' ? root : await changeablePath(root, dir))) ?? [];
}

/** Those that are name but for capitals, the very name first. */
async function namesLike(root: string, dir: string, name: string): Promise<string[]> {
  return (await namesIn(root, dir)).filter((one) => one.toLowerCase() === name.toLowerCase()).sort((a, b) => Number(b === name) - Number(a === name));
}

/** Fails when rel is there in other capitals only: on Linux a second one would be made, which Windows cannot tell from it. */
async function refuseOtherCapitals(root: string, rel: string): Promise<void> {
  const [found] = await namesLike(root, dirname(rel), basename(rel));
  if (found !== undefined && found !== basename(rel)) throw new Error('there in other capitals');
}

/** What is there under this name, in capitals or not; null: nothing. */
async function taken(root: string, name: string): Promise<NewDrawing | null> {
  const drawings = (await namesLike(root, DRAWINGS, `${name}.konai`)).map((one) => join(DRAWINGS, one));
  const pictures = (await namesLike(root, ASSET, `${name}.png`)).map((one) => join(ASSET, one));
  if (drawings.length === 0 && pictures.length === 0) return null;
  const usable = await Promise.all(drawings.map((rel) => drawingFile(root, rel).then(() => true, () => false)));
  return { kind: 'taken', drawing: drawings.find((_, i) => usable[i]) ?? null, picture: pictures[0] ?? null };
}

/** One at a time: two names that differ in capitals only are one name. */
let last: Promise<unknown> = Promise.resolve();

/**
 * An empty drawing, unless there is a drawing or a picture of this name, in capitals or not. name: as drawingName gives it.
 * What is there but cannot be used as a drawing (drawingFile) is taken, too, and drawing is null.
 */
export function makeDrawing(root: string, name: string): Promise<NewDrawing> {
  const made = last.then(() => make(root, name));
  last = made.catch(() => undefined);
  return made;
}

async function make(root: string, name: string): Promise<NewDrawing> {
  if (drawingName(`${name}.konai`) !== name) throw new Error('not a name for a drawing');
  const rel = `${DRAWINGS}/${name}.konai`;
  const abs = await changeablePath(root, rel);
  for (const folder of [ASSET, DRAWINGS]) await refuseOtherCapitals(root, folder);
  const before = await taken(root, name);
  if (before) return before;
  await fs.mkdir(path.dirname(abs), { recursive: true });
  if (await createAt(abs, EMPTY_DRAWING)) return { kind: 'made', drawing: rel, picture: null };
  return await taken(root, name) ?? { kind: 'taken', drawing: null, picture: null };
}

/**
 * Where the picture of a drawing is, or will be. Fails where it would go over another picture: through a link, or one
 * whose name differs in capitals only.
 */
async function picturePath(root: string, picture: string): Promise<string> {
  const abs = await writablePath(root, picture, (rel, real) => drawingOf(rel) !== null && /\.png$/i.test(real));
  await refuseOtherCapitals(root, picture);
  const now = await orNull(fs.lstat(abs));
  if (now?.isSymbolicLink()) throw new Error('a link to another picture');
  if (now && !now.isFile()) throw new Error('not a file');
  return abs;
}

/** The picture of a drawing as it is now; null: there is none. Fails where putPicture would, for its place. */
export async function readPicture(root: string, picture: string): Promise<Uint8Array | null> {
  const abs = await picturePath(root, picture);
  return orNull(whileHeld(() => fs.readFile(abs)));
}

/**
 * Puts the picture of a drawing in its place. One with the same bytes is left as it is: it is a file that is committed.
 * Fails where picturePath does. may is asked right before it takes its place, and before it is said to be the same;
 * refused: it said no, and nothing has changed.
 */
export async function putPicture(root: string, picture: string, png: Uint8Array, may: () => Promise<boolean> = async () => true): Promise<'written' | 'same' | 'refused'> {
  const abs = await picturePath(root, picture);
  if ((await orNull(fs.stat(abs)))?.size === png.length && (await fs.readFile(abs)).equals(png)) return await may() ? 'same' : 'refused';
  return await writeAtomic(abs, png, may) ? 'written' : 'refused';
}
