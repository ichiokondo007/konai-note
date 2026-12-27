// The drawings in the opened folder, and their pictures: when a drawing changes, its picture is made again, one at a time.
// What is to be made is told by the files alone (drawings.ts): no record is kept, so that another note, or another
// computer, comes to the same answer. Node only (no electron), so that the tests run it as it is.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import type { Drawing, Redrawn } from '../core/api.ts';
import { drawingContent, drawingOf, DRAWINGS, mustMake, pictureOf } from '../core/drawings.ts';
import { ASSET } from '../core/mayWrite.ts';
import { markOf, withMark } from '../core/pngMark.ts';
import { drawingFile, listDrawings, putPicture, readPicture } from './drawingFiles.ts';
import type { KonaiDraw } from './konaiDraw.ts';
import { inRealTime, type WatchParts } from './watch.ts';

/** How long nothing may have changed before it is looked at: one save, or a `git pull`, is many changes. */
const QUIET_MS = 500;

/** For one folder: another one gets its own. None of these rejects. */
export interface DrawingPictures {
  /** As they were told last. */
  readonly all: Drawing[];
  /** What the watcher tells. All is looked at when it is about a drawing or a picture, or does not say what it is about. */
  changed(paths: string[]): void;
  /**
   * To be called at each try to follow the folder, whether that works or not. Resolves when all was looked at; what is
   * drawn after it is not waited for.
   */
  lookAtAll(): Promise<void>;
  /** See KonaiNoteApi. */
  redraw(drawing: string): Promise<Redrawn>;
  /**
   * For another folder, or the end of the app: ends what is drawn, and nothing is written or told any more. Resolves when
   * all of that is over.
   */
  stop(): Promise<void>;
}

export interface DrawingPicturesHost {
  /** The opened folder. */
  root: string;
  render: KonaiDraw['render'];
  onDrawings(all: Drawing[]): void;
  /** One could not be made by itself: once for each reason, until one was made. */
  onDrawFailed(why: 'none' | 'failed'): void;
  /** For the tests. */
  later?: WatchParts['later'];
}

/** A drawing and its picture, as they were read. */
interface Pair {
  /** The drawing itself (links followed), for konai-draw. */
  file: string;
  state: Drawing['state'];
  /** Of what is drawn; '' when that is nothing. */
  hash: string;
  /** Of all bytes of the picture; null: there is none. */
  png: string | null;
  mark: string | null;
  /** Whether a picture may be written there: see putPicture. */
  writable: boolean;
}

interface Known {
  state: Drawing['state'];
  hash: string;
  /**
   * The drawing that was there when its picture was first seen as it is now: another one by now was changed after it.
   * null: that is not known.
   */
  since: { hash: string; png: string | null } | null;
  /** The last failure: why, and with what hash. null: none, or it was made since. */
  failed: string | null;
}

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Whether a notice of this path may be about a drawing or its picture. Windows may only tell the folder. */
const isAbout = (path: string): boolean => ['', ASSET, DRAWINGS].includes(path) || pictureOf(path) !== null || drawingOf(path) !== null;

