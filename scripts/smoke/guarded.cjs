// The step open, the start `guarded`: what the page may not do, as a page would try that a stranger's note has taken
// over; and that copy and paste still work. See main.cjs.
const dgram = require('node:dgram');
const Module = require('node:module');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');
const electron = require('electron');
const { ownClipboard } = require('./desktop.cjs');
const { startsOf } = require('./draw.cjs');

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
exports.guarded = ({ check, dialog, expectSoon, message, press }) => async (debug, js, wc) => {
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

  // --- No way to the network. WebRTC passes neither the CSP nor the app's guard ---
  const heard = [];
  const udp = dgram.createSocket('udp4').on('message', () => heard.push('udp'));
  await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
  const tcp = net.createServer((socket) => { heard.push('tcp'); socket.destroy(); });
  await new Promise((resolve) => tcp.listen(0, '127.0.0.1', resolve));
  const gathered = await js(`(async () => {
    const all = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp.address().port}' }, { urls: 'turn:127.0.0.1:${tcp.address().port}?transport=tcp', username: 'a', credential: 'b' }] });
    all.createDataChannel('x');
    const over = new Promise((resolve) => all.addEventListener('icegatheringstatechange', () => { if (all.iceGatheringState === 'complete') resolve('complete'); }));
    await all.setLocalDescription(await all.createOffer());
    const state = await Promise.race([over, new Promise((resolve) => setTimeout(resolve, 10000, 'not complete'))]);
    all.close();
    return state;
  })()`);
  check('open:guarded:webrtc', gathered === 'complete' && heard.length === 0, `${gathered}, heard: ${heard}`);
  udp.close();
  tcp.close();
  // That no name is looked up for these is seen in the log of the network: open:6:asks-no-one.
  await js(`for (const rel of ['dns-prefetch', 'preconnect']) document.head.append(Object.assign(document.createElement('link'), { rel, href: 'https://' + rel + '.test/' }))`);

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
      openWithOs: [[], [1]], revealInFolder: [[], [1]], fetchImage: [[], [1]], showing: [[], [1], [{}]], relativePath: [[], [1]],
      redraw: [[], [1], [['asset/konai/a.konai']]], copyPicture: [[], [1], [['asset/a.png']]], copiedPicture: [[], [1], [null], [['<img>']]],
      konaiDraw: [[], [1], [null], ['true']], newDrawing: [[], [1], [['a']]], openDrawing: [[], [1], [null], [['asset/konai/a.konai']]],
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
  check('open:guarded:types:all', wrong.not.join() === 'chooseKonaiDraw,drawings,follow,onChanged,onDrawFailed,onDrawings,onFlush,onFollowLost,onLooking,onMenu,onNotOpened,openPicked,opened,pathOf,pickFolder,saveSettings,settings,stopWaiting', String(wrong.not));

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
  // Nothing but a drawing in asset/konai/ gets to konai-draw, and a new one is only made there.
  const drawn = await js(`(async () => {
    const said = {};
    for (const path of ['run.sh', 'a.md', 'asset/konai/gone.konai', 'asset/konai/../../run.sh', '../x.konai', '']) said['open ' + path] = await konaiNote.openDrawing(path).then(String, () => 'refused');
    for (const name of ['', '../x', 'a/b', 'CON', 'x.', 'a\\nb']) said['new ' + name] = await konaiNote.newDrawing(name).then(String, () => 'refused');
    return Object.entries(said).filter(([, answer]) => answer !== 'refused');
  })()`);
  check('open:guarded:drawings', drawn.length === 0 && startsOf(process.env.FAKE_DRAW_LOG).length === 0 && fs.readdirSync(dir, { recursive: true }).sort().join() === before.join(), JSON.stringify(drawn));
  const allowed = await js(`(async () => {
    const bytes = new TextEncoder().encode('x');
    return [await konaiNote.write('a.md', 'one two\\n'), await konaiNote.writeBytes('gone/b.md', bytes), await konaiNote.createFile('c.md', bytes), await konaiNote.createFile('asset/p.png', bytes), await konaiNote.create('d.md', false), await konaiNote.create('any.folder', true)];
  })()`);
  check('open:guarded:writes:normal', JSON.stringify(allowed) === '[null,null,true,true,null,null]' && ['gone/b.md', 'c.md', 'asset/p.png', 'd.md', 'any.folder'].every((rel) => fs.existsSync(at(rel))), JSON.stringify(allowed));

  // --- What only the person decides: the question is the main process's, whatever the page does ---
  const asked = [];
  const { showMessageBox } = dialog;
  let answer = 1;
  dialog.showMessageBox = async (...args) => { asked.push(args.at(-1).message); return { response: answer }; };
  const { KONAI_NOTE_CONFIRM } = process.env;
  delete process.env.KONAI_NOTE_CONFIRM;
  const call = (code) => js(`konaiNote.${code}.then(String, (e) => 'refused')`);
  /** What the call gives, and what was asked meanwhile. */
  const calls = async (name, code, want) => {
    const got = [await call(code), ...asked.splice(0)];
    check(`open:guarded:${name}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  };
  // This start has the language of the computer.
  const japanese = await js(`document.documentElement.lang`) === 'ja';
  const RENAMES = (from, to) => (japanese ? `「${from}」の名前を「${to}」に変えますか？ 拡張子が変わると、開くアプリや、ファイルの働き方が変わります。`
    : `Rename “${from}” to “${to}”? With another extension, the file opens in another app, or works in another way.`);
  const TRASH = (name) => (japanese ? `「${name}」をごみ箱に移しますか？` : `Move “${name}” to the trash?`);
  for (const [from, to] of [['a.md', 'new.sh'], ['a.md', 'package.json'], ['a.md', 'Makefile'], ['run.sh', 'run.md']]) await calls(`rename:no:${to}`, `rename('${from}', '${to}')`, ['false', RENAMES(from, to)]);
  check('open:guarded:rename:no:disk', disk('a.md') === 'one two\n' && disk('run.sh') === 'old' && !['new.sh', 'package.json', 'Makefile', 'run.md'].some((rel) => fs.existsSync(at(rel))), String(fs.readdirSync(dir)));
  await calls('trash:no', `trash('a.md')`, ['false', TRASH('a.md')]);
  check('open:guarded:trash:no:disk', fs.existsSync(at('a.md')), 'it is gone');
  await calls('rename:silent', `rename('c.md', 'gone/C2.MD')`, ['true']);
  await calls('rename:silent:folder', `rename('any.folder', 'other')`, ['true']);
  for (const to of ['.git', 'other/.git', 'gone/.GIT/config']) await calls(`rename:git:${to}`, `rename('${to.endsWith('config') ? 'a.md' : 'other'}', '${to}')`, ['refused']);
  // Names that would hide what is asked.
  await calls('rename:lines', `rename('a.md', ${JSON.stringify('b.txt?\n\nPress Rename to go on.\n\n\n.sh')})`, ['refused']);
  await calls('rename:direction', `rename('a.md', ${JSON.stringify('note\u202Etxt.sh')})`, ['false', RENAMES('a.md', 'note<U+202E>txt.sh')]);
  await calls('rename:spaces', `rename('a.md', 'ok.txt' + ' '.repeat(200) + '.sh')`, ['false', RENAMES('a.md', 'ok.txt<␣×200>.sh')]);
  const odd = 'old\u202Etxt.md';
  fs.writeFileSync(at(odd), 'odd');
  await calls('trash:direction', `trash(${JSON.stringify(odd)})`, ['false', TRASH('old<U+202E>txt.md')]);
  // Another file is put there while the person is asked, and they say yes.
  const asking = dialog.showMessageBox;
  dialog.showMessageBox = async (...args) => {
    await asking(...args);
    fs.renameSync(at(odd), at('away.md'));
    fs.writeFileSync(at(odd), 'another');
    return { response: 0 };
  };
  await calls('trash:swapped', `trash(${JSON.stringify(odd)})`, ['refused', TRASH('old<U+202E>txt.md')]);
  check('open:guarded:trash:swapped:disk', disk(odd) === 'another' && disk('away.md') === 'odd', String(fs.readdirSync(dir)));
  dialog.showMessageBox = asking;
  // The question of the list, by hand: with "no" the name stays in the input, to be put right.
  await debug('open', 'a.md');
  await js(`document.querySelector('.content .ProseMirror').id = 'same-note'; 0`);
  await debug('treeAction', 'rename', 'a.md', 'a.txt');
  await expectSoon('open:guarded:rename:input', async () => [asked, await js(`[document.querySelector('.tree .edit input')?.value, document.querySelector('.tree .edit .reason')?.textContent, !!document.querySelector('#same-note'), document.querySelector('.content').inert]`)], [[RENAMES('a.md', 'a.txt')], ['a.txt', '', true, false]], 1);
  answer = 0;
  asked.length = 0;
  await debug('treeAction', 'rename', 'a.md', 'a.txt');
  await expectSoon('open:guarded:rename:yes', async () => [asked, fs.existsSync(at('a.md')), disk('a.txt'), (await debug('state')).file], [[RENAMES('a.md', 'a.txt')], false, 'one two\n', 'a.txt'], 1);
  dialog.showMessageBox = showMessageBox;
  process.env.KONAI_NOTE_CONFIRM = KONAI_NOTE_CONFIRM;

  // --- A note that cannot be saved where it is: said when it opens ---
  if (fs.existsSync(at('linked.md'))) {
    await debug('open', 'linked.md');
    await expectSoon('open:guarded:not-savable', message, japanese ? 'このノートはここに保存できません（読み取り専用か、ノートではないファイルへのリンクです）' : 'This note cannot be saved here (it is read-only, or a link to a file that is no note)');
  }

  // --- Copy, cut and paste ---
  if (!ownClipboard) return;
  const { clipboard } = electron;
  await debug('open', 'code.md');
  const has = (name, text) => expectSoon(`open:guarded:${name}`, () => clipboard.readText(), text);
  const select = (selector) => js(`(() => { const at = document.querySelector('${selector}'); at.closest('[contenteditable="true"]').focus(); getSelection().selectAllChildren(at); })()`);
  // The copy button of a code block, which Crepe has made.
  await expectSoon('open:guarded:code-block', () => js(`!!document.querySelector('.content .copy-button')`), true);
  await pressed(`document.querySelector('.content .copy-button').click()`);
  await has('code-block:copy', 'const x = 1;');
  // The one that comes over a link under the mouse, while the note has the keyboard.
  const over = (selector) => js(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  wc.sendInputEvent({ type: 'mouseMove', ...await over('.content .ProseMirror a') });
  await expectSoon('open:guarded:link', () => js(`document.querySelector('.milkdown-link-preview[data-show="true"] .link-display')?.textContent`), 'https://example.com/a');
  const button = await over('.milkdown-link-preview .link-icon');
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...button, ...(type !== 'mouseMove' && { button: 'left', clickCount: 1 }) });
  await has('link:copy', 'https://example.com/a');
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
    await expectSoon(`open:guarded:${name}:selected`, () => debug('selected'), 'words');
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
