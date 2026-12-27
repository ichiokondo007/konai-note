// The files of the opened folder. Nothing outside it is read or written, whatever path is asked for: every
// function goes through inside(). Node only (no electron), so that the tests run it as it is.
import { randomUUID } from 'node:crypto';
import { lstatSync, renameSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Entry, FileContent } from '../core/api.ts';
import { isAssetPicture, isNoteFile } from '../core/mayWrite.ts';
import { openKind } from '../core/openKind.ts';
import { compareEntries, fileKind, join, sameEnding, validName } from '../core/paths.ts';

export const MAX_TEXT_BYTES = 5 * 1024 * 1024;
/** The most that heldBytes can ask for. */
export const MAX_HELD_BYTES = 64 * 1024 * 1024;
/** A NUL in this many first bytes makes a file binary. */
const BINARY_PROBE_BYTES = 8000;

const codeOf = (err: unknown): unknown => (err instanceof Error && 'code' in err ? err.code : undefined);
/** Nothing is there (ENOTDIR: a file stands where the path needs a folder). */
const isMissing = (err: unknown): boolean => codeOf(err) === 'ENOENT' || codeOf(err) === 'ENOTDIR';

/** p's result; null when it fails because nothing is there. */
export async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

/** Whether p is dir or in it, by how both are written. */
export function contains(dir: string, p: string): boolean {
  const rel = path.relative(dir, p);
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Whether Windows would take a part of rel for another name: it leaves out dots and spaces at the end (`.git.` is `.git`),
 * and what follows a `:` is a stream of the file before it. No file of the project is reached by such a name.
 */
export function namesAnother(rel: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' && rel.split(/[\\/]/).some((part) => part !== '.' && part !== '..' && /[. ]$|:/.test(part));
}

/** Where a path in the project is: abs as asked for, and real with the symlinks followed, seen from the real root. */
interface Place { abs: string; real: string }

async function locate(root: string, rel: string): Promise<Place | null> {
  if (rel.includes('\0') || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel)) return null;
  if (namesAnother(rel, process.platform)) return null;
  const abs = path.resolve(root, rel);
  if (!contains(path.resolve(root), abs)) return null;
  const realRoot = await fs.realpath(root);
  // What is not there yet will be made under the nearest thing that is.
  for (let p = abs; ; p = path.dirname(p)) {
    try {
      const real = await orNull(fs.realpath(p));
      if (real !== null) {
        if (!contains(realRoot, real)) return null;
        return { abs, real: path.relative(realRoot, path.join(real, path.relative(p, abs))) };
      }
      // A link to nothing: writing there could make its target, wherever that is.
      if (await orNull(fs.lstat(p))) return null;
    } catch {
      // Where it leads cannot be told (a loop of links, no permission).
      return null;
    }
    if (p === path.dirname(p)) return null;
  }
}

/**
 * rel as an absolute path in the project, whether something is there or not. null when it is absolute (in the
 * POSIX or the Windows form), has a NUL, or leads out of the project — by `..` or through a symlink —, and on Windows
 * when it would be that of something else (namesAnother).
 */
export async function inside(root: string, rel: string): Promise<string | null> {
  return (await locate(root, rel))?.abs ?? null;
}

async function locateOrThrow(root: string, rel: string): Promise<Place> {
  const place = await locate(root, rel);
  if (!place) throw new Error('outside the project');
  return place;
}

async function locateEntry(root: string, rel: string): Promise<Place> {
  const place = await locateOrThrow(root, rel);
  // Not ===: on Windows `../PROJ` is the project as well, and path.relative knows it.
  if (path.relative(root, place.abs) === '') throw new Error('the project itself is not an entry');
  return place;
}

/** The absolute path of a file or folder in the project; fails for what is outside, and for the project itself. */
export async function entryPath(root: string, rel: string): Promise<string> {
  return (await locateEntry(root, rel)).abs;
}

