// konai-draw: finds it, asks which one it is, opens a drawing in it, and has it draw a picture. It is started only here,
// and never through a shell. Node only (no electron), so that the tests run it as it is.
import { spawn } from 'node:child_process';
import nodeFs from 'node:fs';
import fs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { contains } from './projectFs.ts';

/** command is an absolute path. env comes on top of what konai-note has itself. */
export interface Program { command: string; args: string[]; env?: Record<string, string> }
/** old: konai-draw, but one that does not say what it is, or that opens no drawing it is given. noAnswer: not in time. */
export type Found = { kind: 'ready' | 'old' | 'noAnswer'; program: Program } | { kind: 'none' };

/** None of these rejects. */
export interface KonaiDraw {
  /**
   * The first that is ready, else the first old one, else the first without an answer. What a program is, is remembered as
   * long as its file is the same. That it is not in the opened folder is looked at each time.
   */
  find(): Promise<Found>;
  /** Whether this file, which a person chose, is konai-draw: it is run for that. none: it is not. */
  look(file: string): Promise<Found>;
  /** Shows a drawing in its window. Only the start is waited for, not the end. file: as drawingFile gives it. */
  open(file: string): Promise<'opened' | 'none' | 'old' | 'noAnswer' | 'failed'>;
  /** The bytes of the PNG; an old one draws, too. signal ends it at once, and it has failed then. */
  render(file: string, signal: AbortSignal): Promise<Uint8Array | 'none' | 'failed'>;
  /**
   * For the end of konai-note: stops what is asked or drawn, and resolves when all of that has ended and its files are
   * gone. Nothing is started any more after it. The windows of konai-draw stay.
   */
  end(): Promise<void>;
}

/** It takes about a second, and longer where an AppImage or a portable .exe is unpacked first. */
const ABOUT_MS = 10_000;
const RENDER_MS = 30_000;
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
async function orAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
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

/**
 * places: the files that may be konai-draw, the preferred first (drawPlaces). root: the opened folder. fixed: the only one
 * there is, for a check.
 */
export function createKonaiDraw(o: { places(): string[]; root(): string | null; fixed?: Program; aboutMs?: number; renderMs?: number }): KonaiDraw {
  /** What each program is, by its file and arguments. A promise: who asks meanwhile waits for the same answer. */
  const asked = new Map<string, { stamp: string; kind: Promise<Found['kind']> }>();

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

  /** The file itself (links followed) of a program that may be run now; null when there is none, or it is in the opened folder. */
  async function runnable(command: string): Promise<{ file: string; stamp: string } | null> {
    if (!path.isAbsolute(command)) return null;
    try {
      const file = await fs.realpath(command);
      // Any other would need a shell.
      if (windows && !/\.exe$/i.test(file)) return null;
      const stat = await fs.stat(file);
      if (!stat.isFile()) return null;
      // Last: another folder may have been opened by now.
      const root = o.root();
      if (root !== null && contains(await fs.realpath(root), file)) return null;
      return { file, stamp: `${stat.mtimeMs} ${stat.size}` };
    } catch {
      // Not there, or it cannot be told where it leads.
      return null;
    }
  }

  async function ask(program: Program): Promise<Found['kind']> {
    return work(async (dir) => {
      const answer = path.join(dir, 'about.json');
      const end = await run(program, [...HEADLESS, '--konai-about', answer, `--konai-profile=${path.join(dir, 'profile')}`], dir, o.aboutMs ?? ABOUT_MS, over.signal);
      if (end === 'notStarted') return 'none';
      if (end === 'late') return 'noAnswer';
      const about = readAbout(await madeFile(answer, MAX_ABOUT_BYTES));
      if (about !== null) return about;
      // 0.9.3 takes the question for a drawing that is not there.
      if (/^konai-draw render:/m.test(end.said)) return 'old';
      // What an app of Windows says right before its end may be lost.
      return windows && end.code === 1 && /^konai-draw\.exe$/i.test(path.basename(program.command)) ? 'old' : 'none';
    });
  }

  /** See find. */
  async function best(programs: Program[]): Promise<Found> {
    let found: Found = { kind: 'none' };
    const doubtful = new Map<string, unknown>();
    for (const program of programs) {
      if (over.signal.aborted) return { kind: 'none' };
      const there = await runnable(program.command);
      if (there === null) continue;
      const { file, stamp } = there;
      const key = [file, ...program.args].join('\n');
      let known = asked.get(key);
      if (known?.stamp !== stamp) {
        known = { stamp, kind: ask({ ...program, command: file }).catch(() => 'none' as const) };
        asked.set(key, known);
      }
      const kind = await known.kind;
      if (kind === 'ready' || (kind === 'old' && found.kind !== 'old') || (kind === 'noAnswer' && found.kind === 'none')) {
        found = { kind, program: { ...program, command: file } };
      }
      if (kind === 'ready') return found;
      if (kind !== 'old') doubtful.set(key, known);
    }
    // They may do better the next time. Beside one that is ready they are not asked again and again.
    for (const [key, known] of doubtful) if (asked.get(key) === known) asked.delete(key);
    return found;
  }

  const find = (): Promise<Found> => best(o.fixed ? [o.fixed] : o.places().map((command) => ({ command, args: [] })));

  /** For a program that could not be started: the next find looks anew. */
  function forget(): 'failed' {
    asked.clear();
    return 'failed';
  }

  return {
    find,
    look: (file) => best([{ command: file, args: [] }]),
    open: async (file) => {
      const found = await find();
      if (over.signal.aborted) return 'failed';
      if (found.kind !== 'ready') return found.kind;
      const { command, args, env } = found.program;
      // The answer may have taken long, and another folder be open by now.
      const there = await runnable(command);
      if (over.signal.aborted) return 'failed';
      if (there === null) return 'none';
      const started = await new Promise<boolean>((resolve) => {
        try {
          // It stays when konai-note ends. Without windowsHide: that would hide the window of konai-draw, too.
          const child = spawn(command, [...args, file], { cwd: homedir(), env: { ...cleanEnv(), ...env }, stdio: 'ignore', detached: true });
          child.on('spawn', () => resolve(true)).on('error', () => resolve(false));
          child.unref();
        } catch {
          resolve(false);
        }
      });
      return started ? 'opened' : forget();
    },
    render: async (file, signal) => {
      const either = AbortSignal.any([signal, over.signal]);
      if (either.aborted) return 'failed';
      const found = await orAborted(find(), either);
      if (found === null || found.kind === 'noAnswer') return 'failed';
      if (found.kind === 'none' || await runnable(found.program.command) === null) return 'none';
      const { program } = found;
      return work(async (dir) => {
        const picture = path.join(dir, 'picture.png');
        const end = await run(program, [...HEADLESS, file, picture, '--konai-max=2000', `--konai-profile=${path.join(dir, 'profile')}`], dir, o.renderMs ?? RENDER_MS, either);
        if (end === 'notStarted') return forget();
        return end !== 'late' && end.code === 0 ? await madeFile(picture, MAX_PICTURE_BYTES) ?? 'failed' : 'failed';
      }).catch(() => 'failed' as const);
    },
    end: async () => {
      over.abort();
      await Promise.all(atWork);
    },
  };
}
