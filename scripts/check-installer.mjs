// Checks on Windows what the installer in dist/ does to the person's PATH (build/installer.nsh): it really installs,
// updates and uninstalls, silently, with many kinds of PATH, and compares the value in the registry byte for byte.
// It also types `konai-note .` in cmd and PowerShell, and writes in a note with the installed app (writing.mjs). It
// changes the registry of whoever runs it, and puts it back at the end, but not when it is interrupted: so it runs in
// GitHub Actions only. The installer's page is not seen here: docs/e2e.md.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { connect, startOutside } from './outside.mjs';
import { noPerson } from './smoke/desktop.cjs';
import { checkWriting } from './writing.mjs';

if (process.platform !== 'win32') {
  console.error('check-installer: only on Windows');
  process.exit(1);
}
if (!noPerson) {
  console.error('check-installer: only in GitHub Actions: it changes the PATH of whoever runs it, and interrupted, it would not put it back');
  process.exit(1);
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const SETUP = fileURLToPath(new URL(`../dist/konai-note Setup ${version}.exe`, import.meta.url));
const HELPER = fileURLToPath(new URL('check-installer.ps1', import.meta.url));
const OWN_KEY = 'Software\\konai-note';
const MACHINE_KEY = 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment';
const TIMEOUT_MS = 60000;
const INSTALL_MS = 240000;
const [REG_SZ, REG_EXPAND_SZ, REG_BINARY] = [1, 2, 3];

let failed = false;
let done = 0;
const check = (name, ok, reason) => {
  console.log(ok ? `ok ${name}` : `FAIL ${name} — ${reason}`);
  failed ||= !ok;
  done++;
};

const POWERSHELL = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER, '-Do'];
function windows(what, args = [], input = '') {
  const { status, stdout, stderr, error } = spawnSync('powershell.exe', [...POWERSHELL, what, ...args], { input, encoding: 'utf8', timeout: INSTALL_MS, maxBuffer: 1 << 26 });
  if (status !== 0) throw new Error(`${what} ${args.join(' ')}: ${error?.message ?? `exit ${status}`} ${stderr}`);
  return stdout;
}

/** A value of the registry: its type and its bytes as they are, or null. */
const read = (...args) => JSON.parse(windows('get', args));
const userPath = () => read();
const machinePath = () => read('-Machine', '-Key', MACHINE_KEY);
const own = (name) => read('-Key', OWN_KEY, '-Name', name);
const setPath = (value) => windows('set', [], JSON.stringify(value));
const value = (text, type = REG_EXPAND_SZ) => ({ type, data: Buffer.from(`${text}\0`, 'utf16le').toString('base64') });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (it) => {
  if (it === null) return 'no value';
  const text = Buffer.from(it.data, 'base64').toString('utf16le').replaceAll('\0', '<0>');
  return `type ${it.type}, ${text.length} characters, ${text.length > 700 ? `${text.slice(0, 200)}…${text.slice(-400)}` : text}`;
};
const checkPath = (name, wanted) => {
  const now = userPath();
  check(`${name}: ${wanted === null ? 'no value' : `type ${wanted.type}, ${Buffer.from(wanted.data, 'base64').length} bytes`}`, same(now, wanted), `${show(now)}; expected ${show(wanted)}`);
};

/** /D= takes the rest of the line as it is, without quotes. Gives the exit status. */
const install = (folder, options = '') => Number(windows('run', ['-File', SETUP, '-Arguments', `/S ${options} /D=${folder}`]));
function uninstall(folder, options = '/currentuser') {
  const status = Number(windows('run', ['-File', join(folder, 'Uninstall konai-note.exe'), '-Arguments', `/S ${options}`]));
  check(`uninstalled: ${folder}`, status === 0 && !existsSync(join(folder, 'konai-note.exe')), `exit ${status}`);
}
const checkInstalled = (folder, status, wanted = 0) => check(`installed: ${folder}, exit ${wanted}`, status === wanted && existsSync(join(folder, 'konai-note.exe')), `exit ${status}`);

/** The environment of a new process, with the PATH as the registry has it now. */
function freshEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'path'));
  return { ...env, Path: JSON.parse(windows('path')).join(';') };
}

async function until(what, get) {
  const deadline = performance.now() + TIMEOUT_MS;
  for (;;) {
    const result = await get();
    if (result) return result;
    if (performance.now() > deadline) throw new Error(`${what}: not within ${TIMEOUT_MS} ms`);
    await sleep(50);
  }
}

