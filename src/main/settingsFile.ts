// The settings in their file. Node only (no electron), so that the tests run it as it is.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { checkSettings, type Settings } from '../core/settings.ts';
import { writeAtomic } from './projectFs.ts';

export interface SettingsFile {
  readonly now: Settings;
  /**
   * Holds at once, and is written when something is another than before. Rejects when that fails; it holds even so. Only
   * what is another here is changed in the file: another running app may have written the rest of it.
   */
  change(what: Partial<Settings>): Promise<void>;
  /** Resolves when nothing is being written any more. */
  settled(): Promise<void>;
}

/** A file that is not there or broken gives defaults, and is left as it is until something changes. readText: for the tests. */
export function openSettings(file: string, defaults: Settings, readText = (path: string): Promise<string> => readFile(path, 'utf8')): SettingsFile {
  let read: unknown = null;
  try {
    read = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // As at the first start.
  }
  let now = checkSettings(read, defaults);
  /** What was changed here and is not in the file yet. */
  let unwritten: Partial<Settings> = {};

  /** Empty when there is no file. One that cannot be read just now may have what another app has written: that is an error. */
  async function textNow(): Promise<string> {
    try {
      return await readText(file);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw cause;
    }
  }

  async function write(): Promise<void> {
    const mine = unwritten;
    if (Object.keys(mine).length === 0) return;
    unwritten = {};
    try {
      const text = await textNow();
      let there: unknown = null;
      try {
        there = JSON.parse(text);
      } catch {
        // Not there, or broken: what holds here is written.
      }
      const next = `${JSON.stringify({ ...checkSettings(there, now), ...mine }, null, 2)}\n`;
      if (next !== text) await writeAtomic(file, next);
    } catch (cause) {
      unwritten = { ...mine, ...unwritten };
      throw cause;
    }
  }

  // One write at a time, each of what holds by then.
  let queue: Promise<void> = Promise.resolve();
  return {
    get now() { return now; },
    change: (what) => {
      const before = now;
      now = { ...now, ...what };
      const isOther = (key: string): boolean => !isDeepStrictEqual(before[key as keyof Settings], now[key as keyof Settings]);
      unwritten = { ...unwritten, ...Object.fromEntries(Object.entries(what).filter(([key]) => isOther(key))) };
      const done = queue.then(write);
      queue = done.catch(() => undefined);
      return done;
    },
    settled: () => queue,
  };
}
