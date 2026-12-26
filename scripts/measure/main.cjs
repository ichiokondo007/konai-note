// Opens large.md of the folder it is given in the real app, types in it and saves it, and prints how long each took
// (one line: `measured <JSON>`, in milliseconds). scripts/measure-large.mjs runs it.
const { app, BrowserWindow } = require('electron');

const TYPED = 10;
const SAVED = 5;

app.setPath('userData', process.env.KONAI_NOTE_PROFILE);
// The state of saving is read from the screen, in Japanese.
app.commandLine.appendSwitch('lang', 'ja');
require('../../out/main.cjs');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** What runs in the page. */
const PAGE = `(() => {
  const state = () => document.querySelector('.save-state').textContent;
  // A task queued in a frame's callback runs when that frame has been drawn.
  const drawn = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  const until = async (test) => { while (!test()) await new Promise((r) => setTimeout(r, 5)); };
  const freezes = [];
  new PerformanceObserver((list) => freezes.push(...list.getEntries())).observe({ type: 'longtask' });
  window.measure = {
    open: async () => {
      const start = performance.now();
      await window.__konaiNoteDebug.open('large.md');
      await drawn();
      return performance.now() - start;
    },
    /** Puts the cursor in a paragraph at the end. */
    prepare: async () => {
      await window.__konaiNoteDebug.type('x');
      document.querySelector('.content .ProseMirror').focus();
      await measure.saved();
    },
    saved: () => until(() => state() === '保存済み'),
    /** From the next key's press (its own time, so waiting for a busy page counts) to its letter on the screen. */
    nextKey: () => {
      const last = document.querySelector('.content .ProseMirror').lastElementChild;
      const before = last.textContent;
      window.typed = new Promise((resolve) => {
        window.addEventListener('keydown', async (e) => {
          await until(() => document.querySelector('.content .ProseMirror').lastElementChild.textContent !== before);
          await drawn();
          resolve(performance.now() - e.timeStamp);
        }, { capture: true, once: true });
      });
    },
    /** Ctrl+S, to 保存済み on the bar; and the longest time meanwhile in which the page could take no key. */
    save: async () => {
      if (state() !== '未保存') throw new Error('saved before it was asked for: ' + state());
      const start = performance.now();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
      await measure.saved();
      const time = performance.now() - start;
      await drawn();
      await new Promise((r) => setTimeout(r, 100));
      const during = freezes.filter((f) => f.startTime + f.duration > start && f.startTime < start + time);
      return { time, freeze: Math.max(0, ...during.map((f) => f.duration)) };
    },
  };
})()`;

function summary(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
  return { median, min: sorted[0], max: sorted.at(-1) };
}

app.whenReady().then(async () => {
  const win = BrowserWindow.getAllWindows()[0];
  win.setContentSize(1100, 700);
  const wc = win.webContents;
  wc.on('console-message', (e) => { if (e.level === 'error') console.error(e.message); });
  const js = (code) => wc.executeJavaScript(code);
  while (!await js('!!window.__konaiNoteDebug').catch(() => false)) await sleep(100);
  await js(`${PAGE}; 0`);
  const press = async () => {
    await js('measure.nextKey()');
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'a' });
    wc.sendInputEvent({ type: 'char', keyCode: 'a' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'a' });
    return js('window.typed');
  };
  const open = await js('measure.open()');
  await js('measure.prepare()');
  const type = [];
  for (let i = 0; i < TYPED; i++) {
    // The save that typing brings must not fall into the next key.
    await js('measure.saved()');
    await sleep(500);
    type.push(await press());
  }
  const saves = [];
  for (let i = 0; i < SAVED; i++) {
    await js('measure.saved()');
    await sleep(500);
    await press();
    saves.push(await js('measure.save()'));
  }
  console.log(`measured ${JSON.stringify({ open, type: summary(type), save: summary(saves.map((s) => s.time)), freeze: summary(saves.map((s) => s.freeze)), all: { type, saves } })}`);
  app.exit(0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
