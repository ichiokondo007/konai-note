// Starts a built app and looks at its page from outside, as a browser's developer tools do (the DevTools protocol, on
// this computer only): the app that ships has nothing in it for a check. For check-package.mjs, check-installer.mjs and
// measure-startup.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const POLL_MS = 10;
/** How long the app may take to end when it is asked to. */
const END_MS = 20000;

/**
 * What the page shows. file: the path in the bar; tree: the visible rows of the list; content: null until what was
 * opened on the right is there, then `note` when it can be typed in; unprotected: the line that says there is no sandbox.
 */
const SHOWN = `(() => {
  const seen = (selector) => document.querySelector('.content .host ' + selector);
  const note = seen('.note-scroll > :not(.loading) .ProseMirror[contenteditable="true"]') ?? seen('.source .cm-content[contenteditable="true"]');
  return {
    file: document.querySelector('.status .path')?.textContent || null,
    tree: [...document.querySelectorAll('.tree [data-path]')].map((row) => row.dataset.path),
    content: note ? 'note' : seen('.notice, pre, img') ? 'other' : null,
    unprotected: (document.querySelector('.status .unprotected')?.getClientRects().length ?? 0) > 0,
  };
})()`;

const windows = process.platform === 'win32';

/** Speaks to the browser at address: send resolves with the result, and rejects with the error, or when it is gone. It
    may do neither: see within. */
export async function connect(address) {
  const socket = new WebSocket(address);
  const waiting = new Map();
  let last = 0;
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`no answer at ${address}`));
  });
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    waiting.get(id)?.(error ? Promise.reject(new Error(error.message)) : result);
    waiting.delete(id);
  };
  socket.onclose = () => {
    for (const settle of waiting.values()) settle(Promise.reject(new Error('the app is gone')));
    waiting.clear();
  };
  return (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    if (socket.readyState !== WebSocket.OPEN) return reject(new Error('the app is gone'));
    waiting.set(++last, resolve);
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });
}

/**
 * Starts program headless with args (and options for spawn), its profile in the folder profile. ms is how long it may
 * take until all that was asked of it is answered: then the app is ended by force, and what is waited for rejects.
 */
