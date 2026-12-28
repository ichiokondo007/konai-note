// Follows a folder and all under it on Linux: a watcher for each folder, as inotify has it. Node's own `recursive` does the
// same there; but when a file takes a folder's place it throws in a callback of its own, with no 'error' to listen to, and
// it is deaf to a folder that was deleted and made again (Node 24: lib/internal/fs/recursive_watch.js). Node only (no electron).
import nodeFs from 'node:fs';
import path from 'node:path';

/** In Electron, node:fs takes an .asar for a folder. original-fs is Electron's node:fs without that; plain Node has none. */
const { lstatSync, readdirSync } = (process.getBuiltinModule('original-fs') as typeof nodeFs | undefined) ?? nodeFs;

/** So long are the folders gone through before others have their turn: 10,000 of them take more than 100 ms. */
const SLICE_MS = 10;

/** What only says that a folder is not there any more, or is not for this person. Anything else: no more watchers. */
const PASSED_OVER = ['ENOENT', 'ENOTDIR', 'EACCES', 'ELOOP'];

export interface FoldersHost {
  /** Whether no one is to hear of a path, given by its parts. */
  ignored(parts: string[]): boolean;
  /** A path relative to the root that is new, changed or gone; '': any may be. Maybe also one that never was: see heard. */
  onName(name: string): void;
  /** There will be no more of them; told once, maybe before watchFolders returns. */
  onLost(): void;
  /** All folders are watched; told once, maybe before watchFolders returns. What was changed until then may not be told. */
  onStanding(): void;
}

/** A folder, or a link, where it was found. */
interface Place {
  /** Relative to the root, which is ''. */
  path: string;
  /** null: not looked at yet, or it may not be read. */
  watcher: nodeFs.FSWatcher | null;
  inside: Map<string, Place>;
  /** It is not there any more, or it has to be looked at anew. */
  left: boolean;
}

/**
 * When so many notices come in one turn, others may be lost: the OS keeps only some for a program that is busy, 16,384 if
 * no one has set it, and libuv does not pass on that there were more. Half of them: those of folders that are not watched
 * any more are not seen here.
 */
function tooMany(): number {
  try {
    return Number(nodeFs.readFileSync('/proc/sys/fs/inotify/max_queued_events', 'utf8')) / 2;
  } catch {
    return 8192;
  }
}

/** What tells a folder from another one that takes its place, also when that gets its number; null when none is there. */
function idOf(dir: string): string | null {
  try {
    const { dev, ino, birthtimeMs } = nodeFs.statSync(dir);
    return `${dev} ${ino} ${birthtimeMs}`;
  } catch {
    return null;
  }
}

const newPlace = (at: string): Place => ({ path: at, watcher: null, inside: new Map(), left: false });

function leave(place: Place): void {
  place.left = true;
  place.watcher?.close();
  for (const one of place.inside.values()) leave(one);
}

/** Call what it gives to stop. */
export function watchFolders(root: string, { ignored, onName, onLost, onStanding }: FoldersHost): () => void {
  const id = idOf(root);
  const most = tooMany();
  let top = newPlace('');
  /** Folders to be looked at. isNews: what is in them is to be told. The last one is the next: news before the rest. */
  const waiting: { place: Place; isNews: boolean }[] = [{ place: top, isNews: false }];
  /** When nothing waits any more. */
  let onLooked: (() => void) | null = onStanding;
  /** The next goOn. libuv gives all notices there are before it. */
  let turn: NodeJS.Immediate | null = null;
  /** Those that have come since the last one. */
  let notices = 0;
  let over = false;

  function stop(): void {
    over = true;
    if (turn) clearImmediate(turn);
    leave(top);
  }

  function lose(): void {
    if (over) return;
    stop();
    onLost();
  }

  const isIgnored = (at: string): boolean => ignored(at.split('/'));

  function start(place: Place, listener: (event: string, name: string | null) => void): void {
    place.watcher = nodeFs.watch(path.join(root, place.path), listener);
    place.watcher.on('error', lose);
  }

  /** Watches what is new in place, if it has to be. A folder only waits for its turn. */
  function enter(place: Place, name: string, kind: nodeFs.Dirent | nodeFs.Stats, isNews: boolean): void {
    const found = newPlace(place.path === '' ? name : `${place.path}/${name}`);
    if (kind.isDirectory()) {
      // None for the thousands in node_modules.
      if (isIgnored(`${found.path}/any`)) return;
      waiting.push({ place: found, isNews });
    } else if (kind.isSymbolicLink()) {
      if (isIgnored(found.path)) return;
      // Not followed: that what it leads to is another one is told as a change of the link, and nothing of what is deeper.
      attempt(found, () => start(found, () => onName(found.path)));
    } else return;
    place.inside.set(name, found);
  }

  /** Does run, which watches place; whether that worked. */
  function attempt(place: Place, run: () => void): boolean {
    try {
      run();
      return true;
    } catch (cause) {
      if (place === top || !PASSED_OVER.includes((cause as NodeJS.ErrnoException).code ?? '')) lose();
      place.watcher?.close();
      place.watcher = null;
      return false;
    }
  }

  function look(place: Place, isNews: boolean): void {
    let entries: nodeFs.Dirent[] = [];
    // In this order: what is made after it was read is heard of.
    const works = attempt(place, () => {
      start(place, (event, name) => heard(place, event, name));
      entries = readdirSync(path.join(root, place.path), { withFileTypes: true });
    });
    if (!works) return;
    for (const entry of entries) {
      if (over) return;
      if (isNews) onName(place.path === '' ? entry.name : `${place.path}/${entry.name}`);
      enter(place, entry.name, entry, isNews);
    }
  }

  function heard(place: Place, event: string, name: string | null): void {
    if (over || name === null) return;
    notices++;
    turn ??= setImmediate(goOn);
    // What happens to a folder itself is told by its own name, as if that were in it. Of the root no other one tells.
    if (place === top && event === 'rename' && name === path.basename(root) && idOf(root) !== id) return lose();
    const at = place.path === '' ? name : `${place.path}/${name}`;
    onName(at);
    // What happens to a folder is always a 'rename', also when only its rights are others (libuv does not take IN_ISDIR away).
    if (event !== 'rename' || isIgnored(at)) return;
    // The watcher goes on with the folder that it was started for, wherever that is by now, and would tell it by its old
    // name; and another one may be there. So it is begun anew, whatever has happened.
    const before = place.inside.get(name);
    if (before) leave(before);
    place.inside.delete(name);
    let kind: nodeFs.Stats;
    try {
      kind = lstatSync(path.join(root, at));
    } catch {
      return;
    }
    enter(place, name, kind, true);
  }

  /** Watches all of it as if for the first time. */
  function beginAnew(): void {
    if (idOf(root) !== id) return lose();
    leave(top);
    top = newPlace('');
    waiting.push({ place: top, isNews: false });
    onLooked ??= () => onName('');
  }

  /** Looks at what waits, for a while. */
  function goOn(): void {
    turn = null;
    if (notices >= most) beginAnew();
    notices = 0;
    if (over) return;
    const end = performance.now() + SLICE_MS;
    while (waiting.length > 0) {
      const { place, isNews } = waiting.pop()!;
      if (!place.left) look(place, isNews);
      if (over) return;
      if (performance.now() > end && waiting.length > 0) {
        turn = setImmediate(goOn);
        return;
      }
    }
    const looked = onLooked;
    onLooked = null;
    looked?.();
  }

  goOn();
  return stop;
}