/** entryPath for what will be shown in its folder: fails when nothing is there. A link is not followed. */
export async function existingPath(root: string, rel: string): Promise<string> {
  const abs = await entryPath(root, rel);
  if (!await orNull(fs.lstat(abs))) throw new Error('nothing is there');
  return abs;
}

/**
 * The file itself (symlinks followed) for the OS's default app; fails when it is not of a kind to open (openKind),
 * whatever the name of the link says, and for a folder.
 */
export async function openablePath(root: string, rel: string): Promise<string> {
  const { real } = await locateEntry(root, rel);
  const file = path.join(await fs.realpath(root), real);
  if (openKind(path.basename(file)) !== 'open') throw new Error('not a kind to open');
  const stat = await orNull(fs.stat(file));
  if (!stat) throw new Error('nothing is there');
  if (!stat.isFile()) throw new Error('not a file');
  return file;
}

/**
 * The file itself (symlinks followed) of a picture, to be shown. Whether it is one is said by its own name, not by
 * that of a link to it.
 */
export async function pictureFile(root: string, rel: string): Promise<string | 'missing' | 'notPicture'> {
  const place = await locate(root, rel);
  if (!place) return 'missing';
  const file = path.join(await fs.realpath(root), place.real);
  if (fileKind(path.basename(file)) !== 'image') return 'notPicture';
  return (await orNull(fs.stat(file)))?.isFile() ? file : 'missing';
}

/** Where a file of the OS (an absolute path) is in the project, symlinks followed; null when it is not in it. */
export async function relativePath(root: string, absolute: string): Promise<string | null> {
  if (!path.isAbsolute(absolute)) return null;
  try {
    const [realRoot, real] = await Promise.all([fs.realpath(root), fs.realpath(absolute)]);
    if (!contains(realRoot, real)) return null;
    return path.relative(realRoot, real).split(path.sep).join('/') || null;
  } catch {
    // Nothing is there, or it cannot be told where it leads.
    return null;
  }
}

/** See changeablePath. */
export async function locateChangeable(root: string, rel: string): Promise<Place> {
  const place = await locateEntry(root, rel);
  for (const p of [path.relative(root, place.abs), place.real]) {
    if (p.split(path.sep).some((part) => part.toLowerCase() === '.git')) throw new Error('.git is not to be changed');
  }
  return place;
}

/** entryPath for what will be changed, moved or deleted: fails for a `.git`, wherever it is, and all in it as well. */
export async function changeablePath(root: string, rel: string): Promise<string> {
  return (await locateChangeable(root, rel)).abs;
}

/** changeablePath for a file to be written: also fails unless `may` (mayWrite.ts) takes it, and the file it leads to. */
export async function writablePath(root: string, rel: string, may: (path: string, real: string) => boolean): Promise<string> {
  const { abs, real } = await locateChangeable(root, rel);
  if (!may(rel, path.basename(real))) throw new Error('not a file to write');
  return abs;
}

export async function list(root: string, dir: string): Promise<Entry[]> {
  const { abs } = await locateOrThrow(root, dir);
  const base = path.relative(root, abs).split(path.sep).join('/');
  const entries = await Promise.all((await fs.readdir(abs, { withFileTypes: true }))
    .filter((d) => d.name !== '.git')
    .map(async (d): Promise<Entry> => {
      const rel = join(base, d.name);
      return { name: d.name, path: rel, dir: d.isSymbolicLink() ? await isDir(root, rel) : d.isDirectory() };
    }));
  return entries.sort(compareEntries);
}

/** Whether a symlink leads to a folder in the project. */
async function isDir(root: string, rel: string): Promise<boolean> {
  const abs = await inside(root, rel);
  return abs !== null && ((await orNull(fs.stat(abs)))?.isDirectory() ?? false);
}

