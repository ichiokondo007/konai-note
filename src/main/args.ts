// What to open from the command line.
import path from 'node:path';

/** root is an absolute path; file is relative to it, separated by `/`. */
export interface Target { root: string; file: string | null }

/**
 * The folder the command was typed in: the current one, also in an AppImage. (Its OWD is not looked at: every program
 * started from an AppImage inherits that.) null in the portable Windows app, which is started in the folder it has
 * unpacked itself to, deleted when the app ends. PORTABLE_EXECUTABLE_FILE alone does not say so, as it is inherited
 * too; that the app stands in its own folder does. exe and cwd are absolute; real gives one form for the same folder.
 */
export function typedIn(env: NodeJS.ProcessEnv, exe: string, cwd: string, real: (p: string) => string): string | null {
  return env.PORTABLE_EXECUTABLE_FILE && path.relative(real(path.dirname(exe)), real(cwd)) === '' ? null : cwd;
}

/** The first of args says a place seen from the current folder, and that is not known (typedIn). */
export function needsFullPath(args: string[], cwd: string | null): boolean {
  return cwd === null && args[0] !== undefined && !path.isAbsolute(args[0]);
}

/**
 * args are what is left after the program and its flags; only the first one counts. A folder is the root itself.
 * For a file, the root is the nearest folder above it that has a `.git` (in a Git worktree that is a file), or
 * else the file's own folder. null when there is no argument or nothing is there. cwd is where the command was typed;
 * null when that is not known: then only an absolute path is taken.
 */
export function target(args: string[], cwd: string | null, stat: (p: string) => 'dir' | 'file' | null): Target | null {
  if (args[0] === undefined) return null;
  if (needsFullPath(args, cwd)) return null;
  const abs = path.resolve(cwd ?? '', args[0]);
  const kind = stat(abs);
  if (kind === null) return null;
  if (kind === 'dir') return { root: abs, file: null };
  let root = path.dirname(abs);
  for (let dir = root; ; dir = path.dirname(dir)) {
    if (stat(path.join(dir, '.git')) !== null) {
      root = dir;
      break;
    }
    if (dir === path.dirname(dir)) break;
  }
  return { root, file: path.relative(root, abs).split(path.sep).join('/') };
}