export function startOutside(program, args, { profile, ms, ...options }) {
  // Written by Chromium when it listens: that of an earlier start would lead nowhere.
  const portFile = join(profile, 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  // An AppImage unpacks itself (or is mounted) there, and leaves that when it is ended by force. Not in the profile's
  // folder: the path of a socket in it may only be 107 bytes long.
  const temp = windows ? null : mkdtempSync(join(tmpdir(), 'kn-'));
  const app = spawn(program, ['--ozone-platform=headless', `--user-data-dir=${profile}`, '--remote-debugging-port=0', ...args], {
    ...options, ...(temp && { env: { ...(options.env ?? process.env), TMPDIR: temp } }), stdio: ['ignore', 'ignore', 'pipe'],
    // A group of its own, to be ended as a whole.
    detached: !windows,
  });
  let err = '';
  app.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
  /** How it has ended; null as long as it runs. */
  let ended = null;
  const end = new Promise((resolve) => {
    app.on('error', ({ message }) => resolve({ status: null, why: message }));
    app.on('close', (status, signal) => resolve({ status, why: signal ?? `exit ${status}` }));
  }).then((how) => { ended = { ...how, why: `${how.why} ${err.trim().slice(-500)}` }; });
  const deadline = performance.now() + ms;
  /** All that it has started, too: what an AppImage starts is not the app itself, and would go on. */
  function kill() {
    if (app.pid === undefined || ended) return;
    if (windows) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
    else {
      try {
        process.kill(-app.pid, 'SIGKILL');
      } catch {
        // It has just gone.
      }
    }
  }
  /** A mounted AppImage is let go a moment after its end; rmSync by itself does not wait for that. */
  async function clear() {
    for (let tries = 50; temp; tries--) {
      try {
        return rmSync(temp, { recursive: true, force: true });
      } catch (error) {
        if (tries === 0) return console.error(`${temp} is left: ${error.message}`);
        await sleep(200);
      }
    }
  }
  // Ctrl+C is not heard in another group.
  const onSignal = () => {
    kill();
    void end.then(clear).then(() => process.exit(130));
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, onSignal);

  const late = (what, last = '') => new Error(`${what}: not within ${ms} ms. ${last} ${err.trim().slice(-500)}`);
  /** What work gives, unless the app ends or its time is over before that: a page that hangs never answers. */
  async function within(what, work) {
    let timer;
    try {
      return await Promise.race([
        work,
        end.then(() => { throw new Error(`${what}: the app has ended, ${ended.why}`); }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            kill();
            reject(late(what));
          }, Math.max(deadline - performance.now(), 0));
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Waits for work, but not for ever. */
  async function soon(work) {
    const stop = new AbortController();
    await Promise.race([work, sleep(END_MS, null, { signal: stop.signal }).catch(() => {})]);
    stop.abort();
  }

  let send = null;
  let sessionId;
  /** The first of what `get` gives that is not null. */
  async function wait(what, get) {
    let last = '';
    for (;;) {
      if (ended) throw new Error(`${what}: the app has ended, ${ended.why}`);
      const value = await get().catch(({ message }) => { last = message; return null; });
      if (value !== null) return value;
      if (performance.now() > deadline) {
        kill();
        throw late(what, last);
      }
      await sleep(POLL_MS);
    }
  }
  /** What an expression gives in the page; a promise is waited for. */
  async function evaluate(expression) {
    const { result, exceptionDetails } = await within('an answer of the page', send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId));
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  const connected = (async () => {
    const address = await wait('a port to look through', async () => {
      const [port, path] = readFileSync(portFile, 'utf8').split('\n');
      return path ? `ws://127.0.0.1:${port}${path}` : null;
    });
    send = await within('the port', connect(address));
    sessionId = await wait('the page', async () => {
      const { targetInfos } = await within('the pages', send('Target.getTargets'));
      const page = targetInfos.find(({ type, url }) => type === 'page' && url.endsWith('/src/index.html'));
      return page ? (await within('the page', send('Target.attachToTarget', { targetId: page.targetId, flatten: true }))).sessionId : null;
    });
  })();
  // Whoever waits for something hears of it.
  connected.catch(() => {});

  return {
    evaluate,
    /** The first of what `get` gives that is not null. What it throws is not there yet, and is said when the time is up. */
    wait,
    /** A command of the DevTools protocol to the page. */
    send: (method, params) => within(method, send(method, params, sessionId)),
    /** What the page shows, once `test` takes it. */
    until: async (test) => {
      await connected;
      let shown = null;
      return wait('what is to be shown', async () => {
        shown = await evaluate(SHOWN);
        if (test(shown)) return shown;
        throw new Error(`last seen: ${JSON.stringify(shown)}`);
      });
    },
    /**
     * Gives what presses the window's close button, for end: at once, as all that takes time is done before. Only on
     * Windows, where any program may ask a window to close; null elsewhere.
     */
    closeButton: async () => {
      if (!windows) return null;
      const { processInfo } = await within('the processes', send('SystemInfo.getProcessInfo'));
      // Not the one that was started: the portable app starts another.
      const { id } = processInfo.find(({ type }) => type === 'browser');
      const now = join(profile, 'close-now');
      rmSync(now, { force: true });
      const helper = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        $app = Get-Process -Id ${id}
        $limit = (Get-Date).AddSeconds(60)
        while ($app.MainWindowHandle -eq 0) { if ($app.HasExited -or (Get-Date) -gt $limit) { exit 1 }; Start-Sleep -Milliseconds 50; $app.Refresh() }
        'ready'
        while (!(Test-Path -LiteralPath '${now.replaceAll("'", "''")}')) { if ($app.HasExited) { exit }; Start-Sleep -Milliseconds 10 }
        [void]$app.CloseMainWindow()`], { stdio: ['ignore', 'pipe', 'inherit'] });
      await within('the close button', new Promise((resolve, reject) => {
        helper.stdout.once('data', resolve);
        helper.once('error', reject).once('exit', (status) => reject(new Error(`no close button: exit ${status}`)));
      }));
      return () => writeFileSync(now, '');
    },
    /**
     * Ends the app as a person does, by force when it does not go: with press of closeButton, or as Quit in the menu
     * does. Gives its exit status, and what there is to say.
     */
    end: async (press = null) => {
      if (send) {
        if (press) press();
        else send('Browser.close').catch(() => {});
        await soon(end);
      }
      kill();
      await soon(end);
      for (const signal of ['SIGINT', 'SIGTERM']) process.removeListener(signal, onSignal);
      await clear();
      return ended ?? { status: null, why: 'it could not be ended' };
    },
  };
}
