// Closing the window: the page saves before it, and the person is asked when that cannot be done or takes long. And the
// end of the app after it.
import type { App, BrowserWindow, WebContents } from 'electron';
import { setImmediate as nextTurn, setTimeout as sleep } from 'node:timers/promises';
import type { Flushed } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { Dialogs } from './dialogs.ts';
import type { Ipc } from './ipc.ts';

/** How long the page may take to save before the window closes; the person is asked then, */
const ANSWER_MS = 3000;
/** and again after this, when they go on waiting. */
const ANSWER_AGAIN_MS = 5000;
/** How long the app may go on after its window. More than konaiDraw.end takes at worst, about 13 s. */
const LAST_MS = 20_000;

export interface ClosingHost {
  ipc: Ipc;
  dialogs: Dialogs;
  say(key: Key): string;
  /** Resolves when the settings are written. */
  settled(): Promise<void>;
}

let flushes = 0;
/** Has the page save what is not saved, and gives how that went. Takes as long as the page does; stop: no longer. */
function flush(ipc: Ipc, contents: WebContents): { answer: Promise<Flushed>; stop(): void } {
  const id = ++flushes;
  let stop = (): void => {};
  const answer = new Promise<Flushed>((resolve) => {
    // The answer to an earlier question, come too late, is not about what was typed since.
    stop = ipc.on('flushed', (answered, how) => { if (answered === id) resolve(how === 'saved' || how === 'told' ? how : 'unsaved'); });
  });
  contents.send('flush', id);
  return { answer, stop };
}

/** Whether win may close: all is saved and nothing is left to be seen, or the person gives up what is not saved. */
async function mayClose(win: BrowserWindow, { ipc, settled, dialogs, say }: ClosingHost): Promise<boolean> {
  // One that was just changed.
  await Promise.race([settled(), sleep(ANSWER_MS)]);
  const { answer, stop } = flush(ipc, win.webContents);
  try {
    for (let wait = ANSWER_MS; ; wait = ANSWER_AGAIN_MS) {
      // What the page has not said is not known: it may be busy, with all saved or not.
      const how = await Promise.race([answer, sleep(wait, null)]);
      if (how === 'unsaved') return await dialogs.confirm(say('discardQuestion'), say('discardOk'));
      if (how !== null) return how === 'saved';
      // It will never answer.
      if (win.isDestroyed() || win.webContents.isCrashed()) return true;
      if (await dialogs.closeWithoutAnswer(answer)) return true;
    }
  } finally {
    stop();
  }
}

/** Saves before win closes, also when the app quits: that closes the window, and the app ends with its last one. */
export function saveBeforeClosing(win: BrowserWindow, on: ClosingHost): void {
  let state: 'open' | 'saving' | 'closing' = 'open';
  win.on('close', (e) => {
    if (state === 'closing' || win.webContents.isDestroyed() || win.webContents.isCrashed()) return;
    e.preventDefault();
    if (state === 'saving') return;
    state = 'saving';
    void (async () => {
      let go = false;
      try {
        go = await mayClose(win, on);
      } catch (cause) {
        console.error(cause);
      } finally {
        // Whatever went wrong, the next press on the close button is heard.
        state = go ? 'closing' : 'open';
      }
      if (go && !win.isDestroyed()) win.close();
    })();
  });
}

/**
 * Has end done before the app ends, whichever way it is told to: only then, as a person may still take back to quit when
 * the page saves. No window is there any more. That end fails, or never comes to its end, does not keep the app.
 */
export function endBeforeQuitting(app: { on(event: 'will-quit', listener: (e: { preventDefault(): void }) => void): unknown } & Pick<App, 'quit'>, end: () => Promise<unknown>, ms = LAST_MS): void {
  let state: 'running' | 'ending' | 'ended' = 'running';
  app.on('will-quit', (e) => {
    if (state === 'ended') return;
    e.preventDefault();
    if (state === 'ending') return;
    state = 'ending';
    void (async () => {
      // Electron does not hear a quit while it is still telling of one: end may fail at once.
      await nextTurn();
      const stop = new AbortController();
      try {
        await Promise.race([end(), sleep(ms, undefined, { signal: stop.signal }).catch(() => undefined)]);
      } catch (cause) {
        console.error(cause);
      } finally {
        stop.abort();
        state = 'ended';
        app.quit();
      }
    })();
  });
}
