// The settings in their file. Node only (no electron), so that the tests run it as it is.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkSettings, type Settings } from '../core/settings.ts';
import { write } from './projectFs.ts';

export interface SettingsFile {
  readonly now: Settings;
  /** Holds at once, and is written when something is another than before. Rejects when that fails; it holds even so. */
  change(what: Partial<Settings>): Promise<void>;
  /** Resolves when nothing is being written any more. */
  settled(): Promise<void>;
}

/** A file that is not there or broken gives defaults, and is left as it is until something changes. */
export function openSettings(file: string, defaults: Settings): SettingsFile {
  let read: unknown = null;
  try {
    read = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // As at the first start.
  }
  let now = checkSettings(read, defaults);
  const textOf = (settings: Settings): string => `${JSON.stringify(settings, null, 2)}\n`;
  let written = textOf(now);
  // One write at a time, each of what holds by then.
  let queue: Promise<void> = Promise.resolve();
  return {
    get now() { return now; },
    change: (what) => {
      now = { ...now, ...what };
      const done = queue.then(async () => {
        const text = textOf(now);
        if (text === written) return;
        await write(path.dirname(file), path.basename(file), text);
        written = text;
      });
      queue = done.catch(() => undefined);
      return done;
    },
    settled: () => queue,
  };
}
