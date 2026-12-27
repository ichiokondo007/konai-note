// The step open, the start `guarded`: what the page may not do, as a page would try that a stranger's note has taken
// over; and that copy and paste still work. See main.cjs.
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const electron = require('electron');

/**
 * To be called before the app is loaded. The app's preload runs in the main frame only, so that a frame in the page has
 * nothing to call with. Here it has, to see that the main process refuses the frame as well.
 */
exports.framesCanCall = () => {
  class BrowserWindow extends electron.BrowserWindow {
    constructor(options) {
      super({ ...options, webPreferences: { ...options.webPreferences, nodeIntegrationInSubFrames: true } });
    }
  }
  const given = new Proxy(electron, { get: (all, name) => (name === 'BrowserWindow' ? BrowserWindow : all[name]) });
  const load = Module._load;
  Module._load = (name, ...rest) => (name === 'electron' ? given : load(name, ...rest));
};

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.guarded = ({ check, expectSoon, press, sleep }) => async (debug, js, wc) => {
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'guarded');
  const at = (rel) => path.join(dir, ...rel.split('/'));
  const disk = (rel) => fs.readFileSync(at(rel), 'utf8');
  /** As a press of the person: some requests are only made after one. */
  const pressed = (code) => wc.executeJavaScript(code, true);

  // --- Permissions ---
  const state = (name) => js(`navigator.permissions.query({ name: '${name}' }).then((s) => s.state, (e) => String(e))`);
  await expectSoon('open:guarded:permission:clipboard-write', () => state('clipboard-write'), 'granted');
  for (const name of ['clipboard-read', 'camera', 'microphone', 'geolocation', 'notifications', 'midi', 'local-fonts', 'persistent-storage']) {
    await expectSoon(`open:guarded:permission:${name}`, () => state(name), 'denied');
  }
  for (const [name, code] of Object.entries({
    notifications: `Notification.requestPermission()`,
    geolocation: `new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve('given'), (e) => resolve(e.code === e.PERMISSION_DENIED ? 'denied' : e.message)))`,
    'clipboard-read': `navigator.clipboard.readText().then(() => 'given', (e) => (e.name === 'NotAllowedError' ? 'denied' : String(e)))`,
    // Electron leaves the page without an answer to this one.
    fullscreen: `Promise.race([document.documentElement.requestFullscreen(), new Promise((resolve) => setTimeout(resolve, 1000))]).then(() => (document.fullscreenElement ? 'given' : 'denied'), () => 'denied')`,
  })) await expectSoon(`open:guarded:asked:${name}`, () => pressed(code), 'denied');
  const downloads = [];
  const onDownload = (e) => downloads.push(e.defaultPrevented);
  wc.session.on('will-download', onDownload);
  await pressed(`(() => { const a = document.createElement('a'); a.download = 'run.sh'; a.href = URL.createObjectURL(new Blob(['x'])); a.click(); })()`);
  await expectSoon('open:guarded:download', () => downloads, [true]);
  wc.session.removeListener('will-download', onDownload);

  // --- Who asks ---
  // What this process says of the refused calls.
  const refused = [];
  const say = console.error;
  console.error = (...args) => { if (/^refused: /.test(args[0])) refused.push(args[0]); else say(...args); };
  const list = `konaiNote.list('').then(() => 'answered', (e) => e.message.replace(/.*Error: /, ''))`;
  await js(`new Promise((resolve) => { const frame = document.createElement('iframe'); frame.id = 'stranger'; frame.onload = resolve; frame.srcdoc = '<p>x</p>'; document.body.append(frame); })`);
  const frame = wc.mainFrame.frames[0];
  await expectSoon('open:guarded:frame', async () => [await frame.executeJavaScript(list), refused.splice(0).map((line) => line.replace(/: about:srcdoc$/, ''))], ['refused', ['refused: list, from a frame in the page']], 1);
  await js(`document.querySelector('#stranger').remove()`);
  // Another window: with the very same preload, on the very same page, and then on another one.
  const other = new electron.BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, '..', '..', 'out', 'preload.cjs'), sandbox: true, contextIsolation: true } });
  for (const [name, url] of [['window', wc.getURL()], ['blank', 'about:blank']]) {
    await other.loadURL(url);
    refused.length = 0;
    await expectSoon(`open:guarded:${name}`, async () => [await other.webContents.executeJavaScript(list), refused.includes('refused: list, not from the window of the app')], ['refused', true], 1);
  }
  other.destroy();
  console.error = say;
  await expectSoon('open:guarded:page', () => js(list), 'answered');
  // An address with a place in the page is still the page.
  await js(`location.hash = 'x'`);
  await expectSoon('open:guarded:page:place', () => js(list), 'answered');

  // --- What is asked: only what is of the right type ---
  const wrong = await js(`(async () => {
    const one = new Uint8Array(1);
    const calls = {
      list: [[], [1], [null], [['']], [{}]], read: [[], [1], ['a.md', '5'], ['a.md', null]],
      write: [['a.md'], ['a.md', 1], [1, 'x'], ['a.md', one], [['a.md'], 'x']], writeBytes: [['a.md', 'x'], ['a.md', [1]], ['a.md', new ArrayBuffer(1)], [1, one]],
      createFile: [['new.md', 'x'], ['new.md'], [null, one]], writableDir: [[], [1]], copyText: [[], [1]], create: [['new.md'], ['new.md', 1], ['new.md', 'yes'], [1, true]],
      rename: [['a.md'], ['a.md', 1], [1, 'b.md']], trash: [[], [1], [['a.md']]], confirm: [[], ['x'], ['x', 1]],
      openWithOs: [[], [1]], revealInFolder: [[], [1]], fetchImage: [[], [1]], relativePath: [[], [1]],
    };
    const answered = [];
    for (const [name, all] of Object.entries(calls)) for (const args of all) {
      const said = await konaiNote[name](...args).then(() => 'answered', (e) => e.message);
      if (!/TypeError: (a string|a boolean|a number|bytes) (is|are) expected/.test(said)) answered.push([name, JSON.stringify(args), said]);
    }
    return { answered, not: Object.keys(konaiNote).filter((name) => !(name in calls)).sort() };
  })()`);
  check('open:guarded:types', wrong.answered.length === 0, JSON.stringify(wrong.answered));
  // These take nothing, or a function of the page; saveSettings takes what is right of whatever comes (the step settings).
  check('open:guarded:types:all', wrong.not.join() === 'follow,onChanged,onFlush,onFollowLost,onMenu,openPicked,opened,pathOf,pickFolder,saveSettings,settings', String(wrong.not));

  // --- What is written: notes, and pictures in asset/ ---
  const before = fs.readdirSync(dir, { recursive: true }).sort();
  const writes = await js(`(async () => {
    const bytes = new TextEncoder().encode('#!/bin/sh');
    const said = {};
    for (const path of ['run.sh', 'new.sh', 'package.json', 'pic.png', 'docs/pic.png', 'asset/new.sh', 'asset/deep/pic.png', 'asset/../pic.png', '../x.md', '.git/x.md', ...${JSON.stringify(fs.existsSync(at('linked.md')) ? ['linked.md'] : [])}]) {
      for (const [name, ...args] of [['write', '#!/bin/sh'], ['writeBytes', bytes], ['createFile', bytes], ['create', false]]) {
        said[name + ' ' + path] = await konaiNote[name](path, ...args).then((given) => 'done: ' + given, () => 'refused');
      }
    }
    return Object.entries(said).filter(([, answer]) => answer !== 'refused');
  })()`);
  check('open:guarded:writes', writes.length === 0, JSON.stringify(writes));
  check('open:guarded:writes:disk', disk('run.sh') === 'old' && fs.readdirSync(dir, { recursive: true }).sort().join() === before.join(), String(fs.readdirSync(dir, { recursive: true })));
  const allowed = await js(`(async () => {
    const bytes = new TextEncoder().encode('x');
    return [await konaiNote.write('a.md', 'one two\\n'), await konaiNote.writeBytes('gone/b.md', bytes), await konaiNote.createFile('c.md', bytes), await konaiNote.createFile('asset/p.png', bytes), await konaiNote.create('d.md', false), await konaiNote.create('any.folder', true)];
  })()`);
  check('open:guarded:writes:normal', JSON.stringify(allowed) === '[null,null,true,true,null,null]' && ['gone/b.md', 'c.md', 'asset/p.png', 'd.md', 'any.folder'].every((rel) => fs.existsSync(at(rel))), JSON.stringify(allowed));

  // --- Copy, cut and paste. Elsewhere it would be the person's own clipboard. ---
  if (process.platform !== 'linux') return;
  const { clipboard } = electron;
  await debug('open', 'code.md');
  const has = (name, text) => expectSoon(`open:guarded:${name}`, () => clipboard.readText(), text);
  const select = (selector) => js(`(() => { const at = document.querySelector('${selector}'); at.closest('[contenteditable="true"]').focus(); getSelection().selectAllChildren(at); })()`);
  // The copy button of a code block, which Crepe has made.
  await expectSoon('open:guarded:code-block', () => js(`!!document.querySelector('.content .copy-button')`), true);
  await pressed(`document.querySelector('.content .copy-button').click()`);
  await has('code-block:copy', 'const x = 1;');
  const itemOf = (role) => electron.Menu.getApplicationMenu().items.flatMap(({ submenu }) => submenu.items).find((item) => item.role === role);
  const PARAGRAPH = '.content .ProseMirror > p';
  for (const [name, copy, cut, paste] of [
    ['key', ...['C', 'X', 'V'].map((key) => () => press(wc, key, ['control']))],
    ['menu', ...['copy', 'cut', 'paste'].map((role) => () => itemOf(role).click(undefined, electron.BrowserWindow.fromWebContents(wc), wc))],
    // The items of the right button are these roles as well (textMenu.ts).
    ['role', ...['copy', 'cut', 'paste'].map((role) => () => wc[role]())],
  ]) {
    await clipboard.writeText('-');
    await select(PARAGRAPH);
    await sleep(200);
    copy();
    await has(`${name}:copy`, 'words');
    await clipboard.writeText('-');
    cut();
    await has(`${name}:cut`, 'words');
    await expectSoon(`open:guarded:${name}:cut:gone`, () => js(`document.querySelector('${PARAGRAPH}').textContent`), '');
    paste();
    await expectSoon(`open:guarded:${name}:paste`, () => js(`document.querySelector('${PARAGRAPH}').textContent`), 'words');
  }
};