export function createDrawingPictures({ root, render, onDrawings, onDrawFailed, later = inRealTime }: DrawingPicturesHost): DrawingPictures {
  const over = new AbortController();
  const known = new Map<string, Known>();
  let told: Drawing[] = [];
  /** What onDrawFailed was given since the last picture was made. */
  const toldWhy = new Set<string>();

  /** Those whose picture is to be made, each with who has asked for it: no one when it is by itself. */
  const waiting = new Map<string, ((how: Redrawn) => void)[]>();
  /** The one that is being made. */
  let current: string | null = null;
  let atWork: Promise<void> | null = null;

  /** Something has changed that was not looked at yet, and more may come. */
  let stirred = false;
  let cancel = (): void => {};

  function tell(): void {
    if (over.signal.aborted) return;
    const all = [...known].sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([drawing, { state }]): Drawing => ({ drawing, picture: pictureOf(drawing)!, state, making: waiting.has(drawing) || drawing === current }));
    if (isDeepStrictEqual(all, told)) return;
    told = all;
    onDrawings(all);
  }

  /** null: there is no such drawing. */
  async function readPair(drawing: string): Promise<Pair | null> {
    const file = await drawingFile(root, drawing).catch(() => null);
    if (file === null) return null;
    // One that cannot be read is no drawing for now.
    const content = drawingContent(await fs.readFile(file, 'utf8').catch(() => ''));
    const read = { file, state: content.kind, hash: content.kind === 'drawn' ? sha256(content.content) : '' };
    try {
      const png = await readPicture(root, pictureOf(drawing)!);
      return { ...read, png: png && sha256(png), mark: png && markOf(png), writable: true };
    } catch {
      return { ...read, png: null, mark: null, writable: false };
    }
  }

  /** Reads a pair, and notes what is known by it. isListed: it was just found; else only one that is known is noted. */
  async function see(drawing: string, isListed = false): Promise<Pair | null> {
    const pair = await readPair(drawing);
    const before = known.get(drawing);
    if (pair === null) known.delete(drawing);
    else if (before || isListed) {
      let since = before?.since ?? null;
      if (pair.writable && pair.state !== 'notDrawing' && (since === null || since.png !== pair.png)) {
        // While more may come, a picture may be there before its drawing: that is no pair.
        since = stirred ? null : { hash: pair.hash, png: pair.png };
      }
      known.set(drawing, { state: pair.state, hash: pair.hash, since, failed: before?.failed ?? null });
    }
    return pair;
  }

  /** Whether the picture is to be made by itself. */
  function isOld(drawing: string, { hash, png, mark }: Pair): boolean {
    const since = known.get(drawing)?.since ?? null;
    return mustMake(hash, png === null ? null : { mark }, since !== null && since.png === png && since.hash !== hash);
  }

  /** null: the drawing is gone. */
  async function make(drawing: string, isAsked: boolean): Promise<Redrawn | null> {
    let anyway = isAsked;
    for (let pair = await see(drawing); ;) {
      if (over.signal.aborted) return 'failed';
      if (pair === null) return null;
      if (pair.state !== 'drawn') return pair.state;
      const before = pair;
      if (!before.writable) return 'failed';
      if (!anyway && !isOld(drawing, before)) return 'same';
      const png = await render(before.file, over.signal);
      if (png === 'none') return png;
      const isStill = async (): Promise<boolean> => isDeepStrictEqual(await see(drawing), before) && !over.signal.aborted;
      if (png === 'failed') {
        // It may have been given half a file.
        if (await isStill()) return png;
      } else {
        const put = await putPicture(root, pictureOf(drawing)!, withMark(png, before.hash), isStill);
        if (put !== 'refused') {
          toldWhy.clear();
          return put === 'written' ? 'made' : 'same';
        }
      }
      pair = await see(drawing);
      // What was asked for was to replace the picture that was there then.
      anyway &&= pair?.png === before.png;
    }
  }

  /** What is asked for comes first, and what has failed before comes last: it may take long, and fail again. */
  function next(): string | null {
    const rank = (drawing: string): number => (waiting.get(drawing)!.length > 0 ? 0 : known.get(drawing)?.failed ? 2 : 1);
    return [...waiting.keys()].sort((a, b) => rank(a) - rank(b))[0] ?? null;
  }

  async function makeAll(): Promise<void> {
    while ((current = next()) !== null) {
      const drawing = current;
      const askers = waiting.get(drawing)!;
      waiting.delete(drawing);
      tell();
      const how = await make(drawing, askers.length > 0).catch((cause: unknown) => {
        console.error(cause);
        return 'failed' as const;
      });
      if (!over.signal.aborted) noteFailure(drawing, how, askers.length > 0);
      for (const answer of askers) answer(how ?? 'failed');
    }
    atWork = null;
    tell();
  }

  function noteFailure(drawing: string, how: Redrawn | null, isAsked: boolean): void {
    const one = known.get(drawing);
    if (!one) return;
    if (how !== 'none' && how !== 'failed') {
      one.failed = null;
      return;
    }
    const before = one.failed;
    one.failed = `${how} ${one.hash}`;
    // One that fails each time is not told again for each other one that is made between.
    if (isAsked || before === one.failed || toldWhy.has(how)) return;
    toldWhy.add(how);
    onDrawFailed(how);
  }

  function work(): void {
    if (waiting.size > 0) atWork ??= makeAll();
    tell();
  }

  async function look(): Promise<void> {
    if (over.signal.aborted) return;
    try {
      const drawings = await listDrawings(root);
      for (const drawing of known.keys()) if (!drawings.includes(drawing)) known.delete(drawing);
      for (const drawing of drawings) {
        const pair = await see(drawing, true);
        if (over.signal.aborted) return;
        // Where none can be written, the person is to hear of it.
        if (pair?.state === 'drawn' && (!pair.writable || isOld(drawing, pair)) && !waiting.has(drawing)) waiting.set(drawing, []);
      }
    } catch (cause) {
      console.error(cause);
    }
    work();
  }

  /** One look after another; one that has not begun is enough for all who ask. */
  let looks: Promise<void> = Promise.resolve();
  let nextLook: Promise<void> | null = null;
  function lookAtAll(): Promise<void> {
    nextLook ??= looks = looks.then(() => {
      nextLook = null;
      return look();
    });
    return nextLook;
  }

  return {
    get all() { return told; },
    changed: (paths) => {
      if (over.signal.aborted || (paths.length > 0 && !paths.some(isAbout))) return;
      cancel();
      stirred = true;
      cancel = later(() => {
        stirred = false;
        void lookAtAll();
      }, QUIET_MS);
    },
    lookAtAll,
    redraw: async (drawing) => {
      // A new one; or none, or another name for one: only the names on the disk are taken.
      if (!known.has(drawing)) await lookAtAll();
      if (over.signal.aborted || !known.has(drawing)) return 'failed';
      return new Promise((resolve) => {
        waiting.set(drawing, [...waiting.get(drawing) ?? [], resolve]);
        work();
      });
    },
    stop: async () => {
      over.abort();
      cancel();
      for (const answer of [...waiting.values()].flat()) answer('failed');
      waiting.clear();
      await atWork;
    },
  };
}
