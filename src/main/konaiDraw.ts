// konai-draw: finds it, asks which one it is, opens a drawing in it, and has it draw a picture. It is started only here,
// and never through a shell. Node only (no electron), so that the tests run it as it is.
import { spawn } from 'node:child_process';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ChosenKind, Opening } from '../core/api.ts';
import { mayBeChosen } from '../core/drawPlaces.ts';
import { contains } from './projectFs.ts';

/** command is an absolute path. env comes on top of what konai-note has itself. */
export interface Program { command: string; args: string[]; env?: Record<string, string> }
/** slow: the answer took more than SLOW_MS, and every other start will take as long; so it is with noAnswer. */
interface FoundProgram { kind: 'ready' | 'old' | 'noAnswer'; program: Program; slow: boolean }
/** See ChosenKind. old: also one that does not say what it is. */
export type Found = FoundProgram | { kind: Exclude<ChosenKind, FoundProgram['kind']> };

/** None of these rejects. */
export interface KonaiDraw {
  /**
   * The first that is ready, else the first old one, else the first without an answer. What a program is, no answer
   * included, is remembered as long as its file has the same time and size; again: all are asked anew (see render, too).
   * That it is not in the opened folder is looked at each time. An installer is passed over, and what is not named as
   * konai-draw (see OWN_NAME). After signal is aborted no other is asked, and what this gives says nothing.
   */
  find(o?: { again?: boolean; signal?: AbortSignal }): Promise<FoundProgram | { kind: 'none' }>;
  /**
   * Whether this file, which a person chose, is konai-draw: it is run for that, each time, but not when its name says that
   * it is something else. stopped: signal was aborted; the program may still answer, and that is remembered.
   */
  look(file: string, signal?: AbortSignal): Promise<Found | { kind: 'stopped' }>;
  /**
   * Shows a drawing in its window. Only the start is waited for, not the end. file: as drawingFile gives it. stopped:
   * signal was aborted before the start, and there will be none. After the start it changes nothing. See onNotOpened, too.
   */
  open(file: string, signal?: AbortSignal): Promise<Opening>;
  /**
   * The bytes of the PNG; an old one draws, too. noAnswer: konai-draw did not say what it is, now or before, and was not
   * given the drawing. signal ends it at once, and it has failed then. isAnew: one that gave no answer before this is asked
   * again, if there is no other that can draw.
   */
  render(file: string, signal: AbortSignal, isAnew?: boolean): Promise<Uint8Array | 'none' | 'noAnswer' | 'failed'>;
  /**
   * For the end of konai-note: stops what is asked or drawn, and resolves when all of that has ended and its files are
   * gone. Nothing is started any more after it. The windows of konai-draw stay.
   */
  end(): Promise<void>;
}

/** It takes about a second; a portable .exe takes about ten, as it unpacks itself at every start. */
const ABOUT_MS = 30_000;
const RENDER_MS = 60_000;
/**
 * One that is started with a drawing ends with a failure when the one that is open already does not take it: that is
 * after 30 s. What comes later than this is another failure.
 */
const OPEN_MS = 60_000;
/** Only one that unpacks itself takes longer to answer. */
const SLOW_MS = 5000;
/** How long what the program has started may go on after it. */
const GRACE_MS = 1000;
/** How long an end by force may take. */
const END_MS = 5000;
/** The waits (ms) between the tries to remove a folder: Windows holds the files of a program for a moment after its end. */
const WAITS = [20, 50, 100, 200, 400, 800, 1600];
/** The most that is taken of what a program says. */
const MAX_ABOUT_BYTES = 4096;
const MAX_SAID = 16 * 1024;
const MAX_PICTURE_BYTES = 64 * 1024 * 1024;

const windows = process.platform === 'win32';

/**
 * In Electron, node:fs takes an .asar for a folder, and so cannot remove one that a program has unpacked. original-fs is
 * node:fs without that; Node.js itself has no such module.
 */
const { promises: { rm }, rmSync } = (process.getBuiltinModule('original-fs') as typeof nodeFs | undefined) ?? nodeFs;

/** Without a window, also where there is no screen. */
const HEADLESS = ['--ozone-platform=headless', '--konai-render'];

