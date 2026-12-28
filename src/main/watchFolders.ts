// Follows a folder and all under it on Linux: a watcher for each folder, as inotify has it. Node's own `recursive` does the
// same there; but when a file takes a folder's place it throws in a callback of its own, with no 'error' to listen to, and
// it is deaf to a folder that was deleted and made again (Node 24: lib/internal/fs/recursive_watch.js). Node only (no electron).
import nodeFs from 'node:fs';
import path from 'node:path';

/** In Electron, node:fs takes an .asar for a folder. original-fs is Electron's node:fs without that; plain Node has none. */
const { lstatSync, readdirSync } = (process.getBuiltinModule('original-fs') as typeof nodeFs | undefined) ?? nodeFs;

/** So long are the folders gone through before others have their turn: 10,000 of them take more than 100 ms. */
const SLICE_MS = 10;

/** There are no more watchers. Anything else is about one folder: it is gone, not for this person, on a dead mount, too deep. */
const NO_MORE = ['ENOSPC', 'EMFILE', 'ENFILE', 'ENOMEM'];

/**
 * After that, links that lead to nothing are looked at again. What one led to may be written anew right after it was deleted;
 * out of the project, no one tells of that. And there may be thousands of them: not at every change.
 */
const LINKS_AGAIN_MS = 250;
/** What is thrown for them. An error for each would take most of the time. */
const NOTHING_THERE = Object.assign(new Error('a link leads to nothing'), { code: 'ENOENT' });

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
  /** The folder it is in, and its name there; null for the root. */
  from: { place: Place; name: string } | null;
  isLink: boolean;
  /** null: not looked at yet, or it cannot be watched. */
  watcher: nodeFs.FSWatcher | null;
  inside: Map<string, Place>;
  /** It is not there any more, or it has to be looked at anew. Its watcher may still be open: see leave in watchFolders. */
  left: boolean;
}

