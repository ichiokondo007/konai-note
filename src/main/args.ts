// What to open from the command line.
import path from 'node:path';

/** root is an absolute path; file is relative to it, separated by `/`. */
export interface Target { root: string; file: string | null }

/**
 * args are what is left after the program and its flags; only the first one counts. A folder is the root itself.
 * For a file, the root is the nearest folder above it that has a `.git` (in a Git worktree that is a file), or
 * else the file's own folder. null when there is no argument or nothing is there. cwd is where the command was typed;
 * null when that is not known: then only an absolute path is taken.
 */
export function target(args: string[], cwd: string | null, stat: (p: string) => 'dir' | 'file' | null): Target | null {
  if (args[0] === undefined) return null;
  if (cwd === null && !path.isAbsolute(args[0])) return null;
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
