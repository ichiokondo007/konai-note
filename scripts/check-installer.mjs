// Checks on Windows what the installer in dist/ does to the person's PATH (build/installer.nsh): it really installs,
// updates and uninstalls, silently, with many kinds of PATH, and compares the value in the registry byte for byte.
// It also types `konai-note .` in cmd and PowerShell. It changes the registry of whoever runs it, and puts it back at
// the end: only for CI, or with --change-my-path. A page of the installer is not seen here: docs/e2e.md.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { connect, startOutside } from './outside.mjs';

if (process.platform !== 'win32') {
  console.error('check-installer: only on Windows');
  process.exit(1);
}
if (process.env.CI !== 'true' && !process.argv.includes('--change-my-path')) {
  console.error('check-installer: this installs and uninstalls konai-note and changes your PATH on the way. If you want that: --change-my-path');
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

/** Everything that happens to one installation, over a PATH with all that may be in one. */
async function life() {
  const BEFORE = '%USERPROFILE%\\bin;"C:\\Program Files\\a b";;C:\\日本語 é;%NO_SUCH_THING%\\z;c:\\X\\;;';
  const before = value(BEFORE);
  const one = join(temp, 'one 1', 'konai-note');
  const two = join(temp, 'ノート', 'konai-note');
  setPath(before);
  checkInstalled(one, install(one));
  checkPath('a silent install that says nothing leaves the PATH', before);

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
  await typeIn('cmd', 'cmd.exe', () => ['/d', '/q'], (line, returned) => `${line}\r\necho returned>"${returned}"\r\nexit 0\r\n`, project, env);
  await typeIn('PowerShell', 'powershell.exe', (line, returned) => {
    const script = `${line}; Set-Content -LiteralPath '${returned}' returned; exit 0`;
    return ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  }, () => '', project, env);

  checkInstalled(one, install(one));
  checkPath('an update keeps the choice, with one entry', added);
  const LATER = `${BEFORE};${one};C:\\later`;
  setPath(value(LATER));
  checkInstalled(one, install(one, '--updated'));
  checkPath('an update leaves an entry that someone has added after it', value(LATER));
  checkInstalled(two, install(two));
  checkPath('another folder takes the place of the old one', value(`${BEFORE};C:\\later;${two}`));
  checkInstalled(two, install(two, '/ADDTOPATH=0'));
  checkPath('/ADDTOPATH=0 takes it out', value(`${BEFORE};C:\\later`));
  checkInstalled(two, install(two));
  checkPath('an update keeps that choice, too', value(`${BEFORE};C:\\later`));
  setPath(before);
  checkInstalled(two, install(two, '/ADDTOPATH=1'));
  uninstall(two);
  checkPath('after uninstalling, the PATH is what it was', before);
  check('nothing of ours is left in the registry', own('AddToPath') === null && own('PathEntry') === null, 'the key is still there');
}

/** Installs over `before`, looks at the PATH, uninstalls, and looks again: it is to be `before`. */
function over(name, folder, before, wanted, exit = 0, options = '') {
  setPath(before);
  checkInstalled(folder, install(folder, `/ADDTOPATH=1 ${options}`), exit);
  checkPath(`${name}: installed`, wanted);
  uninstall(folder, options || undefined);
  checkPath(`${name}: uninstalled`, before);
}

const temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'konai-note-installer-'));
const original = userPath();
const machine = machinePath();
console.log(`the PATH before: ${show(original)}`);
try {
  if (own('AddToPath') !== null) throw new Error('konai-note is installed here already');
  await life();

  const folder = join(temp, 'x', 'konai-note');
  const after = (text, type) => value(`${text};${folder}`, type);
  over('REG_SZ stays REG_SZ', folder, value('C:\\a;C:\\%b', REG_SZ), after('C:\\a;C:\\%b', REG_SZ));
  const long = Array.from({ length: 400 }, (_, i) => `C:\\a long PATH\\folder ${i}`).join(';');
  over(`a PATH of ${long.length} characters`, folder, value(long), after(long));
  over('no PATH at all', folder, null, value(folder));
  over('an empty PATH', folder, value(''), value(folder));

  const byVariable = `%USERPROFILE%\\${relative(realpathSync.native(homedir()), folder)}`;
  for (const [how, entry] of [['the same', folder], ['in capitals, with a \\', `${folder.toUpperCase()}\\`], ['in quotes', `"${folder}"`], ['with a %VARIABLE%', byVariable]]) {
    const there = value(`C:\\a;${entry};C:\\b`);
    over(`there before, ${how}`, folder, there, there);
  }

  const full = 'C:\\0123456789;'.repeat(2500).slice(0, 32700);
  over('too long for one more: refused', folder, value(full), value(full), 4);
  const binary = { type: REG_BINARY, data: Buffer.from('C:\\a\0', 'utf16le').toString('base64') };
  over('of another type: refused', folder, binary, binary, 3);
  const cut = value('C:\\a\0C:\\b');
  over('a NUL inside: refused', folder, cut, cut, 3);
  const strange = join(temp, 'a;b', 'konai-note');
  over('a folder with a ;: refused', strange, value('C:\\a'), value('C:\\a'), 5);

  over('for all users', folder, value('C:\\a'), after('C:\\a'), 0, '/allusers');
  check('the PATH of the machine is what it was', same(machinePath(), machine), show(machinePath()));
} catch (error) {
  check('all checks have run', false, error.stack);
} finally {
  setPath(original);
  checkPath('the PATH is put back', original);
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(`${done} checks, ${failed ? 'some failed' : 'all ok'}`);
process.exit(failed ? 1 : 0);
