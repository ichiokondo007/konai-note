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
import { orNull, whileHeld } from './projectFs.ts';
import { inRealTime, type WatchParts } from './watch.ts';

/** How long nothing may have changed before it is looked at: one save, or a `git pull`, is many changes. */
const QUIET_MS = 500;
/** How long that is waited for in a folder that is never quiet. */
const LONGEST_MS = 10_000;
/**
 * How late the notice of a change may come, at the most: the watcher gathers them for a moment (watch.ts), and this
 * process may be busy. What was seen less long ago may be half of a `git pull`.
 */
const LATE_MS = 5000;
/** One that has failed is tried again after this time, and after twice as long each time that it fails again, up to the second. */
const AGAIN_MS = 60_000;
const AGAIN_AT_MOST_MS = 60 * 60_000;

/** For one folder: another one gets its own. None of these rejects. What has failed is tried again by itself: see AGAIN_MS. */
export interface DrawingPictures {
  /** As they were told last. */
  readonly all: Drawing[];
  /** What the watcher tells. All is looked at when it is about a drawing or a picture, or does not say what it is about. */
  changed(paths: string[]): void;
  /**
   * To be called at each try to follow the folder, whether that works or not, and when there is another konai-draw: also
   * what has failed is tried again at once. Resolves when all was looked at; what is drawn after it is not waited for.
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
  /** One could not be made by itself: once for each reason, until one was made. null: see KonaiNoteApi. */
  onDrawFailed(why: 'none' | 'failed' | null): void;
  /** For the tests. */
  later?: WatchParts['later'];
  /** ms since any time. */
  now?: () => number;
}

/** A drawing and its picture, as they were read. */
interface Pair {
  /** The drawing itself (links followed), for konai-draw. */
  file: string;
  /** unreadable: it is there, but another program holds it, or it may not be read. */
  state: Drawing['state'] | 'unreadable';
  /** Of what is drawn; '' when that is nothing. */
  hash: string;
  /** Of all bytes of the picture; null: there is none. */
  png: string | null;
  mark: string | null;
  /** Whether a picture may be written there: see putPicture. */
  writable: boolean;
}

/** Someone who waits for a picture, and since when. */
interface Asker { answer(how: Redrawn): void; at: number }

/** When the next try is, and how long that was waited for. */
interface Again { wait: number; until: number }

/**
 * What is known of a drawing: by looks, and by the picture that was written here. What else is seen while that is made may
 * be half of a change.
 */
interface Known {
  /** One that could not be read yet counts as drawn: it is named as one, and that it fails is told. */
  state: Drawing['state'];
  /** Its picture. */
  png: string | null;
  /**
   * The hash of the drawing that this picture belongs to: the one that was there when the picture was first seen, and all
   * was quiet. Another one by now was changed after it. null: that is not known.
   */
  since: string | null;
  /** Whether since was known before for this picture: a notice may have it forgotten, and it is noted again. */
  wasPaired: boolean;
  /**
   * When the picture was first seen, and then when it first got its since. Not later, whatever is saved: from LATE_MS after
   * it, a change counts as one.
   */
  at: number;
  /**
   * The last failure, with what it was of (sameAs). again: null when there was no konai-draw, see absent. null: none, or it
   * was made since, or needs no picture any more.
   */
  failed: { why: 'none' | 'failed'; hash: string; of: string; again: Again | null } | null;
}

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Whether a notice of this path may be about a drawing or its picture. Windows may only tell the folder. */
const isAbout = (path: string): boolean => ['', ASSET, DRAWINGS].includes(path) || pictureOf(path) !== null || drawingOf(path) !== null;

/** The same for two pairs when neither the drawing nor the picture is another one. */
const sameAs = ({ state, hash, png, writable }: Pair): string => [state, hash, png, writable].join();