/** `konai-draw-0.9.5-windows-x64-setup.exe`: what is asked of it, it would take for the wish to install. */
const INSTALLER = /setup/i;
/** Another app would open its window when it is asked, and be ended by force after ABOUT_MS, with what a person did in it. */
const OWN_NAME = /^konai-?draw/i;
/** Of a link, its own name or that of its target is enough: a person has named it so. */
const isNamed = (command: string, file: string): boolean => [command, file].some((one) => OWN_NAME.test(path.basename(one)));

/** What an AppImage, a portable .exe or a check has set for konai-note itself. */
const OWN = /^(ELECTRON_RUN_AS_NODE|APPIMAGE|APPDIR|OWD|ARGV0|PORTABLE_EXECUTABLE_.*)$/;
/** Lists of folders that an AppImage puts its own into: konai-draw would load the libraries of konai-note. */
const LISTS = ['LD_LIBRARY_PATH', 'PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR'];

/** The environment for another program. */
function cleanEnv(): Record<string, string> {
  const appDir = process.env['APPDIR'];
  const env: Record<string, string> = {};
  for (const [name, value = ''] of Object.entries(process.env)) {
    if (OWN.test(windows ? name.toUpperCase() : name)) continue;
    if (!appDir || !LISTS.includes(name)) {
      env[name] = value;
      continue;
    }
    const others = value.split(path.delimiter).filter((dir) => !(path.isAbsolute(dir) && contains(appDir, dir))).join(path.delimiter);
    if (others !== '') env[name] = others;
  }
  return env;
}

/** Waits for work, but not longer than ms. */
async function within(work: Promise<unknown>, ms: number): Promise<void> {
  const stop = new AbortController();
  await Promise.race([work, sleep(ms, undefined, { signal: stop.signal }).catch(() => undefined)]);
  stop.abort();
}

/** What work gives; null as soon as signal is aborted. work goes on. */
export async function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  const done = new AbortController();
  const aborted = new Promise<null>((resolve) => {
    if (signal.aborted) resolve(null);
    signal.addEventListener('abort', () => resolve(null), { signal: done.signal });
  });
  const first = await Promise.race([aborted, work]);
  done.abort();
  return first;
}

/** Gives work a folder of its own, which is gone after it. */
async function inOwnFolder<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'konai-note-draw-'));
  // When konai-note ends without waiting (see end): one try, as good as it goes.
  const atExit = (): void => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Something is still held.
    }
  };
  process.once('exit', atExit);
  try {
    return await work(dir);
  } finally {
    await clear(dir);
    process.off('exit', atExit);
  }
}

/** A folder that cannot be removed is no failure of what was done in it. */
async function clear(dir: string): Promise<void> {
  for (const wait of [...WAITS, null]) {
    try {
      return await rm(dir, { recursive: true, force: true });
    } catch (cause) {
      if (wait === null) console.error(cause);
      else await sleep(wait);
    }
  }
}

/** The bytes of a file that a program has made; null when there is none, or it is empty or too large. */
async function madeFile(file: string, most: number): Promise<Uint8Array | null> {
  try {
    const stat = await fs.lstat(file);
    return stat.isFile() && stat.size > 0 && stat.size <= most ? await fs.readFile(file) : null;
  } catch {
    return null;
  }
}

/** notStarted: it is no program, or may not be run. late: it was ended by force. said: the start of what is on stderr. */
type End = { code: number | null; said: string } | 'notStarted' | 'late';

