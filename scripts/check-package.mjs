// Checks the package that `npm run dist` made for this OS in dist/: what is in it, and that it opens what it is
// given on the command line, a folder and a file, from where the command was typed. The app runs headless, with a
// throwaway profile. `npm run check-package -- <program>` starts another build of it (the AppImage).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listPackage, statFile } from '@electron/asar';
import { hostsAsked } from './netLog.mjs';

const windows = process.platform === 'win32';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const unpacked = join(dist, windows ? 'win-unpacked' : 'linux-unpacked');
const program = process.argv[2] ? resolve(process.argv[2]) : join(unpacked, windows ? 'konai-note.exe' : 'konai-note');
/** What people get. */
const ARTIFACTS = windows ? [`konai-note Setup ${version}.exe`, `konai-note ${version}.exe`] : [`konai-note-${version}.AppImage`];
const TIMEOUT_MS = 60000;

let failed = false;
const check = (name, ok, reason) => {
  console.log(ok ? `ok ${name}` : `FAIL ${name} — ${reason}`);
  failed ||= !ok;
};

const megabytes = (file) => `${(statSync(file).size / 1024 / 1024).toFixed(1)} MB`;
for (const name of ARTIFACTS) {
  const there = existsSync(join(dist, name));
  check(`made: ${name}${there ? ` (${megabytes(join(dist, name))})` : ''}`, there, 'not in dist/: run npm run dist');
}

const asar = join(unpacked, 'resources', 'app.asar');
// Its paths have the OS's separators, one of them in front.
const files = listPackage(asar).map((entry) => entry.slice(1)).filter((entry) => !statFile(asar, entry).files).map((entry) => entry.replaceAll('\\', '/')).sort();
const WANTED = ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'out/app.css', 'out/app.js', 'out/main.cjs', 'out/preload.cjs', 'package.json', 'src/index.html'];
check(`in the package: ${files.join(', ')}`, files.join() === WANTED.join(), `expected ${WANTED.join(', ')}`);

const temp = mkdtempSync(join(tmpdir(), 'konai-note-package-'));

if (!windows) {
  // Neither what a desktop starts nor the launcher in the AppImage may leave the sandbox out for no reason.
  const appImage = join(dist, ARTIFACTS[0]);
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

/** Starts the app in cwd as `konai-note <arg>`, and gives the lines it says. */
function start(name, cwd, arg) {
  const report = join(temp, `${name}.txt`);
  const profile = join(temp, `profile-${name}`);
  const netLog = join(temp, `${name}.json`);
  return new Promise((done) => {
    const app = spawn(program, ['--ozone-platform=headless', `--user-data-dir=${profile}`, `--log-net-log=${netLog}`, arg], {
      cwd,
      // OWD: as in a terminal that was itself started from an AppImage.
      env: { ...process.env, OWD: temp, KONAI_NOTE_CHECK: '1', KONAI_NOTE_REPORT: report },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    app.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
    const timer = setTimeout(() => app.kill('SIGKILL'), TIMEOUT_MS);
    const ended = (why, status = null) => {
      clearTimeout(timer);
      const lines = existsSync(report) ? readFileSync(report, 'utf8').trimEnd().split('\n') : [];
      done({ lines, status, profiled: existsSync(join(profile, 'settings.json')), asked: whoWasAsked(profile, netLog), why: `${why} ${err.trim().slice(-500)}` });
    };
    app.on('error', (error) => ended(error.message));
    app.on('close', (status, signal) => ended(signal ?? `exit ${status}`, status));
  });
}

try {
  const project = join(temp, 'project');
  // With .git, the folder of a file that is opened is the whole project.
  for (const [file, text] of Object.entries({ 'a.md': '# A\n', 'docs/x.md': '# X\n\n[link](https://example.com/) ![picture](https://example.com/e.png)\n', '.git/HEAD': 'ref: refs/heads/main\n' })) {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  }
  const root = realpathSync.native(project);
  for (const [name, arg, wanted] of [
    ['folder', '.', { file: null, kind: 'none' }],
    ['file', 'docs/x.md', { file: 'docs/x.md', kind: 'markdown' }],
  ]) {
    const { lines, status, profiled, asked, why } = await start(name, project, arg);
    for (const line of lines) console.log(`  ${line}`);
    check(`konai-note ${arg}: starts`, lines.at(-1) === 'ok packaged' && status === 0, `${lines.at(-1) ?? 'it said nothing'} (${why})`);
    const opened = JSON.parse(lines.find((line) => line.startsWith('opened '))?.slice('opened '.length) ?? '{}');
    check(`konai-note ${arg}: opens it from where it was typed`, opened.root && realpathSync.native(opened.root) === root && opened.file === wanted.file && opened.kind === wanted.kind, JSON.stringify(opened));
    check(`konai-note ${arg}: runs in the sandbox`, opened.sandboxed === true, 'it was started with --no-sandbox');
    check(`konai-note ${arg}: keeps to its own profile`, profiled, 'no settings in the profile it was given');
    // With the real network, and pictures and links to the web in the note: nothing is asked for by itself.
    check(`konai-note ${arg}: asks no one on the network for anything`, asked.length === 0, asked.join(', '));
  }
} finally {
  // The app may still be letting go of its files.
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(failed ? 1 : 0);
