// Follows the changes in the opened folder, whoever makes them. Node only (no electron), so that the tests run it
// as it is; they put their own events and clock in.
import fs from 'node:fs';
import path from 'node:path';
import { watchFolders } from './watchFolders.ts';

const GATHER_MS = 150;

export interface WatchParts {
  /**
   * Calls onName with each changed path, relative to root in the OS's form ('': any may have changed), until what it gives
   * is called; onStanding when none is missed from now on; onLost when there will be no more of them.
   */
  source: (root: string, onName: (name: string) => void, onLost: () => void, onStanding: () => void) => () => void;
  /** Runs `run` in ms, unless what it gives is called before. */
  later: (run: () => void, ms: number) => () => void;
  /** What the OS puts between the parts of a path. */
  sep: string;
}

export interface WatchHost {
  /** Paths relative to root and separated by `/`; '': any may have changed. */
  changed(paths: string[]): void;
  /**
   * They cannot be told any more; told once, maybe before watch returns. A note is still not written over them: it reads
   * its file before it saves (editor/noteSaving.ts).
   */
  lost(): void;
  /** All is followed; told once, maybe before watch returns. What was changed until then has to be looked for. */
  standing(): void;
}

/** Whether no one is to hear of a path: in Git's or npm's folder, or a file that is half written (projectFs.ts). */
function ignored(parts: string[]): boolean {
  return parts.includes('.git')
    || parts.slice(0, -1).includes('node_modules')
    || /^\.konai-note-.*\.tmp$/.test(parts[parts.length - 1]);
}

/** Windows and macOS follow all that is in a folder by themselves. */
export function fsEvents(root: string, onName: (name: string) => void, onLost: () => void, onStanding: () => void): () => void {
  try {
    // Windows tells no name when more has changed at once than it could keep (libuv: src/win/fs-event.c).
    const watcher = fs.watch(root, { recursive: true }, (_event, name) => onName(name ?? ''));
    // The folder is gone, or the OS does not go on.
    watcher.on('error', () => {
      watcher.close();
      onLost();
    });
    onStanding();
    return () => watcher.close();
  } catch {
    onLost();
    return () => {};
  }
}

const ofThisOS: WatchParts['source'] = process.platform === 'linux'
  ? (root, onName, onLost, onStanding) => watchFolders(root, { ignored, onName, onLost, onStanding })
  : fsEvents;

export const inRealTime: WatchParts['later'] = (run, ms) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/**
 * Tells the changes under root; nothing under `.git/` and `node_modules/`. What comes within 150 ms is told once, each path
 * once. Call what it gives to stop.
 */
export function watch(root: string, on: WatchHost, parts: Partial<WatchParts> = {}): () => void {
  const { source = ofThisOS, later = inRealTime, sep = path.sep } = parts;
  const gathered = new Set<string>();
  let cancel = (): void => {};
  let over = false;
  const stop = source(root, (name) => {
    const names = name.split(sep);
    if (ignored(names)) return;
    if (gathered.size === 0) {
      cancel = later(() => {
        const paths = [...gathered];
        gathered.clear();
        on.changed(paths);
      }, GATHER_MS);
    }
    gathered.add(names.join('/'));
  }, () => {
    if (over) return;
    over = true;
    on.lost();
  }, () => on.standing());
  return () => {
    over = true;
    stop();
    cancel();
  };
}
