// The opened folder: which one it is, from the command line on, and the following of what is changed in it.
import { app } from 'electron';
import { readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Opened } from '../core/api.ts';
import { needsFullPath, target, typedIn, type Target } from './args.ts';
import { onDisk } from './onDisk.ts';
import { isSandboxed } from './protection.ts';
import { watch } from './watch.ts';

export interface OpenedFolder {
  /** Its path; fails when none is open. */
  root(): string;
  /** As it is shown; null when none is open. */
  name(): string | null;
  /** What the page is told of it. */
  now(): Opened;
  /** To be called when the app is ready: opens the folder of the last time when the command line names nothing. */
  start(lastRoot: string | null): void;
  /** Opens another one. */
  open(root: string): void;
  /**
   * Tells the changes in it. Resolves when all of it is followed, or when that is not wanted any more; with false when it
   * does not work. Only when the page asks for it, which it does when all is shown: on Linux it goes through all the folders.
   */
  follow(): Promise<boolean>;
}

export interface OpenedFolderHost {
  /** Another one is open, or the first; null: none was to be opened at the start. */
  onOpened(root: string | null): void;
  onChanged(paths: string[]): void;
  /** The changes in it cannot be told any more. */
  onFollowLost(): void;
}

/** The command line without the program, its flags and (when started as `electron <app>`) the app. */
function launchArgs(): string[] {
  return process.argv.slice(1).filter((arg) => !arg.startsWith('-')).slice(process.defaultApp ? 1 : 0);
}

/** Windows has short names (`RUNNER~1`) for the same folder as well. */
function realPath(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
}

function statKind(p: string): 'dir' | 'file' | null {
  try {
    const stat = statSync(p);
    return stat.isDirectory() ? 'dir' : stat.isFile() ? 'file' : null;
  } catch {
    return null;
  }
}

/** The root of a drive has no name of its own. */
const nameOf = (root: string): string => path.basename(root) || root;

export function createOpenedFolder(on: OpenedFolderHost): OpenedFolder {
  const typedAt = typedIn(process.env, process.execPath, process.cwd(), realPath);
  /**
   * The opened folder, and the file named on the command line. Only the command line, the folder dialog and what these
   * have opened the last time set it.
   */
  let current: Target | null = target(launchArgs(), typedAt, statKind, homedir(), realPath, (p) => onDisk(p, (dir) => readdirSync(dir), process.platform));

  function now(): Opened {
    const sandboxed = isSandboxed((name) => app.commandLine.hasSwitch(name));
    if (!current) {
      const fullPathNeeded = needsFullPath(launchArgs(), typedAt);
      return { root: null, rootName: '', file: null, fullPathNeeded, notFound: fullPathNeeded ? null : launchArgs()[0] ?? null, sandboxed };
    }
    return { root: current.root, rootName: nameOf(current.root), file: current.file, fullPathNeeded: false, notFound: null, sandboxed };
  }

  function root(): string {
    if (!current) throw new Error('no folder is open');
    return current.root;
  }

  let stopWatching = (): void => {};
  async function follow(): Promise<boolean> {
    stopWatching();
    const dir = root();
    return new Promise((resolve) => {
      const stop = watch(dir, {
        changed: (paths) => on.onChanged(paths),
        lost: () => {
          resolve(false);
          on.onFollowLost();
        },
        standing: () => resolve(true),
      });
      stopWatching = () => {
        stop();
        resolve(true);
      };
    });
  }

  /** No more is told of the folder before. */
  function opened(): void {
    stopWatching();
    stopWatching = () => {};
    on.onOpened(current && current.root);
  }

  return {
    root,
    name: () => current && nameOf(current.root),
    now,
    start: (lastRoot) => {
      if (launchArgs().length === 0 && lastRoot !== null && statKind(lastRoot) === 'dir') current = { root: lastRoot, file: null };
      opened();
    },
    open: (root) => {
      current = { root, file: null };
      opened();
    },
    follow,
  };
}
