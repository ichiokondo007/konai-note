// Checks the package that `npm run dist` made for this OS in dist/: what is in it, and that it opens what it is
// given on the command line, a folder and a file, from where the command was typed. The app runs headless, with a
// throwaway profile; what it shows is looked at from outside (outside.mjs). Then it writes in a note there (writing.mjs).
// `npm run check-package -- <program>` starts the file that people download instead: the AppImage, or the portable app.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFile, listPackage, statFile } from '@electron/asar';
import { FuseV1Options, getCurrentFuseWire } from '@electron/fuses';
import { hostsAsked } from './netLog.mjs';
import { startOutside } from './outside.mjs';
import { checkWriting } from './writing.mjs';

const windows = process.platform === 'win32';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const unpacked = join(dist, windows ? 'win-unpacked' : 'linux-unpacked');
const given = process.argv[2] && resolve(process.argv[2]);
/** What people get. On Windows the two are made and checked one by one. */
const ARTIFACT = !windows ? `konai-note-${version}.AppImage` : given ? `konai-note ${version}.exe` : `konai-note Setup ${version}.exe`;
const TIMEOUT_MS = 60000;
/** It unpacks itself first. */
const PORTABLE_MS = 180000;

let failed = false;
const check = (name, ok, reason) => {
  console.log(ok ? `ok ${name}` : `FAIL ${name} — ${reason}`);
  failed ||= !ok;
};

const megabytes = (file) => `${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`;
const made = existsSync(join(dist, ARTIFACT));
check(`made: ${ARTIFACT}${made ? ` (${megabytes(join(dist, ARTIFACT))})` : ''}`, made, 'not in dist/: run npm run dist');
if (given) check(`given: ${given}`, given === join(dist, ARTIFACT), `expected ${join(dist, ARTIFACT)}`);

const asar = join(unpacked, 'resources', 'app.asar');
// Its paths have the OS's separators, one of them in front.
const files = listPackage(asar).map((entry) => entry.slice(1)).filter((entry) => !statFile(asar, entry).files).map((entry) => entry.replaceAll('\\', '/')).sort();
const WANTED = ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'out/app.css', 'out/app.js', 'out/main.cjs', 'out/preload.cjs', 'package.json', 'src/index.html'];
check(`in the package: ${files.join(', ')}`, files.join() === WANTED.join(), `expected ${WANTED.join(', ')}`);

// What only the smoke test may have (bundles.mjs), and what earlier versions listened to.
const hooks = files.filter((file) => file.startsWith('out/')).filter((file) => /__konaiNoteDebug|KONAI_NOTE_/.test(extractFile(asar, file.replaceAll('/', sep)).toString('utf8')));
check('nothing for tests in it', hooks.length === 0, `in ${hooks.join(', ')}: made with build.mjs --debug?`);

/**
 * What is switched on and off in the program itself (`electronFuses` in package.json), by its place in the row. All are
 * named: a new Electron with one more fails here, and someone decides about it.
 */
const FUSES = {
  RunAsNode: false, EnableCookieEncryption: false, EnableNodeOptionsEnvironmentVariable: false, EnableNodeCliInspectArguments: false,
  // On Linux, Electron does not look at it.
  EnableEmbeddedAsarIntegrityValidation: true, OnlyLoadAppFromAsar: true,
  // Off, the page is not found: it is a file in app.asar.
  LoadBrowserProcessSpecificV8Snapshot: false, GrantFileProtocolExtraPrivileges: true,
  // Its default. Neither @electron/fuses 1 nor electron-builder 26 knows this one yet.
  WasmTrapHandlers: true,
};
const { version: _wire, ...states } = await getCurrentFuseWire(join(unpacked, windows ? 'konai-note.exe' : 'konai-note'));
const STATES = { 0x30: false, 0x31: true };
const fuses = Object.fromEntries(Object.entries(states).map(([at, state]) => [FuseV1Options[at] ?? Object.keys(FUSES)[at] ?? `the new one at ${at}`, STATES[state] ?? `state ${state}`]));
check('the fuses', JSON.stringify(fuses) === JSON.stringify(FUSES), `${JSON.stringify(fuses)}, expected ${JSON.stringify(FUSES)}`);

const temp = mkdtempSync(join(tmpdir(), 'konai-note-package-'));
const program = given && !windows ? join(temp, 'bin', 'konai-note') : join(unpacked, windows ? 'konai-note.exe' : 'konai-note');
if (given && !windows) {
  // As the README says to install the AppImage.
  mkdirSync(dirname(program));
  symlinkSync(given, program);
}