/** The text comes as it is on the disk, with its BOM and line endings. heldBytes: see KonaiNoteApi. */
export async function read(root: string, rel: string, heldBytes?: number): Promise<FileContent> {
  // NaN or Infinity would lift the limit: what is no size counts as not given.
  const held = Number.isSafeInteger(heldBytes) && heldBytes! >= 0 ? Math.min(heldBytes!, MAX_HELD_BYTES) : null;
  const { abs } = await locateOrThrow(root, rel);
  const stat = await orNull(fs.stat(abs));
  if (!stat) return { kind: 'missing' };
  if (!stat.isFile()) throw new Error('not a file');
  if (stat.size > Math.max(MAX_TEXT_BYTES, held ?? 0)) return { kind: 'tooLarge', bytes: stat.size };
  const bytes = await orNull(fs.readFile(abs));
  if (!bytes) return { kind: 'missing' };
  if (held === null && bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { kind: 'binary' };
  try {
    // ignoreBOM: true is what keeps the BOM in the text.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { kind: 'text', text, ...(fileKind(rel) === 'markdown' && !await isSavable(root, rel) ? { notSavable: true } : {}) };
  } catch {
    return { kind: 'notUtf8' };
  }
}

/** Whether write would take the note that is there. Not all that can go wrong: its folder may take no files. */
async function isSavable(root: string, rel: string): Promise<boolean> {
  try {
    await fs.access(await writablePath(root, rel, isNoteFile), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The waits (ms) between the tries of whileHeld. */
const WAITS = [20, 50, 100, 200, 400];

/**
 * Does something with a file, again when it fails: on Windows it does while another program (a virus scanner, an indexer)
 * holds the file, mostly for a moment.
 */
export async function whileHeld<T>(work: () => Promise<T>): Promise<T> {
  for (const wait of process.platform === 'win32' ? WAITS : []) {
    try {
      return await work();
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(String(codeOf(err)))) throw err;
      await sleep(wait);
    }
  }
  return work();
}

/** Another form needs another pattern in leftovers.ts. */
export const tmpBeside = (file: string): string => path.join(path.dirname(file), `.konai-note-${randomUUID()}.tmp`);

/**
 * Written beside the file and put in its place: no one sees half a file, and a failure leaves the old one. abs is taken
 * as it is, wherever it leads: for what the page names there is write. may is asked last, when all is on the disk, and
 * before each try: false, and the old one stays, when it says no.
 */
export async function writeAtomic(abs: string, data: string | Uint8Array, may: () => Promise<boolean> = async () => true): Promise<boolean> {
  // Through a symlink, the file it leads to is written and the link stays.
  const file = await orNull(fs.realpath(abs)) ?? abs;
  const old = await orNull(fs.stat(file));
  // The rename would replace a read-only file without asking.
  if (old) await fs.access(file, fs.constants.W_OK);
  const mode = old ? old.mode & 0o777 : 0o666;
  const tmp = tmpBeside(file);
  try {
    await fs.writeFile(tmp, data, { flag: 'wx', flush: true, mode });
    // The umask may have taken some of the old permissions away.
    if (old) await fs.chmod(tmp, mode);
    const isWritten = await whileHeld(async () => {
      if (!await may()) return false;
      await fs.rename(tmp, file);
      return true;
    });
    if (!isWritten) await fs.rm(tmp, { force: true });
    return isWritten;
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

/** Only for a note. */
export async function write(root: string, rel: string, text: string): Promise<void> {
  await writeAtomic(await writablePath(root, rel, isNoteFile), text);
}

/** write for a note whose folder may be gone: makes the folders on the way. */
export async function writeBytes(root: string, rel: string, bytes: Uint8Array): Promise<void> {
  const abs = await writablePath(root, rel, isNoteFile);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await writeAtomic(abs, bytes);
}

/** writeBytes for a new file, a note or a picture in asset/: see createAt. */
export async function createFile(root: string, rel: string, bytes: Uint8Array): Promise<boolean> {
  const abs = await writablePath(root, rel, (path, real) => isNoteFile(path, real) || isAssetPicture(path, real));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  return createAt(abs, bytes);
}

/**
 * Makes a new file: false, and nothing written, when the name is taken by then. No one sees half a file: it gets its name
 * when all of it is on the disk. abs is taken as it is, as in writeAtomic.
 */
export async function createAt(abs: string, data: string | Uint8Array): Promise<boolean> {
  const tmp = tmpBeside(abs);
  try {
    await fs.writeFile(tmp, data, { flag: 'wx', flush: true });
    // Not a rename: that would replace what is there.
    await fs.link(tmp, abs).catch((err: unknown) => {
      if (codeOf(err) === 'EEXIST') throw err;
      // No hard links here (FAT, some network drives). Not over another file is worth more than all at once.
      return fs.copyFile(tmp, abs, fs.constants.COPYFILE_EXCL);
    });
    return true;
  } catch (err) {
    if (codeOf(err) === 'EEXIST') return false;
    throw err;
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

/** For a name the page has made up: with a line break or a `\` in it, it is no name that the input takes either. */
function checkName(abs: string): void {
  if (!validName(path.basename(abs))) throw new Error('not a name for a file');
}

/**
 * Notes what is at abs (a link itself, not where it leads), and gives what fails when that is something else by then:
 * while a person is asked about it, the page could put another file there.
 */
export function holding(abs: string): () => void {
  const now = (): string => {
    const { dev, ino } = lstatSync(abs, { bigint: true });
    return `${dev} ${ino}`;
  };
  const before = now();
  return () => { if (now() !== before) throw new Error('something else is there by now'); };
}

/** An empty note or folder; fails when the name is taken. */
export async function create(root: string, rel: string, dir: boolean): Promise<void> {
  const abs = await (dir ? changeablePath(root, rel) : writablePath(root, rel, isNoteFile));
  checkName(abs);
  if (dir) await fs.mkdir(abs);
  else await fs.writeFile(abs, '', { flag: 'wx' });
}

/** Where a rename leads; fails when `to` is taken. */
async function renaming(root: string, from: string, to: string): Promise<{ absFrom: string; absTo: string }> {
  const absFrom = await changeablePath(root, from);
  const absTo = await changeablePath(root, to);
  checkName(absTo);
  const there = await orNull(fs.lstat(absTo, { bigint: true }));
  if (there) {
    // readme.md → README.md where case does not count (Windows): what is there is the file itself.
    const own = await fs.lstat(absFrom, { bigint: true });
    const sameFile = there.ino === own.ino && there.dev === own.dev;
    if (!sameFile || absFrom.toLowerCase() !== absTo.toLowerCase()) throw new Error('the name is taken');
  }
  return { absFrom, absTo };
}

/**
 * Fails when `to` is taken. A file only gets another ending when mayEnd says so, which is given both names (the paths,
 * when it goes to another folder): a note could become a script by it. false, and nothing done, when that says no.
 */
export async function rename(root: string, from: string, to: string, mayEnd: (from: string, to: string) => Promise<boolean>): Promise<boolean> {
  const { absFrom, absTo } = await renaming(root, from, to);
  const alike = sameEnding(path.basename(absFrom), path.basename(absTo));
  if (alike || (await fs.stat(absFrom)).isDirectory()) {
    // Right before it, with nothing between: what was a folder could be a file by now.
    if (!alike && !statSync(absFrom).isDirectory()) throw new Error('not a folder any more');
    renameSync(absFrom, absTo);
    return true;
  }
  const sameDir = path.dirname(absFrom) === path.dirname(absTo);
  const nameOf = (abs: string): string => (sameDir ? path.basename(abs) : path.relative(root, abs).split(path.sep).join('/'));
  const still = holding(absFrom);
  if (!await mayEnd(nameOf(absFrom), nameOf(absTo))) return false;
  // The answer may have taken long.
  await renaming(root, from, to);
  still();
  renameSync(absFrom, absTo);
  return true;
}
