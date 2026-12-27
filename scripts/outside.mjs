// Starts a built app and looks at its page from outside, as a browser's developer tools do (the DevTools protocol, on
// this computer only): the app that ships has nothing in it for a check. For check-package.mjs and measure-startup.mjs.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const POLL_MS = 10;
/** How long the app may take to end when it is asked to. */
const END_MS = 20000;

/**
 * What the page shows. file: the path in the bar; tree: the visible rows of the list; content: null until what was
 * opened on the right is there, then `note` when it can be typed in.
 */
const SHOWN = `(() => {
  const seen = (selector) => document.querySelector('.content .host ' + selector);
  const note = seen('.note-scroll > :not(.loading) .ProseMirror[contenteditable="true"]') ?? seen('.source .cm-content[contenteditable="true"]');
  return {
    file: document.querySelector('.status .path')?.textContent || null,
    tree: [...document.querySelectorAll('.tree [data-path]')].map((row) => row.dataset.path),
    content: note ? 'note' : seen('.notice, pre, img') ? 'other' : null,
  };
})()`;

/** Speaks to the browser at address: send resolves with the result, and rejects with the error, or when it is gone. */
async function connect(address) {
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
 * take until `until` has what it waits for: then the app is ended by force, and `until` rejects.
 */
export function startOutside(program, args, { profile, ms, ...options }) {
  // Written by Chromium when it listens: that of an earlier start would lead nowhere.
  const portFile = join(profile, 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  const app = spawn(program, ['--ozone-platform=headless', `--user-data-dir=${profile}`, '--remote-debugging-port=0', ...args], { ...options, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  app.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
  /** How it has ended; null as long as it runs. */
  let ended = null;
  const end = new Promise((resolve) => {
    app.on('error', ({ message }) => resolve({ status: null, why: message }));
    app.on('close', (status, signal) => resolve({ status, why: signal ?? `exit ${status}` }));
  }).then((how) => { ended = { ...how, why: `${how.why} ${err.trim().slice(-500)}` }; });
  const deadline = performance.now() + ms;

  let send = null;
  let sessionId;
  /** The first of what `get` gives that is not null. */
  async function wait(what, get) {
    let last = '';
    for (;;) {
      if (ended) throw new Error(`${what}: the app has ended, ${ended.why}`);
      const value = await get().catch(({ message }) => { last = message; return null; });
      if (value !== null) return value;
      if (performance.now() > deadline) throw new Error(`${what}: not within ${ms} ms. ${last} ${err.trim().slice(-500)}`);
      await sleep(POLL_MS);
    }
  }
  /** What an expression gives in the page; a promise is waited for. */
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  const connected = (async () => {
    const address = await wait('a port to look through', async () => {
      const [port, path] = readFileSync(portFile, 'utf8').split('\n');
      return path ? `ws://127.0.0.1:${port}${path}` : null;
    });
    send = await connect(address);
    sessionId = await wait('the page', async () => {
      const { targetInfos } = await send('Target.getTargets');
      const page = targetInfos.find(({ type, url }) => type === 'page' && url.endsWith('/src/index.html'));
      return page ? (await send('Target.attachToTarget', { targetId: page.targetId, flatten: true })).sessionId : null;
    });
  })();
  // Whoever waits for something hears of it.
  connected.catch(() => {});

  return {
    evaluate,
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
    /** Ends the app as a person does, by force when it does not go. Gives its exit status, and what there is to say. */
    end: async () => {
      if (!ended) await Promise.race([end, send?.('Browser.close').then(() => end, () => end), sleep(send ? END_MS : 0)]);
      if (!ended) {
        app.kill('SIGKILL');
        await end;
      }
      return ended;
    },
  };
}