export function createDrawingPictures({ root, render, onDrawings, onDrawFailed, later = inRealTime, now = () => performance.now() }: DrawingPicturesHost): DrawingPictures {
  const over = new AbortController();
  const known = new Map<string, Known>();
  let told: Drawing[] = [];
  /** There was no konai-draw at the last try: the same for all drawings. null: not so, or one was made since. */
  let absent: Again | null = null;
  /** What onDrawFailed was given since the last picture was made. */
  const toldWhy = new Set<string>();
  /** Someone was told of a failure, here or as the answer to redraw, and not yet that it is over. */
  let isFailureTold = false;

  /** Those whose picture is to be made, each with who has asked for it, and when: no one when it is by itself. */
  const waiting = new Map<string, Asker[]>();
  /** The one that is being made, and of what. */
  let current: string | null = null;
  let making: Pair | null = null;
  let atWork: Promise<void> | null = null;
  /**
   * When the last render was over that might ask a konai-draw again that gave no answer. It takes 30 s to get none: who was
   * waiting by then takes that answer.
   */
  let anewAt = -Infinity;

  /** Since when something has changed that was not looked at in quiet yet, and more may come; null: there is nothing. */
  let stirred: number | null = null;
  let cancel = (): void => {};

  /** For what has failed: nothing else may come that has it tried again. */
  let cancelAgain = (): void => {};
  /** Not before this: the folder could not be read. */
  let unreadUntil = -Infinity;

  function tell(): void {
    if (over.signal.aborted) return;
    if (isFailureTold && ![...known.values()].some(({ failed }) => failed)) {
      isFailureTold = false;
      toldWhy.clear();
      onDrawFailed(null);
    }
    const all = [...known].sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([drawing, { state }]): Drawing => ({ drawing, picture: pictureOf(drawing)!, state, making: waiting.has(drawing) || drawing === current }));
    if (isDeepStrictEqual(all, told)) return;
    told = all;
    onDrawings(all);
  }

  async function readDrawing(file: string): Promise<Pick<Pair, 'state' | 'hash'> | null> {
    try {
      const text = await orNull(whileHeld(() => fs.readFile(file, 'utf8')));
      if (text === null) return null;
      const content = drawingContent(text);
      return { state: content.kind, hash: content.kind === 'drawn' ? sha256(content.content) : '' };
    } catch {
      return { state: 'unreadable', hash: '' };
    }
  }

  /** null: there is no such drawing. */
  async function readPair(drawing: string): Promise<Pair | null> {
    const file = await drawingFile(root, drawing).catch(() => null);
    const read = file === null ? null : await readDrawing(file);
    if (file === null || read === null) return null;
    try {
      const png = await readPicture(root, pictureOf(drawing)!);
      return { file, ...read, png: png && sha256(png), mark: png && markOf(png), writable: true };
    } catch {
      return { file, ...read, png: null, mark: null, writable: false };
    }
  }

  /** Notes what a look has seen. */
  function note(drawing: string, { state, hash, png, writable }: Pair): Known {
    let one = known.get(drawing);
    if (!one || (writable && one.png !== png)) one = { state: one?.state ?? 'drawn', png, since: null, wasPaired: false, at: now(), failed: one?.failed ?? null };
    known.set(drawing, one);
    if (state !== 'unreadable') one.state = state;
    // While more may come, a picture may be there before its drawing: that is no pair.
    if (one.since === null && stirred === null && writable && (state === 'drawn' || state === 'empty')) {
      one.since = hash;
      if (!one.wasPaired) one.at = now();
      one.wasPaired = true;
    }
    return one;
  }

  /** Whether the picture is to be made by itself. It is not when it is another one than that of the last look. */
  function isOld({ since, png }: Known, pair: Pair): boolean {
    return pair.png === png && mustMake(pair.hash, png === null ? null : { mark: pair.mark }, since !== null && since !== pair.hash);
  }

  /** Whether the picture is not just coming from outside, maybe with a drawing that is not there yet. Where there is none, none is lost. */
  const isSettled = ({ png, at }: Known): boolean => png === null || stirred === null || now() - at >= LATE_MS;

  /** For make: what is there is for the next look, or as it should be. That look is not to take it for being made. */
  function leave(): 'same' {
    making = null;
    return 'same';
  }

  /** Whether a konai-draw that gave no answer is asked again: for a person, and when it is time to try again; not for a save. */
  function isAnew(one: Known, pair: Pair, askers: Asker[]): boolean {
    const { failed } = one;
    const isDue = failed?.again && failed.of === sameAs(pair) && now() >= failed.again.until;
    return [...askers.map(({ at }) => at), ...(isDue ? [failed.again!.until] : [])].some((since) => since >= anewAt);
  }

  /** null: the drawing is gone. */
  async function make(drawing: string, askers: Asker[]): Promise<Redrawn | null> {
    const isAsked = askers.length > 0;
    for (;;) {
      // Before each read, too: that may wait for a file that is held.
      if (over.signal.aborted) return 'failed';
      const pair = await readPair(drawing);
      if (over.signal.aborted) return 'failed';
      const one = known.get(drawing);
      if (pair === null || !one) {
        known.delete(drawing);
        return null;
      }
      const before = making;
      making = pair;
      // Another picture came meanwhile: that one stays, or the next look has it made. What was asked for was to replace
      // the one that was there then.
      if (isAsked && before && pair.png !== null && pair.png !== before.png) return leave();
      if (pair.state === 'unreadable') return 'failed';
      one.state = pair.state;
      if (pair.state !== 'drawn') return pair.state;
      if (!pair.writable) return 'failed';
      if (!isAsked && !isOld(one, pair)) return leave();

      const mayAsk = isAnew(one, pair, askers);
      const png = await render(pair.file, over.signal, mayAsk);
      if (mayAsk) anewAt = now();
      if (over.signal.aborted) return 'failed';
      if (png === 'none') return png;
      const isStill = async (): Promise<boolean> => !over.signal.aborted && isDeepStrictEqual(await readPair(drawing), pair) && !over.signal.aborted;
      if (png === 'failed') {
        // It may have been given half a file.
        if (await isStill()) return png;
        continue;
      }
      const marked = withMark(png, pair.hash);
      let isLeft = false;
      const put = await putPicture(root, pictureOf(drawing)!, marked, async () => {
        const is = known.get(drawing);
        // A notice has come since the look: the next one decides.
        isLeft = !isAsked && !(is && isSettled(is));
        if (isLeft) leave();
        return !isLeft && await isStill();
      });
      if (put === 'refused') {
        if (isLeft) return 'same';
        continue;
      }
      toldWhy.clear();
      absent = null;
      // These belong together, whatever comes: no look is needed to know that.
      Object.assign(known.get(drawing) ?? {}, { png: sha256(marked), since: pair.hash, at: -Infinity });
      return put === 'written' ? 'made' : 'same';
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
      making = null;
      tell();
      const how = await make(drawing, askers).catch((cause: unknown) => {
        console.error(cause);
        return 'failed' as const;
      });
      if (!over.signal.aborted) noteFailure(drawing, how, askers.length > 0);
      if (how === 'none') leaveAbsent();
      for (const { answer } of askers) answer(how ?? 'failed');
    }
    atWork = null;
    tell();
    planAgain();
  }

  /** There is no konai-draw: those that have failed for that before are not tried one by one, unless they are asked for. */
  function leaveAbsent(): void {
    for (const [drawing, askers] of waiting) if (askers.length === 0 && known.get(drawing)?.failed?.why === 'none') waiting.delete(drawing);
  }

  /** A try before its time changes nothing about the next one. */
  function after(before: Again | null): Again {
    if (before && now() < before.until) return before;
    const wait = before ? Math.min(2 * before.wait, AGAIN_AT_MOST_MS) : AGAIN_MS;
    return { wait, until: now() + wait };
  }

  /** One timer, for the first that is to be tried again. None while one is made, or after a notice: what follows plans again. */
  function planAgain(): void {
    cancelAgain();
    cancelAgain = () => {};
    if (over.signal.aborted || atWork !== null || stirred !== null) return;
    const untils = [...known.values()].flatMap(({ failed }) => (failed ? [(failed.again ?? absent)?.until ?? now()] : []));
    if (untils.length > 0) cancelAgain = later(() => void lookSoon(), Math.max(Math.max(Math.min(...untils), unreadUntil) - now(), 0));
  }

  function noteFailure(drawing: string, how: Redrawn | null, isAsked: boolean): void {
    const one = known.get(drawing);
    if (!one) return;
    if (how !== 'none' && how !== 'failed') {
      one.failed = null;
      return;
    }
    if (!making) return;
    const before = one.failed;
    const { hash } = making;
    const of = sameAs(making);
    if (how === 'none') absent = after(absent);
    one.failed = { why: how, hash, of, again: how === 'none' ? null : after(before?.of === of ? before.again : null) };
    if (isAsked) isFailureTold = true;
    // One that fails each time is not told again for each other one that is made between.
    if (isAsked || (before?.why === how && before.hash === hash) || toldWhy.has(how)) return;
    toldWhy.add(how);
    isFailureTold = true;
    onDrawFailed(how);
  }

  function work(): void {
    if (waiting.size > 0) atWork ??= makeAll();
    tell();
    planAgain();
  }

  function isNeeded(one: Known, pair: Pair): boolean {
    // Where it cannot be read, or no picture can be written, the person is to hear of it.
    if (pair.state === 'unreadable' || (pair.state === 'drawn' && !pair.writable)) return true;
    return pair.state === 'drawn' && isOld(one, pair);
  }

  /** Whether a look has the picture made. isEager: what has failed is not left alone, nor what may be about to fail. */
  function isTurn(drawing: string, one: Known, pair: Pair, isEager: boolean): boolean {
    if (waiting.has(drawing) || (!isEager && drawing === current && making && sameAs(making) === sameAs(pair))) return false;
    // No program is started where there is none: that may be tried each time.
    if (!isEager && one.failed?.again && one.failed.of === sameAs(pair) && now() < one.failed.again.until) return false;
    return isNeeded(one, pair) && (pair.state === 'unreadable' || !pair.writable || isSettled(one));
  }

  /** The next look is eager: see isTurn. */
  let eager = false;
  async function look(): Promise<void> {
    if (over.signal.aborted) return;
    const isEager = eager;
    eager = false;
    try {
      const drawings = await listDrawings(root);
      for (const drawing of known.keys()) if (!drawings.includes(drawing)) known.delete(drawing);
      for (const drawing of drawings) {
        const pair = await readPair(drawing);
        if (over.signal.aborted) return;
        if (pair === null) {
          known.delete(drawing);
          continue;
        }
        const one = note(drawing, pair);
        if (isTurn(drawing, one, pair, isEager)) waiting.set(drawing, []);
        // Repaired by someone else. While more may come, it may be half of that.
        else if (stirred === null && !isNeeded(one, pair)) one.failed = null;
      }
      unreadUntil = -Infinity;
    } catch (cause) {
      console.error(cause);
      unreadUntil = now() + AGAIN_MS;
    }
    work();
  }

  /** One look after another; one that has not begun is enough for all who ask. */
  let looks: Promise<void> = Promise.resolve();
  let nextLook: Promise<void> | null = null;
  function lookSoon(): Promise<void> {
    nextLook ??= looks = looks.then(() => {
      nextLook = null;
      return look();
    });
    return nextLook;
  }

  /** Looks when nothing has changed for a moment. In between, when that takes too long: not in quiet, and it waits on. */
  function waitForQuiet(): void {
    cancel();
    const left = stirred! + LONGEST_MS - now();
    cancel = later(() => {
      if (left < QUIET_MS) {
        stirred = now();
        waitForQuiet();
      } else stirred = null;
      void lookSoon();
    }, Math.max(Math.min(left, QUIET_MS), 0));
  }

  return {
    get all() { return told; },
    changed: (paths) => {
      if (over.signal.aborted) return;
      if (paths.length === 0 || paths.some(isAbout)) {
        stirred ??= now();
        // The change may have been there before its notice: what was a pair just now may be half of it.
        for (const one of known.values()) if (now() - one.at < LATE_MS) one.since = null;
      }
      // Whatever else changes: it may be of the same `git pull`, which goes on.
      if (stirred !== null) waitForQuiet();
      planAgain();
    },
    lookAtAll: () => {
      eager = true;
      return lookSoon();
    },
    redraw: async (drawing) => {
      // A new one; or none, or another name for one: only the names on the disk are taken.
      if (!known.has(drawing)) await lookSoon();
      if (over.signal.aborted || !known.has(drawing)) return 'failed';
      return new Promise((answer) => {
        waiting.set(drawing, [...waiting.get(drawing) ?? [], { answer, at: now() }]);
        work();
      });
    },
    stop: async () => {
      over.abort();
      cancel();
      cancelAgain();
      for (const { answer } of [...waiting.values()].flat()) answer('failed');
      waiting.clear();
      await atWork;
    },
  };
}