if (!windows) {
  // Neither what a desktop starts nor the launcher in the AppImage may leave the sandbox out for no reason.
  const appImage = join(dist, ARTIFACT);
  const extracted = (name) => {
    spawnSync(appImage, ['--appimage-extract', name], { cwd: temp });
    const file = join(temp, 'squashfs-root', name);
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
  };
  const exec = extracted('konai-note.desktop').split('\n').filter((line) => line.startsWith('Exec='));
  check(`the desktop entry: ${exec}`, exec.length > 0 && !exec.some((line) => line.includes('--no-sandbox')), 'it must start the app in the sandbox');
  // The one case left is that of a PC where a program may not make a user namespace. The app then says so (main/protection.ts).
  const adds = extracted('AppRun').split('\n').map((line, i, all) => (/^\s*[^#\s].*\(--no-sandbox\)/.test(line) ? all[i - 1] : null)).filter((line) => line !== null);
  check('the launcher leaves the sandbox out only without user namespaces', adds.length === 1 && adds[0].includes('! unshare -Ur true'), JSON.stringify(adds));
}

/** The hosts the app has asked for something, and the dictionaries it got from them. */
function whoWasAsked(profile, netLog) {
  const dictionaries = join(profile, 'Dictionaries');
  return existsSync(netLog) ? [...hostsAsked(netLog), ...(existsSync(dictionaries) ? readdirSync(dictionaries) : [])] : ['there is no log of the network'];
}

/** Starts exe in cwd as `konai-note <arg>`, and gives what it opened and showed, once `wanted` takes that. */
async function start(name, cwd, arg, wanted, { exe = program, ms = TIMEOUT_MS, env = {} } = {}) {
  const report = join(temp, `${name}.txt`);
  const profile = join(temp, `profile-${name}`);
  const netLog = join(temp, `${name}.json`);
  const app = startOutside(exe, [`--log-net-log=${netLog}`, arg], {
    cwd, profile, ms,
    // OWD: as in a terminal that was itself started from an AppImage. The others did something in earlier versions.
    env: { ...process.env, OWD: temp, KONAI_NOTE_CHECK: '1', KONAI_NOTE_TIMING: '1', KONAI_NOTE_REPORT: report, KONAI_NOTE_CONFIRM: 'yes', ...env },
  });
  let shown = null;
  let opened = {};
  let failure = '';
  try {
    shown = await app.until(wanted);
    // Asked as the page itself asks it.
    opened = await app.evaluate('window.konaiNote.opened()');
  } catch (error) {
    failure = error.message;
  }
  const { status, why } = await app.end();
  return { shown, opened, status, why: `${failure} ${why}`, reported: existsSync(report), profiled: existsSync(join(profile, 'settings.json')), asked: whoWasAsked(profile, netLog) };
}

try {
  const project = join(temp, 'project');
  // With .git, the folder of a file that is opened is the whole project.
  for (const [file, text] of Object.entries({ 'a.md': '# A\n', 'docs/x.md': '# X\n\n[link](https://example.com/) ![picture](https://example.com/e.png)\n', '.git/HEAD': 'ref: refs/heads/main\n' })) {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  }
  if (windows && given) {
    // It unpacks itself at each start, and does not know where the command was typed.
    const { shown, opened, status, why } = await start('portable', project, '.', ({ tree, content }) => tree.length === 0 && content === null, { exe: given, ms: PORTABLE_MS });
    check('the portable app . : opens no folder, and says that it needs the whole path', shown !== null && status === 0 && opened.root === null && opened.fullPathNeeded === true, `${JSON.stringify(opened)} ${why}`);
    const own = join(temp, 'writing-portable');
    await checkWriting({ check: (name, ...rest) => check(`the portable app, ${name}`, ...rest), dir: own, start: (file) => startOutside(given, [join(own, file)], { cwd: temp, profile: join(temp, 'profile-portable'), ms: PORTABLE_MS }) });
  } else {
    const root = realpathSync.native(project);
    const typed = [['folder', '.', null, null], ['file', 'docs/x.md', 'docs/x.md', 'note']];
    // Windows takes any case. The names are those on the disk all the same.
    if (windows) typed.push(['capitals', 'DOCS\\X.MD', 'docs/x.md', 'note']);
    for (const [name, arg, file, content] of typed) {
      const { shown, opened, status, why, reported, profiled, asked } = await start(name, project, arg, ({ tree, ...now }) => tree.includes('a.md') && now.content === content);
      console.log(`  ${JSON.stringify({ ...shown, opened })}`);
      check(`konai-note ${arg}: starts, shows the list, and ends`, shown !== null && status === 0, why);
      check(`konai-note ${arg}: opens it from where it was typed`, opened.root && realpathSync.native(opened.root) === root && opened.file === file && shown?.file === file, JSON.stringify({ opened, shown }));
      check(`konai-note ${arg}: takes no word from a test`, !reported, 'KONAI_NOTE_REPORT was written');
      check(`konai-note ${arg}: runs in the sandbox`, opened.sandboxed === true, 'it was started with --no-sandbox');
      check(`konai-note ${arg}: keeps to its own profile`, profiled, 'no settings in the profile it was given');
      // With the real network, and pictures and links to the web in the note: nothing is asked for by itself.
      check(`konai-note ${arg}: asks no one on the network for anything`, asked.length === 0, asked.join(', '));
    }
    if (given) {
      // A PC where a program may not make a user namespace, as Ubuntu 24.04 is at first: the launcher asks this command.
      const none = join(temp, 'no-namespace');
      mkdirSync(none);
      writeFileSync(join(none, 'unshare'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      const { shown, opened, status, why } = await start('unprotected', project, 'docs/x.md', ({ content, unprotected }) => content === 'note' && unprotected, { env: { PATH: `${none}:${process.env.PATH}` } });
      check('without user namespaces it opens all the same, and says that it runs without the sandbox', shown !== null && status === 0 && opened.sandboxed === false, `${JSON.stringify({ shown, opened })} ${why}`);
    }
    const dir = join(temp, 'writing');
    await checkWriting({ check, dir, start: (file) => startOutside(program, [file], { cwd: dir, profile: join(temp, 'profile-writing'), ms: TIMEOUT_MS }) });
  }
} finally {
  // The app may still be letting go of its files.
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
