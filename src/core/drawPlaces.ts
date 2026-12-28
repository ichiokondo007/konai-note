// Where konai-draw is looked for. These are paths of the computer, not of the project, written the way of the platform
// given, so node:path is of no use.

/** How paths are written on the platform. */
function writing(platform: string) {
  const windows = platform === 'win32';
  const sep = windows ? '\\' : '/';
  // `\\?\` and `\\.\` write any file another way, which would pass the comparison with root.
  const absolute = (path: string): boolean =>
    windows ? /^([a-z]:[\\/]|[\\/]{2})/i.test(path) && !/^[\\/]{2,}[?.]([\\/]|$)/.test(path) : path.startsWith('/');
  // One separator between names, no `.`, none at the end.
  const clean = (path: string): string => {
    const written = windows ? path.replaceAll('/', '\\') : path;
    const unc = windows && written.startsWith('\\\\') ? '\\' : '';
    return unc + written.split(sep).filter((part, i) => i === 0 || (part !== '' && part !== '.')).join(sep);
  };
  // Capitals do not count on Windows.
  const same = (path: string): string => (windows ? path.toLowerCase() : path);
  // Where a path leads, `..` taken as written. Windows drops the dots and spaces at the end of a name.
  const led = (path: string): string => {
    const parts: string[] = [];
    for (const part of same(clean(path)).split(sep)) {
      if (part !== '..') parts.push(windows ? part.replace(/[. ]+$/, '') : part);
      else if (parts.length > 1) parts.pop();
    }
    return parts.join(sep);
  };
  return { sep, absolute, clean, same, led };
}

/** Whether a program at this path is one of drawPlaces, when it is chosen while root is open. */
export function mayBeChosen(o: { platform: string; root: string | null }, path: string): boolean {
  const { sep, absolute, led } = writing(o.platform);
  return absolute(path) && (o.root === null || !`${led(path)}${sep}`.startsWith(`${led(o.root)}${sep}`));
}

/**
 * The files that may be konai-draw, the preferred first: the chosen one, then those on PATH, then where it is usually
 * put. Only absolute paths, and nothing in root, the folder that is open: a program that came with it must not be run.
 * This goes by how paths are written; where links lead is for the caller to check.
 */
export function drawPlaces(o: {
  platform: string;
  env: Readonly<Record<string, string | undefined>>;
  home: string;
  chosen: string | null;
  root: string | null;
}): string[] {
  const windows = o.platform === 'win32';
  const { sep, absolute, clean, same } = writing(o.platform);
  const name = windows ? 'konai-draw.exe' : 'konai-draw';
  // Windows does not tell Path from PATH; env may be a plain copy, which does.
  const variable = (key: string): string =>
    (windows ? Object.entries(o.env).find(([k]) => k.toUpperCase() === key.toUpperCase())?.[1] : o.env[key]) ?? '';
  const inFolder = (folder: string, ...names: string[]): string[] => (absolute(folder) ? [[folder, ...names].join(sep)] : []);

  // On Windows an entry may be in quotes, and then holds a `;` as part of its name.
  const path = windows
    ? (variable('PATH').match(/("[^"]*"?|[^;"])+/g) ?? []).map((entry) => entry.replaceAll('"', ''))
    : variable('PATH').split(':');
  const usual = windows
    ? [...inFolder(variable('LOCALAPPDATA'), 'Programs', 'konai-draw', name), ...inFolder(variable('ProgramFiles'), 'konai-draw', name)]
    : [...inFolder(o.home, '.local', 'bin', name), `/usr/local/bin/${name}`];
  // A .cmd or .bat would need a shell to run.
  const chosen = o.chosen !== null && absolute(o.chosen) && (!windows || /\.exe$/i.test(o.chosen)) ? [o.chosen] : [];

  const places = new Map<string, string>();
  for (const place of [...chosen, ...path.flatMap((folder) => inFolder(folder, name)), ...usual].map(clean)) {
    if (!mayBeChosen(o, place)) continue;
    if (!places.has(same(place))) places.set(same(place), place);
  }
  return [...places.values()];
}
