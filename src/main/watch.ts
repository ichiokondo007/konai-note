// Follows the changes in the opened folder, whoever makes them. Node only (no electron), so that the tests run it
// as it is; they put their own events and clock in.
import fs from 'node:fs';
import path from 'node:path';

const GATHER_MS = 150;

export interface WatchParts {
  /**
   * Calls onName with each changed path, relative to root in the OS's form, until what it gives is called; onLost when
   * there will be no more of them.
   */
  source: (root: string, onName: (name: string) => void, onLost: () => void) => () => void;
  /** Runs `run` in ms, unless what it gives is called before. */
  later: (run: () => void, ms: number) => () => void;
  /** What the OS puts between the parts of a path. */
  sep: string;
}

/** Whether no one is to hear of a path: in Git's or npm's folder, or a file that is half written (projectFs.ts). */
function ignored(parts: string[]): boolean {
  return parts.includes('.git')
    || parts.slice(0, -1).includes('node_modules')
    || /^\.konai-note-.*\.tmp$/.test(parts[parts.length - 1]);
}

/** What tells a folder from another one that takes its place; null when none is there. */
function idOf(dir: string): string | null {
  try {
    const { dev, ino } = fs.statSync(dir);
    return `${dev} ${ino}`;
  } catch {
    return null;
  }
}

function fsEvents(root: string, onName: (name: string) => void, onLost: () => void): () => void {
  const options = {
    recursive: true,
    // Linux has one watcher for each folder: none for the thousands in node_modules. Newer than @types/node 22;
    // a Node that does not know it watches them, and what they tell is dropped in watch().
    ignore: (name: string) => ignored(name.split(path.sep)),
  };
  try {
    const id = idOf(root);
    const watcher = fs.watch(root, options, (_event, name) => {
      if (name === null) return;
      onName(name);
      // Linux tells of the folder itself by an empty name, and makes no error of it when that is gone.
      if (name === '' && idOf(root) !== id) lose();
    });
    const lose = (): void => {
      watcher.close();
      onLost();
    };
    // The folder is gone, or the OS has no more watchers to give.
    watcher.on('error', lose);
    return () => watcher.close();
  } catch {
    onLost();
    return () => {};
  }
}

export const inRealTime: WatchParts['later'] = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/**
 * Tells the changes under root as lists of paths, relative and separated by `/`; nothing under `.git/` and
 * `node_modules/`. What comes within 150 ms is told once, each path once. Call what it gives to stop.
 * lost: they cannot be told any more; told once, maybe before this returns. A note is still not written over them:
 * it reads its file before it saves (editor/noteSaving.ts).
 */
export function watch(root: string, cb: (paths: string[]) => void, lost: () => void, parts: Partial<WatchParts> = {}): () => void {
  const { source = fsEvents, later = inRealTime, sep = path.sep } = parts;
  const gathered = new Set<string>();
  let cancel = (): void => {};
  let over = false;
  const stop = source(root, (name) => {
    const names = name.split(sep);
    // '' is the folder itself.
    if (name === '' || ignored(names)) return;
    if (gathered.size === 0) {
      cancel = later(() => {
        const paths = [...gathered];
        gathered.clear();
        cb(paths);
      }, GATHER_MS);
    }
    gathered.add(names.join('/'));
  }, () => {
    if (over) return;
    over = true;
    lost();
  });
  return () => {
    over = true;
    stop();
    cancel();
  };
}