/** Runs a program to its end, and ends all that it has started. dir is its temporary folder. */
async function run({ command, args, env }: Program, more: string[], dir: string, ms: number, signal: AbortSignal): Promise<End> {
  if (signal.aborted) return 'late';
  const start = () => spawn(command, [...args, ...more], {
    // Not the project: Windows moves no folder that a program is in.
    cwd: homedir(),
    // An AppImage or a portable .exe unpacks itself into the temporary folder, and leaves that when it is ended by force.
    env: { ...cleanEnv(), TMPDIR: dir, TEMP: dir, TMP: dir, ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
    // A group of its own, to be ended as a whole: an AppImage starts others.
    detached: !windows,
    windowsHide: true,
  });
  let child: ReturnType<typeof start>;
  try {
    child = start();
  } catch {
    return 'notStarted';
  }
  const ended = new Promise<number | null | 'notStarted'>((resolve) => {
    child.on('error', () => resolve('notStarted'));
    child.on('exit', resolve);
  });
  // stderr is at its end as well: no one holds it any more.
  const closed = new Promise<void>((resolve) => { child.on('close', () => resolve()); });
  let said = '';
  // All of it is read, or the program would wait.
  child.stderr.setEncoding('utf8').on('data', (text: string) => { said += text.slice(0, MAX_SAID - said.length); });

  const endGroup = (): void => {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {
      // All have ended.
    }
  };
  const atExit = (): void => {
    if (windows) child.kill();
    else endGroup();
  };
  // Before its folder is removed.
  if (child.pid !== undefined) process.prependOnceListener('exit', atExit);
  const stop = new AbortController();
  try {
    const late = new Promise<'late'>((resolve) => {
      const end = (): void => resolve('late');
      sleep(ms, undefined, { signal: stop.signal }).then(end, () => undefined);
      signal.addEventListener('abort', end, { signal: stop.signal });
    });
    const how = await Promise.race([ended, late]);
    if (how === 'notStarted') return how;
    if (how !== 'late') await within(closed, GRACE_MS);
    // Of a program that has ended, Windows cannot tell any more what it has started.
    if (!windows || how === 'late') {
      if (windows) await within(endTree(child.pid!).then(() => child.kill()), END_MS);
      else endGroup();
      await within(Promise.all([ended, closed]), END_MS);
    }
    return how === 'late' ? how : { code: how, said };
  } finally {
    stop.abort();
    process.off('exit', atExit);
    child.stderr.destroy();
  }
}

/** Windows: ends a program and all that it has started. */
async function endTree(pid: number): Promise<void> {
  // Its full path: a name alone is looked for in the current folder first, which may be the project.
  const taskkill = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  await new Promise<void>((resolve) => {
    try {
      const killer = spawn(taskkill, ['/PID', String(pid), '/T', '/F'], { cwd: homedir(), stdio: 'ignore', windowsHide: true });
      killer.on('error', () => resolve()).on('exit', () => resolve());
    } catch {
      resolve();
    }
  });
}

/** Whether what a program has written says that it is konai-draw; null: it does not. */
function readAbout(bytes: Uint8Array | null): 'ready' | 'old' | null {
  let about: unknown;
  try {
    about = JSON.parse(new TextDecoder().decode(bytes ?? undefined));
  } catch {
    return null;
  }
  if (typeof about !== 'object' || about === null || !('name' in about) || about.name !== 'konai-draw') return null;
  return 'opens' in about && about.opens === true ? 'ready' : 'old';
}

/** What was asked of a program. */
interface Answer { kind: 'ready' | 'old' | 'noAnswer' | 'none'; slow: boolean }

/** That a program was asked. stamp: of its file at that time. is: what came of it; null: it could not be started. */
interface Asked { stamp: string; answer: Promise<Answer | null>; is: Answer['kind'] | 'open' | null }

/**
 * places: the files that may be konai-draw, the preferred first (drawPlaces). root: the opened folder. fixed: the only one
 * there is, for a check. onNotOpened: one that open has started has ended with a failure, and not long after that.
 */
export function createKonaiDraw(o: {
  places(): string[]; root(): string | null; onNotOpened?(): void; fixed?: Program; aboutMs?: number; renderMs?: number; openMs?: number;
}): KonaiDraw {
  /** What each program is, by its file and arguments. Who asks while it is still open waits for the same answer. */
  const asked = new Map<string, Asked>();

  /** Aborted by end. */
  const over = new AbortController();
  /** What end waits for. */
  const atWork = new Set<Promise<void>>();

  /** inOwnFolder, unless this is over. */
  function work<T>(job: (dir: string) => Promise<T>): Promise<T> {
    if (over.signal.aborted) return Promise.reject(new Error('konai-note ends'));
    const result = inOwnFolder(job);
    const settled = result.then(() => undefined, () => undefined);
    atWork.add(settled);
    void settled.then(() => atWork.delete(settled));
    return result;
  }

  /** The file itself (links followed) of a program that may be run now; why it may not; null: there is none. */
  async function runnable(command: string): Promise<{ file: string; stamp: string } | 'installer' | 'inFolder' | null> {
    const { platform } = process;
    if (!mayBeChosen({ platform, root: null }, command)) return null;
    try {
      const file = await fs.realpath(command);
      const stat = await fs.stat(file);
      if (!stat.isFile()) return null;
      if ([command, file].some((one) => INSTALLER.test(path.basename(one)))) return 'installer';
      // Any other would need a shell.
      if (windows && ![command, file].every((one) => /\.exe$/i.test(one))) return null;
      // Last: another folder may have been opened by now.
      const root = o.root();
      if (root !== null && (contains(await fs.realpath(root), file) || !mayBeChosen({ platform, root }, command))) return 'inFolder';
      return { file, stamp: `${stat.mtimeMs} ${stat.size}` };
    } catch {
      // Not there, or it cannot be told where it leads.
      return null;
    }
  }
  const mayRun = async (command: string): Promise<boolean> => {
    const there = await runnable(command);
    return there !== null && typeof there !== 'string';
  };

  /** null: it could not be started. */
  async function ask(program: Program): Promise<Answer | null> {
    return work(async (dir) => {
      const about = path.join(dir, 'about.json');
      const began = performance.now();
      const end = await run(program, [...HEADLESS, '--konai-about', about, `--konai-profile=${path.join(dir, 'profile')}`], dir, o.aboutMs ?? ABOUT_MS, over.signal);
      if (end === 'notStarted') return null;
      if (end === 'late') return { kind: 'noAnswer', slow: true };
      const slow = performance.now() - began > SLOW_MS;
      const said = readAbout(await madeFile(about, MAX_ABOUT_BYTES));
      if (said !== null) return { kind: said, slow };
      // 0.9.3 takes the question for a drawing that is not there. On Windows what it says may be lost: a portable one
      // does not pass it on. What is asked is named as konai-draw, but for a fixed one.
      const isOld = /^konai-draw render:/m.test(end.said)
        || (windows && end.code === 1 && !o.fixed);
      return { kind: isOld ? 'old' : 'none', slow };
    });
  }

  const keyOf = ({ command, args }: Program): string => [command, ...args].join('\n');

  /** What a program that may be run is: as it is remembered, unless isPast says that this is to be asked anew. */
  function answerOf(program: Program, stamp: string, isPast: (before: Asked) => boolean): Promise<Answer | null> {
    const key = keyOf(program);
    const before = asked.get(key);
    if (before?.stamp === stamp && (before.is === 'open' || !isPast(before))) return before.answer;
    const now: Asked = { stamp, answer: ask(program).catch(() => null), is: 'open' };
    asked.set(key, now);
    void now.answer.then((answer) => {
      now.is = answer && answer.kind;
      if (answer === null && asked.get(key) === now) asked.delete(key);
    });
    return now.answer;
  }

  /** See find. After signal is aborted, none is asked any more. */
  async function best(programs: Program[], isPast: (before: Asked) => boolean, signal: AbortSignal): ReturnType<KonaiDraw['find']> {
    let found: Awaited<ReturnType<KonaiDraw['find']>> = { kind: 'none' };
    for (const { command, ...rest } of programs) {
      const there = await runnable(command);
      if (signal.aborted) return { kind: 'none' };
      if (there === null || typeof there === 'string' || (!o.fixed && !isNamed(command, there.file))) continue;
      const program = { ...rest, command: there.file };
      const { kind, slow } = await answerOf(program, there.stamp, isPast) ?? { kind: 'none', slow: false };
      if (kind === 'ready') return { kind, program, slow };
      if ((kind === 'old' && found.kind !== 'old') || (kind === 'noAnswer' && found.kind === 'none')) found = { kind, program, slow };
    }
    return found;
  }

  const find = (isPast: (before: Asked) => boolean, signal: AbortSignal): ReturnType<KonaiDraw['find']> => (
    best(o.fixed ? [o.fixed] : o.places().map((command) => ({ command, args: [] })), isPast, signal));

  /** For render with isAnew. An answer that comes after the start of this is a new one, whoever has asked for it. */
  async function findAnew(signal: AbortSignal): ReturnType<KonaiDraw['find']> {
    const past = new Set([...asked.values()].filter(({ is }) => is === 'noAnswer'));
    const found = await find(() => false, signal);
    return found.kind === 'noAnswer' ? find((before) => past.has(before), signal) : found;
  }

  async function lookAt(file: string, signal: AbortSignal): Promise<Found> {
    const there = await runnable(file);
    if (there === null) return { kind: 'none' };
    if (typeof there === 'string') return { kind: there };
    if (!isNamed(file, there.file)) return { kind: 'otherApp' };
    // As a downloaded AppImage is.
    if (!windows && !await fs.access(there.file, fs.constants.X_OK).then(() => true, () => false)) return { kind: 'notExecutable' };
    if (signal.aborted) return { kind: 'none' };
    // What was looked at is what is started, wherever a link leads by now.
    const program = { command: there.file, args: [] };
    const { kind, slow } = await answerOf(program, there.stamp, () => true) ?? { kind: 'none', slow: false };
    return kind === 'none' ? { kind } : { kind, program, slow };
  }

  /** The last start with each drawing, as long as that runs. */
  const lastStart = new Map<string, ReturnType<typeof spawn>>();

  /** Aborted by the person or by end. */
  const either = (signal?: AbortSignal): AbortSignal => (signal ? AbortSignal.any([signal, over.signal]) : over.signal);

  /** For a program that could not be started: the next find asks it anew. */
  function forget(program: Program): 'failed' {
    asked.delete(keyOf(program));
    return 'failed';
  }

  return {
    find: ({ again = false, signal } = {}) => find(() => again, either(signal)),
    look: async (file, signal) => {
      const stop = either(signal);
      const found = stop.aborted ? null : await orAborted(lookAt(file, stop), stop);
      return found ?? { kind: signal?.aborted ? 'stopped' : 'none' };
    },
    open: async (file, signal) => {
      const stop = either(signal);
      const stopped = (): 'stopped' | 'failed' => (signal?.aborted ? 'stopped' : 'failed');
      const found = stop.aborted ? null : await orAborted(find(() => false, stop), stop);
      if (found === null) return stopped();
      if (found.kind !== 'ready') return found.kind;
      const { command, args, env } = found.program;
      // The answer may have taken long, and another folder be open by now.
      const may = await mayRun(command);
      if (stop.aborted) return stopped();
      if (!may) return 'none';
      const started = await new Promise<boolean>((resolve) => {
        try {
          // It stays when konai-note ends. Without windowsHide: that would hide the window of konai-draw, too.
          const child = spawn(command, [...args, file], { cwd: homedir(), env: { ...cleanEnv(), ...env }, stdio: 'ignore', detached: true });
          const began = performance.now();
          child.on('spawn', () => resolve(true)).on('error', () => resolve(false));
          lastStart.set(file, child);
          // Not its output: a program that it has started may hold that for long. This does not keep konai-note from
          // ending. The code is null when a signal has ended it, as a crash does.
          child.on('exit', (code) => {
            // The person has started it again since: how that goes is what they want to know.
            if (lastStart.get(file) !== child) return;
            lastStart.delete(file);
            if (code !== 0 && performance.now() - began < (o.openMs ?? OPEN_MS) && !over.signal.aborted) o.onNotOpened?.();
          });
          child.unref();
        } catch {
          resolve(false);
        }
      });
      return started ? 'opened' : forget(found.program);
    },
    render: async (file, signal, isAnew = false) => {
      const stop = either(signal);
      const found = stop.aborted ? null : await orAborted(isAnew ? findAnew(stop) : find(() => false, stop), stop);
      if (found === null) return 'failed';
      if (found.kind === 'noAnswer') return found.kind;
      if (found.kind === 'none' || !await mayRun(found.program.command)) return 'none';
      const { program } = found;
      return work(async (dir) => {
        const picture = path.join(dir, 'picture.png');
        const end = await run(program, [...HEADLESS, file, picture, '--konai-max=2000', `--konai-profile=${path.join(dir, 'profile')}`], dir, o.renderMs ?? RENDER_MS, stop);
        if (end === 'notStarted') return forget(program);
        return end !== 'late' && end.code === 0 ? await madeFile(picture, MAX_PICTURE_BYTES) ?? 'failed' : 'failed';
      }).catch(() => 'failed' as const);
    },
    end: async () => {
      over.abort();
      await Promise.all(atWork);
    },
  };
}
