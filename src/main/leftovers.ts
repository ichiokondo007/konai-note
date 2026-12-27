// The files that a crash of the app has left in the project: written beside a note, and never put in its place
// (writeAtomic in projectFs.ts). One may hold the last text that was typed, in full or in part, and nothing else has
// that: they go to the OS's trash, where they can be got back, and are never deleted.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Entry } from '../core/api.ts';
import { changeablePath } from './projectFs.ts';

/** Exactly what tmpBeside makes: a UUID of version 4. */
const OWN_NAME = /^\.konai-note-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tmp$/;
/** A write takes seconds, but another konai-note may be in the middle of one, on a computer that was put to sleep. */
export const MIN_AGE_MS = 24 * 60 * 60 * 1000;

export function isLeftover(name: string, isFile: boolean, ageMs: number): boolean {
  return OWN_NAME.test(name) && isFile && ageMs >= MIN_AGE_MS;
}

export interface LeftoversHost {
  trash(abs: string): Promise<void>;
  /** The list that was given still has these. */
  onGone(paths: string[]): void;
}

/** Gives what is to be called with each list of a folder. It never rejects: what goes wrong is only logged. */
export function createLeftovers(on: LeftoversHost): (root: string, entries: Entry[]) => Promise<void> {
  /** On their way, or not to be moved: a folder is listed again and again. */
  const tried = new Set<string>();
  return async (root, entries) => {
    const gone: string[] = [];
    for (const { name, path: rel } of entries) {
      if (!OWN_NAME.test(name)) continue;
      const abs = path.join(root, rel);
      if (tried.has(abs)) continue;
      tried.add(abs);
      try {
        // A link is not followed.
        const stat = await fs.lstat(abs);
        if (isLeftover(name, stat.isFile(), Date.now() - stat.mtimeMs)) {
          await on.trash(await changeablePath(root, rel));
          gone.push(rel);
        } else tried.delete(abs);
      } catch (cause) {
        console.error(cause);
      }
    }
    if (gone.length > 0) on.onGone(gone);
  };
}
