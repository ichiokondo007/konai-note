// Where a note can be saved when its own folder takes no files.
import fs from 'node:fs/promises';
import path from 'node:path';
import { changeablePath, tmpBeside } from './projectFs.ts';

/** Whether a file can be made in abs, or in abs once it is made. Tried: on Windows the permissions do not tell. */
async function takesFiles(root: string, abs: string): Promise<boolean> {
  const tmp = tmpBeside(path.join(abs, 'x'));
  try {
    await fs.writeFile(tmp, '', { flag: 'wx' });
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? err.code : undefined;
    if (code === 'ENOENT' && path.relative(root, abs) !== '') return takesFiles(root, path.dirname(abs));
    // Any other failure (the disk is full) would be the same elsewhere, and is said when the note is saved.
    return !['EACCES', 'EPERM', 'EROFS', 'ENOTDIR'].includes(String(code));
  }
  await fs.rm(tmp, { force: true });
  return true;
}

/** The nearest folder that takes files: dir, or one that it is in, up to the project's; dir when none does. */
export async function writableDir(root: string, dir: string): Promise<string> {
  for (let at = dir; at !== ''; at = at.slice(0, Math.max(at.lastIndexOf('/'), 0))) {
    if (await takesFiles(root, await changeablePath(root, at))) return at;
  }
  return await takesFiles(root, path.resolve(root)) ? '' : dir;
}