/** Types `konai-note .` in a shell. It has returned at once when the shell goes on, and ends, while the app runs. */
async function typeIn(shell, program, args, input, project, env) {
  const profile = join(temp, `profile-${shell}`);
  const returned = join(temp, `${shell}.txt`);
  const line = `konai-note --ozone-platform=headless "--user-data-dir=${profile}" --remote-debugging-port=0 .`;
  const child = spawn(program, args(line, returned), { cwd: project, env, stdio: ['pipe', 'ignore', 'ignore'], windowsVerbatimArguments: true });
  const end = new Promise((resolve, reject) => child.on('error', reject).on('exit', resolve));
  child.stdin.end(input(line, returned));
  let send = null;
  let pid = 0;
  try {
    const [port, path] = await until(`${shell}: the app`, () => {
      try {
        const lines = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
        return lines[1] && lines;
      } catch {
        return null;
      }
    });
    send = await connect(`ws://127.0.0.1:${port}${path}`);
    pid = (await send('SystemInfo.getProcessInfo')).processInfo.find(({ type }) => type === 'browser').id;
    const status = await Promise.race([end, sleep(TIMEOUT_MS, 'the shell still waits', { ref: false })]);
    check(`${shell}: konai-note . returns at once`, status === 0 && existsSync(returned), `${status}`);
    const root = await until(`${shell}: the folder`, async () => {
      const { targetInfos } = await send('Target.getTargets');
      const page = targetInfos.find(({ type, url }) => type === 'page' && url.endsWith('/src/index.html'));
      if (!page) return null;
      const { sessionId } = await send('Target.attachToTarget', { targetId: page.targetId, flatten: true });
      const { result } = await send('Runtime.evaluate', { expression: 'window.konaiNote?.opened().then(({ root }) => root)', awaitPromise: true, returnByValue: true }, sessionId);
      return result?.value;
    });
    check(`${shell}: konai-note . opens the folder it was typed in`, realpathSync.native(root) === realpathSync.native(project), root);
  } catch (error) {
    check(`${shell}: konai-note .`, false, error.message);
  } finally {
    send?.('Browser.close').catch(() => {});
    if (pid) {
      await until(`${shell}: the end of the app`, () => {
        try {
          return !process.kill(pid, 0);
        } catch {
          return true;
        }
      });
    }
    child.kill();
  }
}