/**
 * When so many notices come in one turn, others may be lost: the OS keeps only some for a program that is busy, 16,384 if
 * no one has set it, and libuv does not pass on that there were more. Half of them: those that were still on their way
 * when a watcher was closed are not seen here.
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

const newRoot = (): Place => ({ path: '', from: null, isLink: false, watcher: null, inside: new Map(), left: false });

function newPlace(place: Place, name: string, isLink: boolean): Place {
  const at = place.path === '' ? name : `${place.path}/${name}`;
  return { path: at, from: { place, name }, isLink, watcher: null, inside: new Map(), left: false };
}

function forAll(place: Place, run: (one: Place) => void): void {
  run(place);
  for (const one of place.inside.values()) forAll(one, run);
}

function close(place: Place): void {
  forAll(place, (one) => {
    one.left = true;
    one.watcher?.close();
  });
}

/** Call what it gives to stop. */
export function watchFolders(root: string, { ignored, onName, onLost, onStanding }: FoldersHost): () => void {
  const id = idOf(root);
  const most = tooMany();
  let top = newRoot();
  /** Folders and links to be looked at. isNews: what is in them is to be told. The last one is the next: news before the rest. */
  const waiting: { place: Place; isNews: boolean }[] = [{ place: top, isNews: false }];
  /** Those that were left in this turn. */
  const leaving: Place[] = [];
  /** Links that lead to nothing. */
  const broken = new Set<Place>();
  /** Those of them that are to be looked at again, when nothing else waits. */
  let brokenAgain: Place[] = [];
  let linksAgain: NodeJS.Timeout | null = null;
  /** One is broken since linksAgain was set: that is too early for it. */
  let onceMore = false;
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
    if (linksAgain) clearTimeout(linksAgain);
    closeLeft();
    close(top);
  }

  function lose(): void {
    if (over) return;
    stop();
    onLost();
  }

  const isIgnored = (at: string): boolean => ignored(at.split('/'));

  /**
   * Nothing is told of place any more. Its watchers are only closed when all notices of this turn are there: the many of a
   * folder that was moved have to count, or no one would know that others were lost.
   */
  function leave(place: Place): void {
    forAll(place, (one) => { one.left = true; });
    leaving.push(place);
  }

  function closeLeft(): void {
    for (const place of leaving.splice(0)) close(place);
  }

  function start(place: Place): void {
    place.watcher = nodeFs.watch(path.join(root, place.path), (event, name) => {
      if (over) return;
      notices++;
      turn ??= setImmediate(goOn);
      // Only by that is anything there that was not before.
      if (event === 'rename') lookForBroken();
      if (place.left) return;
      // What a link leads to may be another one after a 'rename'. The watcher is still with the one before: it is begun anew.
      if (place.isLink) heard(place.from!.place, event, place.from!.name);
      else if (name !== null) heard(place, event, name);
    });
    place.watcher.on('error', lose);
  }

  /** Has what is new in place watched, if it has to be, when its turn comes. */
  function enter(place: Place, name: string, kind: nodeFs.Dirent | nodeFs.Stats, isNews: boolean): void {
    const isLink = kind.isSymbolicLink();
    if (!isLink && !kind.isDirectory()) return;
    const found = newPlace(place, name, isLink);
    // None for the thousands in node_modules.
    if (isIgnored(isLink ? found.path : `${found.path}/any`)) return;
    place.inside.set(name, found);
    waiting.push({ place: found, isNews });
  }

  /** Does run, which watches place. Gives null when that worked, else why not. */
  function attempt(place: Place, run: () => void): string | null {
    try {
      run();
      return null;
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code ?? 'unknown';
      if (place === top || NO_MORE.includes(code)) lose();
      place.watcher?.close();
      place.watcher = null;
      return code;
    }
  }

  /** Not followed: that what it leads to is another one is told as a change of the link, and nothing of what is deeper. */
  function lookAtLink(place: Place, isNews: boolean): void {
    const why = attempt(place, () => {
      if (!nodeFs.statSync(path.join(root, place.path), { throwIfNoEntry: false })) throw NOTHING_THERE;
      start(place);
    });
    const wasBroken = broken.has(place);
    if (why === 'ENOENT' || why === 'ENOTDIR') {
      if (over || wasBroken) return;
      broken.add(place);
      onceMore = linksAgain !== null;
      lookForBroken();
      return;
    }
    // Any other failure stays: that of a dead mount may take long each time.
    broken.delete(place);
    // Also what was changed behind it while it waited.
    if (why === null && (isNews || wasBroken)) onName(place.path);
  }

  /** Has the broken links looked at again in a moment. */
  function lookForBroken(): void {
    if (broken.size === 0) return;
    linksAgain ??= setTimeout(() => {
      linksAgain = null;
      if (onceMore || brokenAgain.length > 0) {
        onceMore = false;
        lookForBroken();
      }
      // Those of the last time may not all have had their turn: they go first.
      if (brokenAgain.length === 0) brokenAgain = [...broken];
      turn ??= setImmediate(goOn);
    }, LINKS_AGAIN_MS);
  }

  function look(place: Place, isNews: boolean): void {
    if (place.isLink) return lookAtLink(place, isNews);
    let entries: nodeFs.Dirent[] = [];
    // In this order: what is made after it was read is heard of.
    const why = attempt(place, () => {
      start(place);
      entries = readdirSync(path.join(root, place.path), { withFileTypes: true });
    });
    if (why !== null) return;
    // What a link leads to may have come with it, untold.
    lookForBroken();
    for (const entry of entries) {
      if (over) return;
      if (isNews) onName(place.path === '' ? entry.name : `${place.path}/${entry.name}`);
      enter(place, entry.name, entry, isNews);
    }
  }

  /** Something is told of name, in place. */
  function heard(place: Place, event: string, name: string): void {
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
    close(top);
    top = newRoot();
    waiting.push({ place: top, isNews: false });
    onLooked ??= () => onName('');
  }

  /** Looks at what waits, for a while. */
  function goOn(): void {
    turn = null;
    closeLeft();
    if (notices >= most) beginAnew();
    if (over) return;
    notices = 0;
    const end = performance.now() + SLICE_MS;
    while (performance.now() <= end) {
      const next = waiting.pop();
      if (next) {
        if (!next.place.left) look(next.place, next.isNews);
      } else if (onLooked) {
        const looked = onLooked;
        onLooked = null;
        looked();
      } else {
        const link = brokenAgain.pop();
        if (!link) return;
        if (link.left) broken.delete(link);
        else lookAtLink(link, false);
      }
      if (over) return;
    }
    turn ??= setImmediate(goOn);
  }

  goOn();
  return stop;
}
