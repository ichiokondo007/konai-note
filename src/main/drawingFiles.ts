// The files of the drawings and their pictures in the opened folder. The page may write neither (mayWrite.ts): what is
// written here is made by the main process and by konai-draw.
import fs from 'node:fs/promises';
import path from 'node:path';
import { DRAWINGS, drawingName, drawingOf, EMPTY_DRAWING, pictureOf } from '../core/drawings.ts';
import { ASSET } from '../core/mayWrite.ts';
import { fileKind, join } from '../core/paths.ts';
import { changeablePath, createAt, locateChangeable, orNull, writablePath, writeAtomic } from './projectFs.ts';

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

/** drawing and picture are the paths of what is on the disk by now; null: there is none. */
export type NewDrawing = { kind: 'made' | 'taken'; drawing: string | null; picture: string | null };

/** An empty drawing, unless there is a drawing or a picture of this name, in capitals or not. name: as drawingName gives it. */
export async function makeDrawing(root: string, name: string): Promise<NewDrawing> {
  if (drawingName(`${name}.konai`) !== name) throw new Error('not a name for a drawing');
  const rel = `${DRAWINGS}/${name}.konai`;
  const abs = await changeablePath(root, rel);
  const there = async (): Promise<{ drawing: string | null; picture: string | null }> => ({
    drawing: await onDisk(root, DRAWINGS, `${name}.konai`),
    picture: await onDisk(root, ASSET, `${name}.png`),
  });
  const before = await there();
  if (before.drawing !== null || before.picture !== null) return { kind: 'taken', ...before };
  await fs.mkdir(path.dirname(abs), { recursive: true });
  if (await createAt(abs, EMPTY_DRAWING)) return { kind: 'made', drawing: rel, picture: null };
  return { kind: 'taken', ...await there() };
}

/** The path of name in dir as it is written on the disk: capitals do not count, but the very name comes first. */
async function onDisk(root: string, dir: string, name: string): Promise<string | null> {
  const names = await orNull(fs.readdir(await changeablePath(root, dir))) ?? [];
  const found = names.includes(name) ? name : names.find((one) => one.toLowerCase() === name.toLowerCase());
  return found === undefined ? null : join(dir, found);
}

/** Puts the picture of a drawing in its place. One with the same bytes is left as it is: it is a file that is committed. */
export async function putPicture(root: string, picture: string, png: Uint8Array): Promise<'written' | 'same'> {
  const abs = await writablePath(root, picture, (rel, real) => drawingOf(rel) !== null && /\.png$/i.test(real));
  const now = await orNull(fs.stat(abs));
  if (now?.size === png.length && (await fs.readFile(abs)).equals(png)) return 'same';
  await writeAtomic(abs, png);
  return 'written';
}