/** What is in the project that was written in, with every byte. */
const projectFiles = () => readdirSync(WRITING, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map(({ parentPath, name }) => `${join(parentPath, name)}: ${readFileSync(join(parentPath, name), 'base64')}`).sort().join('\n');

const BEFORE = '%USERPROFILE%\\bin;"C:\\Program Files\\a b";;C:\\日本語 é;%NO_SUCH_THING%\\z;c:\\X\\;;';

/** Everything that happens to one installation, over a PATH with all that may be in one. */
async function life() {
  const before = value(BEFORE);
  const one = join(temp, 'one 1', 'konai-note');
  const two = join(temp, 'ノート', 'konai-note');
  setPath(before);
  checkInstalled(one, install(one));
  checkPath('a silent install that says nothing leaves the PATH', before);
  check('an installation is seen by what refuses to run over one', windows('installed') !== '', 'nothing found');
  copyFileSync(join(one, 'Uninstall konai-note.exe'), UNINSTALLER);

  const listener = spawn('powershell.exe', [...POWERSHELL, 'listen'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let heard = '';
  listener.stdout.setEncoding('utf8').on('data', (text) => { heard += text; });
  try {
    await until('the listener', () => heard.includes('ready'));
    checkInstalled(one, install(one, '/ADDTOPATH=1'));
    await until('WM_SETTINGCHANGE', () => heard.includes('changed Environment')).then(() => check('the change is told to all windows', true), ({ message }) => check('the change is told to all windows', false, message));
  } finally {
    listener.kill();
  }
  const added = value(`${BEFORE};${one}`);
  checkPath('/ADDTOPATH=1 adds the folder at the end', added);

  const project = join(temp, 'project');
  mkdirSync(join(project, '.git'), { recursive: true });
  writeFileSync(join(project, 'a.md'), '# A\n');
  writeFileSync(join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const env = freshEnv();
  const app = startOutside('konai-note', ['.'], { cwd: project, env, profile: join(temp, 'profile'), ms: TIMEOUT_MS });
  let shown = null;
  let failure = '';
  try {
    shown = await app.until(({ tree }) => tree.includes('a.md'));
  } catch (error) {
    failure = error.message;
  }
  const { status, why } = await app.end();
  check('a new process finds konai-note by its name, and it opens the folder', shown !== null && status === 0, `${failure} ${why}`);
  await checkWriting({ check, dir: WRITING, start: (file) => startOutside('konai-note', [file], { cwd: WRITING, env, profile: join(temp, 'profile-writing'), ms: TIMEOUT_MS }) });
  await typeIn('cmd', 'cmd.exe', () => ['/d', '/q'], (line, returned) => `${line}\r\necho returned>"${returned}"\r\nexit 0\r\n`, project, env);
  await typeIn('PowerShell', 'powershell.exe', (line, returned) => {
    const script = `${line}; Set-Content -LiteralPath '${returned}' returned; exit 0`;
    return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }, () => '', project, env);

  const LATER = `${BEFORE};${one};C:\\later`;
  setPath(value(LATER));
  checkInstalled(one, install(one));
  checkPath('an update keeps the choice, with one entry, where it was', value(LATER));
  checkInstalled(two, install(two, '--updated'));
  checkPath('another folder takes the place of the old one', value(`${BEFORE};C:\\later;${two}`));
  checkInstalled(two, install(two, '/ADDTOPATH=0'));
  checkPath('/ADDTOPATH=0 takes it out', value(`${BEFORE};C:\\later`));
  checkInstalled(two, install(two, '/ADDTOPATH=yes'));
  checkPath('/ADDTOPATH=yes counts for nothing, and an update keeps the choice not to add', value(`${BEFORE};C:\\later`));
}

/** Installs over `before`, looks at the PATH, uninstalls, and looks again: it is to be `before`. */
function over(name, folder, before, wanted, options = '') {
  setPath(before);
  checkInstalled(folder, install(folder, `/ADDTOPATH=1 ${options}`));
  checkPath(`${name}: installed`, wanted);
  uninstall(folder, options || undefined);
  checkPath(`${name}: uninstalled`, before);
  check(`${name}: nothing of ours is left in the registry`, own('AddToPath') === null && own('PathEntry') === null, 'the key is still there');
}

/** The installer puts the app there, leaves the PATH, and says why. */
function refused(name, folder, before, exit) {
  setPath(before);
  checkInstalled(folder, install(folder, '/ADDTOPATH=1'), exit);
  checkPath(`${name}: refused`, before);
  check(`${name}: no entry is remembered`, own('PathEntry') === null, show(own('PathEntry')));
}

/** The uninstaller alone, when nothing is installed: over a PATH in which something has happened to our entry, folder. */
function uninstallOver(name, folder, before, wanted, exit = 0) {
  setPath(before);
  windows('remember', ['-File', folder, '-Key', OWN_KEY]);
  // With _?= it does not go on in a copy, and its exit status is seen.
  const status = Number(windows('run', ['-File', UNINSTALLER, '-Arguments', `/S /currentuser _?=${folder}`]));
  check(`${name}: exit ${exit}`, status === exit, `exit ${status}`);
  checkPath(name, wanted);
}

const there = windows('installed');
if (there !== '' || own('AddToPath') !== null) {
  console.error(`check-installer: konai-note is installed here already. ${there}`);
  process.exit(1);
}
const temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'konai-note-installer-'));
/** The uninstaller, kept for uninstallOver. */
const UNINSTALLER = join(temp, 'uninstaller.exe');
/** The project that is written in. */
const WRITING = join(temp, 'writing');
const original = userPath();
const machine = machinePath();
console.log(`the PATH before: ${show(original)}`);
try {
  await life();

  const folder = join(temp, 'x', 'konai-note');
  const after = (text, type) => value(`${text};${folder}`, type);
  const long = [BEFORE, ...Array.from({ length: 400 }, (_, i) => `C:\\a long PATH\\folder ${i}`), ';'].join(';');
  const written = projectFiles();
  over(`all that may be in a PATH, ${long.length} characters`, folder, value(long), after(long));
  check('an update and an uninstall leave the project as it is', written.length > 0 && projectFiles() === written, projectFiles());
  over('no PATH at all', folder, null, value(folder));
  // The very same text: the one case in which it could be taken for ours, and be taken out.
  const theirs = value(`C:\\a;${folder};C:\\b`);
  over('there before, the same', folder, theirs, theirs);
  // All in one: each of them alone would do for a second entry.
  const inCapitals = `"%USERPROFILE%\\${relative(realpathSync.native(homedir()), folder).toUpperCase()}\\"`;
  const before = value(`C:\\a;${inCapitals};C:\\b`);
  over('there before, with a %VARIABLE%, in capitals, in quotes, with a \\', folder, before, before);

  uninstallOver('our entry, moved to the front, is taken out', folder, value(`${folder};C:\\a;;C:\\b`), value('C:\\a;;C:\\b'));
  uninstallOver('our entry, edited by the person, stays', folder, value(`C:\\a;${folder}\\;C:\\b`), value(`C:\\a;${folder}\\;C:\\b`));
  uninstallOver('an empty PATH that was there is empty again', folder, value(folder), value(''));
  const binary = { type: REG_BINARY, data: Buffer.from('C:\\a\0', 'utf16le').toString('base64') };
  uninstallOver('a PATH of another type stays', folder, binary, binary, 3);
  windows('set', ['-Key', OWN_KEY, '-Name', 'PathEntry'], 'null');

  const full = 'C:\\0123456789;'.repeat(2500).slice(0, 32700);
  refused('too long for one more', folder, value(full), 4);
  refused('a NUL inside', folder, value('C:\\a\0C:\\b'), 3);
  refused('a folder with a ;', join(temp, 'a;b', 'konai-note'), value('C:\\a'), 5);

  // Over the one that is there for this person only.
  over('for all users, and REG_SZ stays REG_SZ', folder, value('C:\\a;C:\\%b', REG_SZ), after('C:\\a;C:\\%b', REG_SZ), '/allusers');
  check('the PATH of the machine is what it was', same(machinePath(), machine), show(machinePath()));
} catch (error) {
  check('all checks have run', false, error.stack);
} finally {
  windows('set', ['-Tell'], JSON.stringify(original));
  checkPath('the PATH is put back', original);
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(`${done} checks, ${failed ? 'some failed' : 'all ok'}`);
process.exit(failed ? 1 : 0);
