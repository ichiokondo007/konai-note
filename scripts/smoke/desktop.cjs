// What of the person's desktop a check may touch: the clipboard, and the recycle bin of Windows. See main.cjs.
const fs = require('node:fs');
const path = require('node:path');

/** CI's Windows is no person's: nothing on it is spoiled. */
const noPerson = process.platform === 'win32' && !!process.env.CI;

/** Whether the clipboard is not that of a person. The headless app on Linux has one of its own. */
exports.ownClipboard = process.platform === 'linux' || noPerson;

/** Whether what is deleted goes to the real recycle bin: see run-smoke.mjs. */
exports.realBin = noPerson;

/** Those of other persons may not be read. */
const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
const read = (file) => { try { return fs.readFileSync(file); } catch { return null; } };

/**
 * The text of the file in the recycle bin that was at abs; null when there is none. In a folder for each person, on the
 * drive of the file, a deleted file is two: $I… holds the path it had, and $R… its bytes.
 */
exports.inTheBin = (abs) => {
  const bin = path.join(path.parse(abs).root, '$Recycle.Bin');
  const about = list(bin).flatMap((person) => list(path.join(bin, person)).filter((name) => name.startsWith('$I')).map((name) => path.join(bin, person, name)));
  const its = about.find((file) => read(file)?.toString('utf16le').includes(`${abs}\0`));
  return its === undefined ? null : fs.readFileSync(path.join(path.dirname(its), path.basename(its).replace('$I', '$R')), 'utf8');
};
