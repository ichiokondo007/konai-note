import path from 'node:path';

/**
 * abs with each name as it is on the disk. Windows opens README.md also as readme.md; the list and the notices of changes
 * have only the one name. names gives those in a folder, and throws when it cannot be read: what cannot be found stays as
 * it was typed. Elsewhere both can be there, and abs is what was meant.
 */
export function onDisk(abs: string, names: (dir: string) => string[], platform: NodeJS.Platform): string {
  if (platform !== 'win32') return abs;
  const { root } = path.win32.parse(abs);
  let found = root;
  for (const part of abs.slice(root.length).split('\\').filter(Boolean)) {
    let there: string[] = [];
    try {
      there = names(found);
    } catch {
      // No right to look into this one; what is in it may be known again.
    }
    // A folder of Windows may be told to keep upper and lower case apart.
    const name = there.includes(part) ? part : there.find((one) => one.toLowerCase() === part.toLowerCase());
    found = path.win32.join(found, name ?? part);
  }
  return found;
}
