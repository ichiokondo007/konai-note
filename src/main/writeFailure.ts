// Why a file could not be written, where that is known: the page cannot see the error itself (core/api.ts).
import type { WriteFailure } from '../core/saving.ts';

/** null when there is nothing better to say than that it failed. */
export function writeFailure(err: unknown, platform: NodeJS.Platform): WriteFailure | null {
  if (!(err instanceof Error) || !('code' in err)) return null;
  const syscall = 'syscall' in err ? err.syscall : undefined;
  switch (err.code) {
    case 'ENOSPC':
    case 'EDQUOT': return 'diskFull';
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      // projectFs.ts asks this of the file itself before it writes.
      if (syscall === 'access') return 'readOnly';
      // The folder took the new file, but another program holds the old one.
      return platform === 'win32' && syscall === 'rename' ? null : 'noPermission';
    default: return null;
  }
}

/** What the work gives, or why it could not be written. Rejects as the work does when that is not known. */
export async function orWhyNot<T>(work: Promise<T>): Promise<T | WriteFailure> {
  try {
    return await work;
  } catch (cause) {
    const why = writeFailure(cause, process.platform);
    if (why === null) throw cause;
    console.error(cause);
    return why;
  }
}
