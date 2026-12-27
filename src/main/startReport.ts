// What the app says of its start, when it is asked to by the environment. Node only (no electron), so that the tests
// run it as it is.
//   KONAI_NOTE_TIMING=1       `startup <ms>`: from the start of the process until the note can be typed in
//   KONAI_NOTE_CHECK=1        `opened {…}` and `ok packaged` when a.md is in the list, or a line with FAIL; then the app
//                             ends (scripts/check-package.mjs)
//   KONAI_NOTE_REPORT=<file>  the lines are added to this file as well: on Windows a program with a window has no
//                             console, and the portable one is started by another program
import { appendFileSync } from 'node:fs';

/** The note that must be in the list of a folder opened with KONAI_NOTE_CHECK. */
const CHECKED = 'a.md';

export interface StartParts {
  stdout: { write(text: string, done: () => void): unknown };
  /** Calls back when the page says that it is ready. */
  onReady(then: () => Promise<void>): void;
  /** When the process was started (ms since 1970); null when the OS does not tell. */
  startedAt(): number | null;
  /** The opened folder. */
  root(): string | null;
  sandboxed(): boolean;
  /** What the page shows: state() of window.__konaiNoteDebug. */
  shown(): Promise<unknown>;
  /** Ends the app. */
  end(status: number): Promise<void>;
}

/** What to say of what the page shows, the verdict last. */
export function checkedLines(root: string | null, sandboxed: boolean, shown: unknown): { ok: boolean; lines: string[] } {
  const { file = null, kind = null, tree } = (typeof shown === 'object' && shown !== null ? shown : {}) as { file?: unknown; kind?: unknown; tree?: unknown };
  const ok = Array.isArray(tree) && tree.includes(CHECKED);
  return {
    ok,
    lines: [`opened ${JSON.stringify({ root, file, kind, sandboxed })}`, ok ? 'ok packaged' : `FAIL packaged — ${CHECKED} is not in the list: ${JSON.stringify(tree)}`],
  };
}

export function reportStart(env: NodeJS.ProcessEnv, parts: StartParts): void {
  const timing = env.KONAI_NOTE_TIMING === '1';
  const check = env.KONAI_NOTE_CHECK === '1';
  if (!timing && !check) return;
  /** Resolves when it is out: the app may end right after. */
  const say = (line: string): Promise<void> => new Promise((resolve) => {
    if (env.KONAI_NOTE_REPORT) appendFileSync(env.KONAI_NOTE_REPORT, `${line}\n`);
    parts.stdout.write(`${line}\n`, () => resolve());
  });
  parts.onReady(async () => {
    const now = Date.now();
    const startedAt = parts.startedAt();
    let status = 1;
    try {
      if (timing) await say(startedAt === null ? 'startup unknown' : `startup ${Math.round(now - startedAt)}`);
      if (!check) return;
      const { ok, lines } = await parts.shown().then((shown) => checkedLines(parts.root(), parts.sandboxed(), shown), (cause: unknown) => ({ ok: false, lines: [`FAIL packaged — ${String(cause)}`] }));
      for (const line of lines) await say(line);
      if (ok) status = 0;
    } finally {
      // Also when the report cannot be written: whoever checks is waiting for the end.
      if (check) await parts.end(status);
    }
  });
}
