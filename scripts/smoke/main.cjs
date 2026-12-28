// Smoke test: starts the real app with a throwaway profile, drives its page and checks the result. `npm run smoke` runs it.
//   KONAI_NOTE_STEP=roundtrip  the Markdown of tests/fixtures/roundtrip/, opened and written back
//   KONAI_NOTE_STEP=open       the window: the file list, and what is shown for each kind of file
//   KONAI_NOTE_STEP=files      new note, new folder, rename and delete in the file list
//   KONAI_NOTE_STEP=save       saving by itself and with Ctrl+S, and before the note or the window goes away
//   KONAI_NOTE_STEP=outside    changes made outside the app: the note and the file list follow them
//   KONAI_NOTE_STEP=images     pictures: shown, pasted, dropped, copied, and from outside when pressed
//   KONAI_NOTE_STEP=view       the three views of a note, and find in the note
//   KONAI_NOTE_STEP=daily      the window's place and title, the width of the list, find in a file that is no note
//   KONAI_NOTE_STEP=draw       the pictures of drawings, made by a stand-in for konai-draw (KONAI_NOTE_DRAW), in a note
//                              and as the cards of a folder
//   KONAI_NOTE_STEP=settings   language, theme, size and what else is kept; the `/` menu, tables, undo
// KONAI_NOTE_SHOTS=<folder> also saves pictures of the window there, to look at.
// KONAI_NOTE_TRASH=<folder> takes the place of the OS's trash.
// KONAI_NOTE_RUN is which start of the step this is (from 0); scripts/run-smoke.mjs has the files and arguments of each.
const { spawnSync } = require('node:child_process');
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, session, shell } = require('electron');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { changingView } = require('./changingView.cjs');
const { failedSave } = require('./failedSave.cjs');
const { latePicture, latePictureAtTheEnd } = require('./latePicture.cjs');
const { daily } = require('./daily.cjs');
const { inTheBin, ownClipboard, realBin } = require('./desktop.cjs');
const { cardsFollow, cardsShown } = require('./cards.cjs');
const { draw, drawing, drawInNote, drawWithout } = require('./draw.cjs');
const { pictureInPanes } = require('./pictureInPanes.cjs');
const { windowChecks } = require('./window.cjs');
const { drags } = require('./drags.cjs');
const { copying } = require('./copying.cjs');
const { framesCanCall, guarded } = require('./guarded.cjs');

const step = process.env.KONAI_NOTE_STEP;
const profile = process.env.KONAI_NOTE_PROFILE;
if (!profile) throw new Error('KONAI_NOTE_PROFILE is required');
// The one that may be on this computer is never started.
if (!process.env.KONAI_NOTE_DRAW) throw new Error('KONAI_NOTE_DRAW is required');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
// The texts checked are the Japanese ones, whatever this computer's language is.
app.commandLine.appendSwitch('lang', 'ja');
// What the main process answers the page with, by name: a check may put its own answer in for a while.
const answers = {};
/** The settings the page has sent, while they are being written. */
const settingsOnTheWay = new Set();
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (name, answer) => {
  answers[name] = answer;
  handle(name, async (...args) => {
    const answered = answers[name](...args);
    if (name === 'saveSettings') {
      settingsOnTheWay.add(answered);
      answered.catch(() => undefined).then(() => settingsOnTheWay.delete(answered));
    }
    const given = await answered;
    if (name === 'list') wasSaid.lists++;
    return given;
  });
};
/** How the pictures of the project are given to the page: a check may hold one back. */
const pictures = { answer: (request, real) => real(request) };
const handleScheme = protocol.handle.bind(protocol);
protocol.handle = (scheme, real) => handleScheme(scheme, (request) => pictures.answer(request, real));
if (process.env.KONAI_NOTE_TRASH) {
  shell.trashItem = async (file) => {
    fs.mkdirSync(process.env.KONAI_NOTE_TRASH, { recursive: true });
    fs.renameSync(file, path.join(fs.mkdtempSync(path.join(process.env.KONAI_NOTE_TRASH, 'item-')), path.basename(file)));
  };
}
// Nothing is started or shown on the desktop: what the OS would be given is kept here.
const given = { opened: [], shown: [] };
shell.openPath = async (file) => { given.opened.push(file); return ''; };
shell.showItemInFolder = (file) => { given.shown.push(file); };
// Only the steps about it hear of changed files: in the others a notice could come at any moment, or not at all.
/** The stand-ins for the watchers of the opened folders, the last one last. */
const watchers = [];
/** What there was when the last watcher started, and what is done right then: no notice comes of that. */
let atWatch = null;
let whileWatchStarts = () => {};
const wasSaid = { lists: 0 };
if (step !== 'outside' && step !== 'draw') {
  fs.watch = (_dir, ...rest) => {
    // On Linux there is one for each folder in it, too, as long as its own is there: no notice comes of those.
    if (watchers.length > 0 && !watchers.at(-1).closed) return Object.assign(new EventEmitter(), { close: () => {} });
    atWatch = { windows: BrowserWindow.getAllWindows().length, time: Date.now(), ...wasSaid };
    whileWatchStarts();
    const watcher = Object.assign(new EventEmitter(), { closed: false, close: () => { watcher.closed = true; } });
    watcher.on('change', rest.at(-1));
    watchers.push(watcher);
    return watcher;
  };
}
// The internet is not there: no name is found but one, which is this computer. A server of the step images is behind
// it, so that net.fetch and all of the app's own checks are the real ones.
app.commandLine.appendSwitch('host-resolver-rules', 'MAP pictures.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
app.commandLine.appendSwitch('no-proxy-server');
/** Every request for something that is not in the app: who asked, and what for. The app's own guard still decides. All
    that went to the network is in the netLog as well (scripts/netLog.mjs), also what does not come through here. */
const requests = [];
const isOutside = (url) => /^(https?|wss?|ftp):/.test(url);
app.on('session-created', ({ webRequest }) => {
  const onBeforeRequest = webRequest.onBeforeRequest.bind(webRequest);
  webRequest.onBeforeRequest = (guard) => onBeforeRequest((details, answer) => {
    if (isOutside(details.url)) requests.push({ url: details.url, page: details.webContentsId !== undefined });
    guard(details, answer);
  });
});
if (step === 'open' && process.env.KONAI_NOTE_RUN === '4') {
  // As the portable Windows app is started: in the folder of its program, wherever the command was typed.
  process.env.PORTABLE_EXECUTABLE_FILE = process.execPath;
  process.chdir(path.dirname(process.execPath));
}
/** Changes the folder docs of the step open, as another program would; gives what takes that back. */
const changeDocs = () => {
  const docs = path.join(process.env.KONAI_NOTE_TEMP, 'open', 'docs');
  fs.writeFileSync(path.join(docs, 'late.md'), '');
  fs.writeFileSync(path.join(docs, 'api.md'), '# Late\n');
  return () => {
    fs.rmSync(path.join(docs, 'late.md'));
    fs.writeFileSync(path.join(docs, 'api.md'), '# API\n');
  };
};
// Before the app asks it what it is: that is remembered.
if (step === 'draw' && process.env.KONAI_NOTE_RUN === '2') process.env.FAKE_DRAW = 'silent';
let takeBack = () => {};
if (step === 'open' && process.env.KONAI_NOTE_RUN === '1') whileWatchStarts = () => { takeBack = changeDocs(); };
if (step === 'open' && process.env.KONAI_NOTE_RUN === '6') framesCanCall();
const appWindow = new Promise((resolve) => { app.once('browser-window-created', (_e, win) => resolve(win)); });
require('../../out/main.cjs');

const root = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
/** The name of the last check. */
let checked = 'the start';
const check = (name, ok, reason) => {
  console.log(ok ? `ok ${name}` : `FAIL ${name} — ${reason}`);
  if (!ok) failures++;
  checked = name;
};

// Where to type in each file: in an ordinary paragraph, and in what the file is about. The block typed in is the
// outermost Markdown block (a whole list, table, quote or code block). It is the run of non-blank lines round the
// anchor; where it is not, the table says its first and last line.
const ANCHORS = {
  'ai-doc': ['JSON Schema で検査し', '送信元ごとに数える'],
  'table-aligned': ['そろえた表の前', '日本語の名前'],
  'nested-list': [
    '段落をはさみ',
    { anchor: '準備をする', first: '1. 準備をする', last: '3. 確かめる' },
    { anchor: '4 つ空白の項目', first: '* 4 つ空白の項目', last: '* 最後の項目' },
  ],
  'task-list': ['来週の分', 'テストを書く'],
  code: ['言語なしの囲み', 'let inner', { anchor: 'total', first: '    $ ls -la', last: '    total 0' }],
  'links-images': ['参照のリンク', '脚注のある文'],
  html: ['コメントの後ろの段落', '折りたたみの中の段落'],
  japanese: ['絵文字は', '全角のコロン'],
  escapes: ['最後の段落', '番号ではない'],
  'quote-rule': ['星の線の前', '引用の中のリスト'],
  spacing: [
    '空行が 3 行あと',
    { anchor: '空行なしの段落', first: '空行なしの段落です。', last: '空行なしの段落です。' },
    { anchor: '空行なしのリスト', first: '- 空行なしのリスト', last: '- 2 つ目' },
  ],
  'no-trailing-newline': ['途中の段落', '改行がありません'],
};

/** Where text is in body; it must be there exactly once. */
function placeOf(body, text) {
  const at = body.indexOf(text);
  if (at < 0 || body.indexOf(text, at + 1) >= 0) throw new Error(`${JSON.stringify(text)} must be in the file exactly once`);
  return at;
}

/** body cut round the block of a place in the table. */
function cut(body, { anchor, first, last }) {
  const at = placeOf(body, anchor);
  if (first) {
    // Whole lines, so that `first` and `last` cannot stand for less than the table shows.
    const lines = `\n${body}\n`;
    const start = placeOf(lines, `\n${first}\n`);
    const end = placeOf(lines, `\n${last}\n`) + last.length;
    if (at < start || at >= end) throw new Error(`${anchor} is not between its first and last line`);
    return { before: body.slice(0, start), block: body.slice(start, end), after: body.slice(end) };
  }
  for (const run of body.matchAll(/[^\n]*\S[^\n]*(?:\n[^\n]*\S[^\n]*)*/g)) {
    const end = run.index + run[0].length;
    if (at < end) return { before: body.slice(0, run.index), block: run[0], after: body.slice(end) };
  }
  throw new Error('unreachable');
}

/**
 * Whether r is body with `typed` (the anchor and what was typed after it) in its block, and nothing changed outside
 * it. The blank lines next to the block may change in number; the rest of the file, its last line ending included,
 * may not. The block may be written another way, but every word of it must still be there.
 */
function onlyBlockChanged(body, { before, block, after }, anchor, typed, r) {
  const head = before.replace(/(?:\n[ \t]*)+$/, '');
  const tail = /[^ \t\n]/.test(after) ? after.replace(/^(?:[ \t]*\n)+/, '') : after;
  if (r === body || r.length < head.length + tail.length || !r.startsWith(head) || !r.endsWith(tail)) return false;
  const middle = r.slice(head.length, r.length - tail.length);
  const words = block.replace(anchor, typed).match(/[\p{L}\p{N}]+/gu);
  if (!middle.includes(typed) || !words.every((word) => middle.includes(word))) return false;
  return (head === '' || middle.startsWith('\n')) && (tail === '' || tail === after || middle.endsWith('\n'));
}

/** Where two texts part, and 200 characters of each from there. */
function difference(expected, actual) {
  let at = 0;
  while (at < expected.length && expected[at] === actual[at]) at++;
  const line = expected.slice(0, at).split('\n').length;
  return `line ${line}: expected ${JSON.stringify(expected.slice(at, at + 200))}, got ${JSON.stringify(actual.slice(at, at + 200))}`;
}

/** A body, where an X is typed, and what the body is then. */
const EMPTY = {
  'line': ['a\n\n<br />\n\nb\n\n<br>\n\nc\\-d\n', 'a', 'aX\n\n<br />\n\nb\n\n<br>\n\nc\\-d\n'],
  'line:before': ['a\n\n<br />\n\nb\n', 'b', 'a\n\n<br />\n\nbX\n'],
  'line:first': ['<br />\n\na\n\nb\\-c\n', 'a', '<br />\n\naX\n\nb\\-c\n'],
  'line:last': ['a\n\nb\\-c\n\n<br />\n', 'a', 'aX\n\nb\\-c\n\n<br />\n'],
  'space': ['a\n\n&#x20;\n\nb\\-c\n', 'a', 'aX\n\n&#x20;\n\nb\\-c\n'],
  'space:no-break': ['a\n\n&nbsp;\n\nb\\-c\n', 'a', 'aX\n\n&nbsp;\n\nb\\-c\n'],
  'space:full-width': ['a\n\n\u3000\n\nb\\-c\n', 'a', 'aX\n\n\u3000\n\nb\\-c\n'],
  'space:bold': ['a\n\n*&#x20;*\n\n[&#x20;](x)\n\n` `\n\nb\\-c\n', 'a', 'aX\n\n*&#x20;*\n\n[&#x20;](x)\n\n` `\n\nb\\-c\n'],
  'item': ['- one\n-\n- two\n', 'one', '- oneX\n- <br />\n- two\n'],
  'item:only': ['-\n\nb\n', 'b', '-\n\nbX\n'],
  'item:task': ['- [ ] one\n- [ ] <br />\n', 'one', '- [ ] oneX\n- [ ] <br />\n'],
  'item:rule': ['- one\n- ***\n', 'one', '- oneX\n- ***\n'],
  'item:line': ['- one\n\n  <br />\n\n  more\n', 'one', '- oneX\n\n  <br />\n\n  more\n'],
  'cell': ['| a | b |\n| - | - |\n| x |   |\n', 'x', '| a  | b |\n| -- | - |\n| xX |   |\n'],
  'quote': ['> one\n>\n> <br />\n>\n> two\n', 'one', '> oneX\n>\n> <br />\n>\n> two\n'],
};

async function roundtrip(debug) {
  const dir = path.join(root, 'tests', 'fixtures', 'roundtrip');
  const names = fs.readdirSync(dir).map((file) => path.basename(file, '.md')).sort();
  const listed = Object.keys(ANCHORS).sort();
  if (names.join() !== listed.join()) throw new Error(`the files (${names}) are not those of the table (${listed})`);
  for (const [name, anchors] of Object.entries(ANCHORS)) {
    const body = fs.readFileSync(path.join(dir, `${name}.md`), 'utf8');
    const same = await debug('roundTrip', body);
    check(`roundtrip:${name}:same`, same === body, difference(body, same));

    const reasons = [];
    for (const entry of anchors) {
      const place = typeof entry === 'string' ? { anchor: entry } : entry;
      const { anchor } = place;
      const r = await debug('typeAfter', body, anchor, 'X');
      if (onlyBlockChanged(body, cut(body, place), anchor, `${anchor}X`, r)) continue;
      reasons.push(`after ${anchor}: ${r === body ? 'nothing changed' : difference(body.replace(anchor, `${anchor}X`), r)}`);
    }
    check(`roundtrip:${name}:block`, reasons.length === 0, reasons.join(' / '));
  }
  // Paragraphs with nothing in them that are in the file, and the empty ones of lists, tables and quotes.
  for (const [name, [body, anchor, wanted]] of Object.entries(EMPTY)) {
    const [same, r] = [await debug('roundTrip', body), await debug('typeAfter', body, anchor, 'X')];
    check(`roundtrip:empty:${name}`, same === body && r === wanted, JSON.stringify([same, r]));
  }
}

/**
 * Waits until what `get` gives passes `test` (5 s at most, by default), and gives the last one. When `get` throws,
 * something it reads is not there yet (a file is being put in its place); the last time, it is thrown. A mistake in the
 * check itself is thrown at once. This is for what throws in this process only: what throws in the page is an error in
 * its console as well, and fails the run in any case. So what runs there must not throw for what is not there yet.
 */
async function until(get, test, tries = 50) {
  for (let i = 0; ; i++) {
    try {
      const value = await get();
      if (i >= tries || test(value)) return value;
    } catch (err) {
      if (i >= tries || err instanceof ReferenceError || err instanceof SyntaxError) throw err;
    }
    await sleep(100);
  }
}

/** `expected` against what `get` gives, once it is so or the time is up. What `get` threw before is said when it fails. */
async function expectSoon(name, get, expected, tries) {
  const want = JSON.stringify(expected);
  let thrown = '';
  const got = await until(async () => {
    try {
      return JSON.stringify(await get());
    } catch (err) {
      thrown = ` (thrown while waiting: ${err})`;
      throw err;
    }
  }, (v) => v === want, tries);
  check(name, got === want, `expected ${want}, got ${got}${thrown}`);
}

function press(wc, keyCode, modifiers = []) {
  wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
}

/** Saves a picture of the window, when pictures are asked for. */
async function shot(wc, name) {
  const dir = process.env.KONAI_NOTE_SHOTS;
  if (!dir) return;
  await sleep(300);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.png`), (await wc.capturePage()).toPNG());
}

/** Presses the middle of an element with the mouse, and holds the button for a while. */
async function click(wc, selector, button = 'left', hold = 0) {
  const { x, y } = await wc.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1 });
  await sleep(hold);
  wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1 });
}

/**
 * CodeMirror says this when it needs more than 6 rounds to find out what is on the screen, as after a far jump in a long
 * text: it guesses the heights of the lines it has not drawn, and scrolls when it knows better. Then it stops, and has
 * nothing scheduled: another round comes at the next frame only when it scrolled in this one, and otherwise not before
 * something else happens. So this is let go only when the editors on the page are seen to come to rest after it.
 */
const LOOP = 'Measure loop restarted more than 5 times';
/**
 * Notes in the page what comes of each LOOP. `at rest`: from one frame to the next, twice, nothing was scrolled, no other
 * LOOP came, all that is on the screen was drawn, and the cursor was in its line. `gone`: the editors were closed before,
 * and had said it only once since they were last at rest. Anything else is what was wrong after 120 frames (not after a
 * time: the page may stand still for long). CodeMirror does not say which editor it was, so all that are there are watched.
 * One that says it slower, every third frame or less often, does come to rest between: the count in the log shows that.
 * A cursor whose line is off the screen is not looked at: that it can be gone to is what sourceAtRest checks.
 */
const WATCH_LOOPS = `(() => {
  const ends = window.__loops = [];
  /** How often each editor may have said it since it was last at rest. */
  const said = new WeakMap();
  const scrollers = (editor) => [editor.querySelector('.cm-scroller'), editor.closest('.note-scroll')].filter(Boolean);
  const place = (editor) => scrollers(editor).map((e) => e.scrollTop + '/' + e.scrollHeight).join();
  const wrong = (editor) => {
    // The scroller of a code block in the preview is as tall as the block: what is seen of it ends with the note's.
    const boxes = scrollers(editor).map((e) => e.getBoundingClientRect());
    const [top, bottom] = [Math.max(0, ...boxes.map((r) => r.top)), Math.min(innerHeight, ...boxes.map((r) => r.bottom))];
    const seen = (r) => r.height > 0 && Math.min(r.bottom, bottom) > Math.max(r.top, top);
    if ([...editor.querySelectorAll('.cm-gap')].some((e) => seen(e.getBoundingClientRect()))) return 'not drawn';
    const content = editor.querySelector('.cm-content');
    const cursor = editor.querySelector('.cm-cursor-primary')?.getBoundingClientRect();
    if (document.activeElement !== content || !cursor || !getSelection().isCollapsed) return null;
    const at = getSelection().anchorNode;
    const line = (at instanceof Element ? at : at?.parentElement)?.closest('.cm-line')?.getBoundingClientRect();
    if (!line || !seen(line)) return null;
    const middle = (cursor.top + cursor.bottom) / 2;
    return middle > line.top && middle < line.bottom ? null : 'the cursor is not in its line';
  };
  const { warn } = console;
  console.warn = (...args) => {
    warn(...args);
    if (args[0] !== '${LOOP}') return;
    const editors = [...document.querySelectorAll('.cm-editor')];
    for (const e of editors) said.set(e, (said.get(e) ?? 0) + 1);
    const mine = ends.push('waiting') - 1;
    let [frames, still, places, loops] = [0, 0, null, ends.length];
    const look = () => {
      const left = editors.filter((e) => e.isConnected);
      const now = left.map(place).join(' ');
      const why = left.map(wrong).find(Boolean) ?? (now === places && loops === ends.length ? null : 'never still');
      [places, loops] = [now, ends.length];
      still = why ? 0 : still + 1;
      if (editors.some((e) => !e.isConnected && said.get(e) > 1)) ends[mine] = 'closed before it was at rest';
      else if (left.length === 0) ends[mine] = 'gone';
      else if (still === 2) {
        ends[mine] = 'at rest';
        for (const e of left) said.set(e, 0);
      } else if (++frames === 120) ends[mine] = why ?? 'never still';
      else requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  };
})()`;

/**
 * Checks that the source has come to rest: all that is on the screen is drawn, the cursor stands in the line it is in,
 * and `key`, one that goes to a line with another text, takes it there.
 */
async function sourceAtRest(js, wc, name, key) {
  // Any of them may not be drawn yet.
  const look = () => js(`(() => {
    const at = getSelection().anchorNode;
    const line = (at instanceof Element ? at : at?.parentElement)?.closest('.source .cm-line');
    const [box, r, cursor] = [document.querySelector('.source .cm-scroller'), line, document.querySelector('.source .cm-cursor-primary')].map((e) => e?.getBoundingClientRect());
    if (!box || !r || !cursor) return { line: null, cursor: false, drawn: false };
    const seen = (r) => r.height > 0 && r.bottom > box.top && r.top < box.bottom;
    const middle = (cursor.top + cursor.bottom) / 2;
    return { line: line.textContent, cursor: seen(cursor) && middle > r.top && middle < r.bottom, drawn: ![...document.querySelectorAll('.source .cm-gap')].some((e) => seen(e.getBoundingClientRect())) };
  })()`);
  await js(`document.querySelector('.source .cm-content').focus({ preventScroll: true })`);
  const before = await until(look, ({ cursor, drawn }) => cursor && drawn);
  press(wc, key);
  const after = await until(look, ({ line, cursor, drawn }) => cursor && drawn && line !== before.line);
  const ok = [before, after].every(({ line, cursor, drawn }) => line !== null && cursor && drawn) && before.line !== after.line;
  check(name, ok, JSON.stringify([before, after]));
}

/** Presses an item of the menu bar. */
function menuItem(wc, menu, label) {
  const { submenu } = Menu.getApplicationMenu().items.find((item) => item.label === menu);
  submenu.items.find((item) => item.label === label).click(undefined, BrowserWindow.fromWebContents(wc), wc);
}

const TOP = ['asset', 'docs', 'node_modules', 'src', 'v1.zip', '.env', 'big.md', 'bin.dat', 'mixed.md', 'paper.pdf', 'plan.konai', 'run.sh', 'sjis.md', 'tool'];
/** The line that says the app runs without the sandbox, or null. */
const UNPROTECTED = `(() => { const e = document.querySelector('.unprotected'); return e.checkVisibility() ? e.textContent : null; })()`;
/** What the right side says (a message), or null. */
const NOTICE = `document.querySelector('.content .notice p')?.textContent ?? null`;

async function openFolder(debug, js, wc, logged) {
  const tree = async () => (await debug('state')).tree;
  const shown = async () => { const { file, kind, dirty, view, text } = await debug('state'); return { file, kind, dirty, view, text }; };
  const nothing = { dirty: false, view: 'preview', text: null };
  await expectSoon('open:list', async () => (await tree()).slice().sort(), TOP.slice().sort());
  check('open:list:folders-first', (await tree()).slice(0, 5).sort().join() === TOP.slice(0, 5).join(), String(await tree()));
  await expectSoon('open:project-name', () => js(`document.querySelector('.project').textContent`), 'open');
  await expectSoon('open:faint', () => js(`[...document.querySelectorAll('.tree .faint')].map((row) => row.dataset.path).sort()`), ['.env', 'node_modules']);
  const page = await js(`location.href`);
  // What the page asks for that is not its own: the guard refuses it (network.ts), whatever the page's own rules say.
  const loads = (url) => js(`new Promise((resolve) => { const link = document.createElement('link'); link.rel = 'stylesheet'; link.onload = () => resolve(true); link.onerror = () => resolve(false); link.href = ${JSON.stringify(url)}; document.head.append(link); })`);
  await expectSoon('open:guard', async () => [await loads(new URL('../out/app.css', page).href), await loads(new URL('style.css', page).href)], [true, false]);
  const off = app.commandLine.getSwitchValue('disable-features').split(',');
  check('open:no-reports-to-servers', off.includes('NetworkErrorLogging') && off.includes('Reporting'), String(off));
  await expectSoon('open:protected', () => js(UNPROTECTED), null);
  await expectSoon('open:nothing-yet', shown, { file: null, kind: 'none', ...nothing });

  await debug('open', 'docs/api.md');
  await expectSoon('open:markdown', shown, { file: 'docs/api.md', kind: 'markdown', dirty: false, view: 'preview', text: '# API\n' });
  await expectSoon('open:markdown:editor', () => js(`document.querySelector('.content h1')?.textContent`), 'API');
  await expectSoon('open:markdown:title', () => js(`document.querySelector('.file-name').textContent`), 'api.md');

  for (const file of ['asset/a.png', 'asset/図 #1 100%.png']) {
    await debug('open', file);
    await expectSoon(`open:image:${file}`, () => js(`document.querySelector('.content img')?.naturalWidth`), 1);
  }
  await expectSoon('open:image:state', shown, { file: 'asset/図 #1 100%.png', kind: 'image', ...nothing });
  await expectSoon('open:image:note-gone', () => js(`document.querySelectorAll('.content .milkdown').length`), 0);

  // A picture that changed on the disk is not shown from a cache.
  for (const width of [3, 4]) {
    fs.writeFileSync(path.join(process.env.KONAI_NOTE_TEMP, 'open', 'asset', 'a.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="1"/>`);
    await debug('open', 'asset/a.svg');
    await expectSoon(`open:image:changed:${width}`, () => js(`document.querySelector('.content img')?.naturalWidth`), width);
    await debug('open', 'src/x.ts');
  }

  await expectSoon('open:text', () => js(`(() => { const pre = document.querySelector('.content pre'); return [pre?.textContent, pre?.isContentEditable]; })()`), ['const x = 1;\n', false]);
  await expectSoon('open:text:state', shown, { file: 'src/x.ts', kind: 'other', ...nothing });

  await debug('open', 'mixed.md');
  await expectSoon('open:mixed-line-endings', shown, { file: 'mixed.md', kind: 'markdown', dirty: false, view: 'preview', text: 'one\r\n\r\ntwo\n\nthree\r\n' });

  const buttons = () => js(`[...document.querySelectorAll('.content .notice button')].map((b) => b.textContent)`);
  const [OPEN, REVEAL] = ['既定のアプリで開く', 'フォルダで表示'];
  for (const [file, kind, message, ...labels] of [
    ['bin.dat', 'binary', '表示できません', REVEAL],
    ['run.sh', 'binary', '表示できません', REVEAL],
    ['tool', 'binary', '表示できません', REVEAL],
    ['paper.pdf', 'binary', '表示できません', OPEN],
    ['sjis.md', 'notUtf8', 'UTF-8 ではないので開けません', OPEN],
    ['big.md', 'tooLarge', '大きすぎるので開けません（5.0 MB）', OPEN],
    ['gone.md', 'missing', 'ファイルが見つかりません'],
    ['asset/gone.png', 'missing', 'ファイルが見つかりません'],
    ['asset/broken.png', 'binary', '表示できません', OPEN],
    ['plan.konai', 'konai', 'konai-draw の図です（フェーズ 2 で開けるようになります）'],
    ['docs', 'failed', '開けませんでした'],
  ]) {
    await debug('open', file);
    await expectSoon(`open:${file}`, async () => [await js(NOTICE), await buttons()], [message, labels]);
    await expectSoon(`open:${file}:state`, shown, { file, kind, ...nothing });
  }
  // The list never opens a folder this way: it is a failure no one expects, and only those are logged.
  await logged('open:docs:logged', /not a file/);

  await textMenus(debug, js, wc);

  // What the OS is given. Whatever the page asks for, a program is not opened.
  const inProject = (...parts) => path.join(process.env.KONAI_NOTE_TEMP, 'open', ...parts);
  const pressed = async (file) => {
    await debug('open', file);
    await js(`document.querySelector('.content .notice button').click()`);
  };
  await pressed('paper.pdf');
  // The file itself is opened: the folder of the project may be reached through a symlink.
  await expectSoon('open:os:pdf', () => given, { opened: [fs.realpathSync(inProject('paper.pdf'))], shown: [] });
  given.opened.length = 0;
  await pressed('run.sh');
  await expectSoon('open:os:sh', () => given, { opened: [], shown: [inProject('run.sh')] });
  await shot(wc, 'reveal');
  await pressed('tool');
  await expectSoon('open:os:no-extension', () => given, { opened: [], shown: [inProject('run.sh'), inProject('tool')] });
  given.shown.length = 0;
  const ask = (name, file) => js(`window.konaiNote.${name}(${JSON.stringify(file)}).then(() => 'done', (e) => e.message.replace(/.*Error: /, ''))`);
  for (const [name, file, answer] of [
    ['openWithOs', 'run.sh', 'not a kind to open'],
    ['openWithOs', 'tool', 'not a kind to open'],
    ['openWithOs', 'asset/a.svg', 'not a kind to open'],
    ['openWithOs', 'v1.zip', 'not a file'],
    ['openWithOs', '../outside.png', 'outside the project'],
    ['revealInFolder', '../outside.png', 'outside the project'],
    ['revealInFolder', 'gone.sh', 'nothing is there'],
  ]) {
    const got = await ask(name, file);
    check(`open:os:refused:${name}:${file}`, got === answer, `got ${got}`);
  }
  await expectSoon('open:os:refused', () => given, { opened: [], shown: [] });
  const footer = () => js(`document.querySelector('.message').textContent`);
  fs.rmSync(inProject('tool'));
  await js(`document.querySelector('.content .notice button').click()`);
  await expectSoon('open:os:reveal-failed', footer, 'フォルダで表示できませんでした');
  await logged('open:os:reveal-failed:logged', /nothing is there/);
  fs.writeFileSync(inProject('tool'), Buffer.from([1, 0, 2]));

  // The menu of the list can always show it in its folder: also where opening has failed. A folder is not opened,
  // whatever its name.
  const offered = () => js(`[...document.querySelectorAll('.context-menu .label')].slice(4).map((e) => e.textContent)`);
  for (const [file, ...labels] of [['paper.pdf', OPEN, REVEAL], ['tool', REVEAL], ['docs', REVEAL], ['v1.zip', REVEAL]]) {
    await click(wc, `.tree [data-path="${file}"]`, 'right');
    await expectSoon(`open:menu-of:${file}`, offered, labels);
    press(wc, 'Escape');
    await sleep(100);
  }
  await debug('open', 'run.sh');
  await click(wc, '.tree [data-path="run.sh"]', 'right');
  await expectSoon('open:menu-of:run.sh', offered, [REVEAL]);
  await shot(wc, 'reveal-menu');
  await js(`[...document.querySelectorAll('.context-menu button')].at(-1).click()`);
  await expectSoon('open:menu-of:reveals', () => given, { opened: [], shown: [inProject('run.sh')] });

  // Which build this is.
  const about = [];
  const showMessageBox = dialog.showMessageBox;
  dialog.showMessageBox = async (...args) => { about.push(args.at(-1)); return { response: 0 }; };
  menuItem(wc, 'ヘルプ', 'konai-note について');
  await expectSoon('open:about', () => about.map(({ message }) => message), ['konai-note']);
  const { version } = require('../../package.json');
  const detail = about[0]?.detail ?? '';
  const git = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  const [, commit = ''] = /（(.*)）$/.exec(detail) ?? [];
  // For a pull request, CI builds a commit that GitHub has made, and names that of the branch (ci.yml).
  const built = process.env.KONAI_NOTE_COMMIT || git.stdout;
  const isBuilt = built ? commit.length >= 7 && built.startsWith(commit) : commit === 'dev';
  check('open:about:build', detail === `バージョン ${version}（${commit}）` && isBuilt, `${detail}, built from ${built}`);
  dialog.showMessageBox = showMessageBox;

  // Of two asked for at once, the last one stays.
  await Promise.all([debug('open', 'docs/api.md'), debug('open', 'src/x.ts')]);
  await expectSoon('open:last-wins', async () => [(await shown()).file, await js(`document.querySelector('.content').children.length`)], ['src/x.ts', 1]);

  const status = async (url) => (await net.fetch(url)).status;
  const P = 'konai-asset://p/';
  await expectSoon('open:asset', async () => ({
    image: await status(`${P}asset/a.png`),
    missing: await status(`${P}asset/b.png`),
    outside: await status(`${P}..%2Foutside.png`),
    badEscape: await status(`${P}%ff.png`),
    otherHost: await status('konai-asset://q/asset/a.png'),
    notImage: await status(`${P}docs/api.md`),
  }), { image: 200, missing: 404, outside: 404, badEscape: 404, otherHost: 404, notImage: 403 });

  // The list by keyboard. docs, asset and src are open by now: what was opened is shown in the list.
  const cursor = () => js(`document.querySelector('.tree .cursor')?.dataset.path`);
  const keys = async (...names) => { for (const name of names) { press(wc, name); await sleep(150); } };
  await expectSoon('open:list:shows-opened', async () => [await cursor(), (await tree()).includes('docs/api.md')], ['src/x.ts', true]);
  await js(`document.querySelector('.tree').focus()`);
  await keys('Left');
  await expectSoon('open:keys:left-to-folder', cursor, 'src');
  await keys('Left');
  await expectSoon('open:keys:left-closes', async () => (await tree()).includes('src/x.ts'), false);
  await keys('Right');
  await expectSoon('open:keys:right-opens', async () => (await tree()).includes('src/x.ts'), true);
  await keys('Down', 'Up', 'Down', 'Up', 'Up', 'Left', 'Left');
  await expectSoon('open:keys:up-down', cursor, 'node_modules');
  await keys('Up', 'Enter');
  await expectSoon('open:keys:enter', async () => (await shown()).file, 'docs/api.md');
  await js(`document.querySelector('.tree [data-path="docs"]').click()`);
  await expectSoon('open:click:closes', async () => (await tree()).includes('docs/api.md'), false);
  await js(`document.querySelector('.tree [data-path="docs"]').click()`);
  await expectSoon('open:click:opens', async () => (await tree()).includes('docs/api.md'), true);
  await js(`document.querySelector('.tree [data-path="docs/api.md"]').click()`);
  await expectSoon('open:click:file', async () => (await shown()).kind, 'markdown');

  const width = () => js(`document.querySelector('.side').getBoundingClientRect().width`);
  const heights = () => js(`['.side-top', '.main-top', '.status'].map((s) => document.querySelector(s).getBoundingClientRect().height)`);
  await expectSoon('open:sizes', async () => [await width(), ...await heights()], [250, 34, 34, 26]);
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  press(wc, 'L', ['control', 'shift']);
  await expectSoon('open:shortcut:closes', width, 0);
  press(wc, 'L', ['control', 'shift']);
  await expectSoon('open:shortcut:opens', width, 250);
  const text = async () => (await shown()).text;
  press(wc, 'A', ['control']);
  await sleep(150);
  press(wc, 'B', ['control']);
  await expectSoon('open:ctrl-b:bold', async () => [await text(), await width()], ['# **API**\n', 250]);
  press(wc, 'Z', ['control']);
  await expectSoon('open:ctrl-z', text, '# API\n');
  await js(`document.querySelector('.toggle-side').click()`);
  await expectSoon('open:button:closes', width, 0);
  menuItem(wc, '表示', '左の一覧を開く・閉じる');
  await expectSoon('open:menu:opens', width, 250);
  await expectSoon('open:unchanged', async () => (await shown()).dirty, false);

  await js(`document.querySelector('.content .ProseMirror').focus()`);
  press(wc, 'End', ['control']);
  await sleep(150);
  await wc.insertText('X');
  await expectSoon('open:typed', text, '# APIX\n');
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('open:menu:undo', text, '# API\n');
  menuItem(wc, '編集', 'やり直す');
  await expectSoon('open:menu:redo', text, '# APIX\n');
  // In an ordinary input they are about what was typed there.
  await js(`(() => { const input = document.createElement('input'); input.id = 'probe'; document.body.append(input); input.focus(); })()`);
  await wc.insertText('abc');
  const both = async () => [await js(`document.querySelector('#probe').value`), await text()];
  await expectSoon('open:input:typed', both, ['abc', '# APIX\n']);
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('open:input:undo', both, ['', '# APIX\n']);
  menuItem(wc, '編集', 'やり直す');
  await expectSoon('open:input:redo', both, ['abc', '# APIX\n']);
  await js(`document.querySelector('#probe').remove()`);
  // The next starts find the file as it was.
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('open:menu:undo:again', text, '# API\n');

  const menuOpen = () => js(`document.querySelector('.menu').matches(':popover-open')`);
  await click(wc, '.project');
  await expectSoon('open:project-menu:opens', menuOpen, true);
  await click(wc, '.project');
  await sleep(300);
  await expectSoon('open:project-menu:closes', menuOpen, false);

  // Two readings of one folder: the later one counts, also when the earlier one ends last.
  const list = answers.list;
  const waits = [600, 0];
  answers.list = async (_e, dir) => {
    const wait = waits.shift();
    await sleep(wait);
    return [{ name: wait ? 'old' : 'new', path: `${dir}/${wait ? 'old' : 'new'}`, dir: false }];
  };
  await js(`(() => { for (let i = 0; i < 3; i++) document.querySelector('.tree [data-path="node_modules"]').click(); })()`);
  await sleep(1000);
  await expectSoon('open:list:latest-reading', async () => (await tree()).filter((p) => p.startsWith('node_modules/')), ['node_modules/new']);
  answers.list = async () => { throw new Error('unreadable on purpose'); };
  await js(`(() => { for (let i = 0; i < 2; i++) document.querySelector('.tree [data-path="node_modules"]').click(); })()`);
  await expectSoon('open:list:unreadable', () => js(`document.querySelector('.tree .unreadable')?.textContent`), '読めませんでした');
  await logged('open:list:unreadable:logged', /unreadable on purpose/);
  answers.list = list;

  // An editor that cannot be taken down does not keep the next file from being opened.
  await js(`document.querySelector('.content .ProseMirror').pmViewDesc.destroy = () => { throw new Error('destroy on purpose'); }; 0`);
  await debug('open', 'src/x.ts').catch(() => undefined);
  await expectSoon('open:after-failed-destroy:next', async () => (await shown()).file, 'src/x.ts');
  await debug('open', 'docs/api.md').catch(() => undefined);
  await expectSoon('open:after-failed-destroy', async () => [(await shown()).file, await js(`document.querySelectorAll('.content .milkdown').length`)], ['docs/api.md', 1]);
  await logged('open:after-failed-destroy:logged', /destroy on purpose/);
}

/**
 * The menu of the right button on a text: the OS's own. It is kept from opening, as no one could close it here; what
 * would have opened is told.
 */
async function textMenus(debug, js, wc) {
  const popup = Menu.prototype.popup;
  const opened = [];
  // Whether something can be pasted is up to the clipboard of the computer.
  Menu.prototype.popup = function () { opened.push(this.items.map(({ label, role, enabled }) => `${label} ${role}${enabled || role === 'paste' ? '' : ' (off)'}`)); };
  const select = (selector) => js(`(() => { const at = document.querySelector('${selector}'); at.focus(); getSelection().selectAllChildren(at); })()`);
  /** What opens at a press on selector: a list for each menu. The event of the press is awaited, with a menu or not. */
  const menusAt = async (selector) => {
    opened.length = 0;
    const told = new Promise((resolve) => { wc.once('context-menu', () => setImmediate(resolve)); });
    await click(wc, selector, 'right');
    await told;
    return opened.slice();
  };
  const expectMenus = async (name, selector, wanted) => {
    const got = await menusAt(selector);
    check(`open:text-menu:${name}`, JSON.stringify(got) === JSON.stringify(wanted), JSON.stringify(got));
  };
  const [CUT, COPY, PASTE, ALL] = ['切り取り cut', 'コピー copy', '貼り付け paste', 'すべて選択 selectall'];
  const NOTHING_SELECTED = [[`${CUT} (off)`, `${COPY} (off)`, PASTE, ALL]];

  await debug('open', 'docs/api.md');
  await expectMenus('preview', '.content h1', NOTHING_SELECTED);
  await select('.content h1');
  await expectMenus('preview:selected', '.content h1', [[CUT, COPY, PASTE, ALL]]);
  await expectMenus('beside-the-note', '.file-name', []);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:text-menu:language', () => js(`document.documentElement.lang`), 'en');
  await expectMenus('english', '.content h1', [['Cut cut (off)', 'Copy copy (off)', 'Paste paste', 'Select All selectall']]);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:text-menu:language:back', () => js(`document.documentElement.lang`), 'ja');
  await debug('setView', 'source');
  await expectMenus('source', '.source .cm-line', NOTHING_SELECTED);
  await debug('setView', 'preview');
  await debug('open', 'src/x.ts');
  await expectMenus('viewer', '.content pre', []);
  await select('.content pre');
  await expectMenus('viewer:selected', '.content pre', [[COPY, ALL]]);

  // The list has its own menu, and only that; but a name that is typed in it is a text.
  opened.length = 0;
  await click(wc, '.tree [data-path="docs"]', 'right');
  await expectSoon('open:text-menu:list', async () => [await js(`document.querySelectorAll('.context-menu').length`), opened.length], [1, 0]);
  press(wc, 'Escape');
  await js(`document.querySelector('.tree').focus()`);
  press(wc, 'F2');
  await expectSoon('open:text-menu:name', () => js(`!!document.querySelector('.tree .edit input')`), true);
  await expectMenus('name', '.tree .edit input', [[CUT, COPY, PASTE, ALL]]);
  press(wc, 'Escape');
  Menu.prototype.popup = popup;
}

async function openFile(debug, js) {
  // The changes in the folder are followed when all is shown: with many folders, that takes long. What was changed
  // after the list and the note were read and before that (changeDocs) is on the page all the same.
  await expectSoon('open:file-argument', async () => { const { file, text } = await debug('state'); return { file, text }; }, { file: 'docs/api.md', text: '# Late\n' });
  await expectSoon('open:file-argument:list', async () => (await debug('state')).tree.filter((p) => p.startsWith('docs')), ['docs', 'docs/api.md', 'docs/late.md']);
  const since = await js('__konaiNoteDebug.since');
  check('open:follows-when-all-is-shown', atWatch?.windows === 1 && atWatch.time >= since && atWatch.lists >= 2 && watchers.length === 1, JSON.stringify([since, atWatch, watchers.length]));
  takeBack();
}

async function openNothing(debug, js, wc, logged) {
  await expectSoon('open:no-folder', () => js(`document.querySelector('.notice button')?.textContent`), 'フォルダを開く');
  await shot(wc, 'welcome');
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'open');
  // No one can answer a real dialog here.
  let answer = { canceled: true, filePaths: [] };
  dialog.showOpenDialog = async () => answer;
  await js(`document.querySelector('.notice button').click()`);
  await sleep(300);
  await expectSoon('open:pick:cancelled', async () => [(await debug('state')).tree, await js(`!!document.querySelector('.notice button')`)], [[], true]);
  const message = () => js(`document.querySelector('.status .message')?.textContent`);
  const pickFolder = answers.pickFolder;
  answers.pickFolder = async () => { throw new Error('pick on purpose'); };
  await js(`document.querySelector('.notice button').click()`);
  await expectSoon('open:pick:failed', message, 'フォルダを開けませんでした');
  await logged('open:pick:failed:logged', /pick on purpose/);
  answers.pickFolder = pickFolder;
  // There is no list to hide yet.
  menuItem(wc, '表示', '左の一覧を開く・閉じる');
  answer = { canceled: false, filePaths: [dir] };
  await js(`document.querySelector('.notice button').click()`);
  await expectSoon('open:pick', async () => (await debug('state')).tree.slice().sort(), TOP.slice().sort());
  await expectSoon('open:pick:list-shown', async () => [await js(`document.querySelector('.side').getBoundingClientRect().width`), await message()], [250, '']);

  await debug('open', 'docs/api.md');
  answer = { canceled: false, filePaths: [path.join(dir, 'docs')] };
  // The note is closed before the main process changes folders; when that fails, the old folder is still the one open.
  const openPicked = answers.openPicked;
  let noteThere = null;
  answers.openPicked = async () => {
    noteThere = await js(`document.querySelectorAll('.content .milkdown').length`);
    throw new Error('change on purpose');
  };
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await expectSoon('open:change:failed', async () => [await message(), noteThere, (await debug('state')).file], ['フォルダを開けませんでした', 0, null]);
  await logged('open:change:failed:logged', /change on purpose/);
  await debug('open', 'docs/api.md');
  await expectSoon('open:change:failed:goes-on', async () => [await message(), (await debug('state')).text], ['', '# API\n']);
  answers.openPicked = openPicked;
  await js(`document.querySelector('.project').click()`);
  let listed = null;
  whileWatchStarts = () => {
    listed = wasSaid.lists;
    takeBack = changeDocs();
  };
  const before = wasSaid.lists;
  await js(`document.querySelector('.menu button').click()`);
  await expectSoon('open:pick:another', async () => { const { tree, file } = await debug('state'); return { tree, file }; }, { tree: ['api.md', 'late.md'], file: null });
  check('open:pick:follows-when-all-is-shown', listed > before, JSON.stringify([listed, before]));
  takeBack();
}

async function files(debug, js, wc, logged) {
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'files');
  /** Every file and folder on the disk under the project's folder `at`, folders with a `/`. */
  const disk = (at) => fs.readdirSync(path.join(dir, at), { withFileTypes: true }).map((d) => d.name + (d.isDirectory() ? '/' : '')).sort();
  const act = (...args) => debug('treeAction', ...args);
  const tree = async () => (await debug('state')).tree;
  const file = async () => (await debug('state')).file;
  const row = (p) => `.tree [data-path="${p}"]`;
  const BAD = 'ファイルの名前にできません（空の名前、/ \\ : * ? " < > | の入った名前、最後が . の名前など）';
  const TAKEN = '同じ名前のファイルかフォルダがあります';

  if (process.env.KONAI_NOTE_SHOTS) {
    await debug('open', 'top.md');
    await shot(wc, 'window');
  }

  // --- What the brief asks, through the input ---
  check('files:new-note:no-reason', await act('newNote', 'docs', 'メモ') === null, 'a reason was given');
  await expectSoon('files:new-note', async () => [disk('docs'), fs.readFileSync(path.join(dir, 'docs', 'メモ.md'), 'utf8'), await file()], [['api.md', 'メモ.md'], '', 'docs/メモ.md']);
  await expectSoon('files:new-note:in-list', () => js(`document.querySelector('.tree [aria-selected="true"]')?.dataset.path`), 'docs/メモ.md');
  for (const [name, reason] of [['メモ', TAKEN], ['API.md', TAKEN], ['a/b', BAD], ['', BAD], ['con', BAD]]) {
    const got = await act('newNote', 'docs', name);
    check(`files:new-note:refused:${name}`, got === reason, `got ${got}`);
    await expectSoon(`files:new-note:refused:${name}:shown`, () => js(`document.querySelector('.tree .edit .reason')?.textContent`), reason);
  }
  await expectSoon('files:new-note:refused:disk', () => disk('docs'), ['api.md', 'メモ.md']);
  await act('rename', 'docs/メモ.md', 'memo.md');
  await expectSoon('files:rename', async () => [disk('docs'), await file()], [['api.md', 'memo.md'], 'docs/memo.md']);
  await act('newFolder', '', 'notes');
  await expectSoon('files:new-folder', async () => [disk('.').includes('notes/'), (await tree()).includes('notes')], [true, true]);
  // The real question, answered no and then (KONAI_NOTE_CONFIRM) yes.
  const { showMessageBox } = dialog;
  const asked = [];
  dialog.showMessageBox = async (...args) => { asked.push([args.at(-1).message, args.at(-1).buttons[0]]); return { response: 1 }; };
  delete process.env.KONAI_NOTE_CONFIRM;
  await js(`document.querySelector('.content .ProseMirror').id = 'same-note'; 0`);
  await act('delete', 'docs/memo.md');
  // Asked once, and the note is the very same: with its cursor and what can be undone.
  await expectSoon('files:delete:cancelled', async () => [disk('docs').includes('memo.md'), await file(), asked, await js(`!!document.querySelector('#same-note')`)], [true, 'docs/memo.md', [['「memo.md」をごみ箱に移しますか？', 'ごみ箱に移す']], true]);
  dialog.showMessageBox = showMessageBox;
  process.env.KONAI_NOTE_CONFIRM = 'yes';
  const memo = fs.readFileSync(path.join(dir, 'docs', 'memo.md'), 'utf8');
  await act('delete', 'docs/memo.md');
  await expectSoon('files:delete', async () => [disk('docs'), await file(), await js(`document.querySelector('.content').children.length`), (await tree()).includes('docs/memo.md')], [['api.md'], null, 0, false]);
  if (process.platform === 'linux') {
    const trashed = path.join(process.env.XDG_DATA_HOME, 'Trash', 'files');
    await expectSoon('files:delete:in-the-trash', () => (fs.existsSync(trashed) ? fs.readdirSync(trashed) : null), ['memo.md']);
  } else if (realBin) await expectSoon('files:delete:in-the-trash', () => inTheBin(path.join(dir, 'docs', 'memo.md')), memo);
  await expectSoon('files:delete:not-failed', () => js(`document.querySelector('.message').textContent`), '');

  // --- The list shows what was made, in folders it has not read yet ---
  await act('newNote', 'deep/inner', 'v1.2');
  await expectSoon('files:never-opened-folder', async () => [disk('deep/inner'), (await tree()).filter((p) => p.startsWith('deep'))], [['old.md', 'v1.2.md'], ['deep', 'deep/inner', 'deep/inner/old.md', 'deep/inner/v1.2.md']]);
  await act('newFolder', 'notes', 'box');
  await act('newNote', 'notes/box', 'Mr.Smith');
  await expectSoon('files:folder-then-note', async () => [disk('notes/box'), await file(), (await tree()).filter((p) => p.startsWith('notes'))], [['Mr.Smith.md'], 'notes/box/Mr.Smith.md', ['notes', 'notes/box', 'notes/box/Mr.Smith.md']]);
  // Made by something else, after the list has read the project's folder.
  fs.mkdirSync(path.join(dir, 'made', 'later'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'made', 'later', 'x.md'), '# X\n');
  await debug('open', 'made/later/x.md');
  await expectSoon('files:made-by-others', async () => (await tree()).filter((p) => p.startsWith('made')), ['made', 'made/later', 'made/later/x.md']);
  // A folder being read is read again for a file that is not there: what was pressed is still shown.
  const list = answers.list;
  const waits = [200, 600];
  answers.list = async (e, at) => {
    if (at === 'slow') await sleep(waits.shift() ?? 0);
    return list(e, at);
  };
  await js(`document.querySelector('${row('slow')}').click()`);
  await debug('open', 'slow/none/y.md');
  await sleep(800);
  await expectSoon('files:two-readings', async () => [waits.length, (await tree()).filter((p) => p.startsWith('slow'))], [0, ['slow', 'slow/a.md']]);
  answers.list = list;

  // --- Renaming ---
  await debug('open', 'made/later/x.md');
  await act('rename', 'made', 'moved');
  await expectSoon('files:rename-folder', async () => { const s = await debug('state'); return [s.file, s.text, s.tree.filter((p) => /^m/.test(p))]; }, ['moved/later/x.md', '# X\n', ['moved', 'moved/later', 'moved/later/x.md']]);
  await act('rename', 'moved/later/x.md', 'X.md');
  await expectSoon('files:rename-case', async () => [disk('moved/later'), await file()], [['X.md'], 'moved/later/X.md']);
  const rename = answers.rename;
  let renames = 0;
  answers.rename = async (...args) => { renames++; return rename(...args); };
  const same = await act('rename', 'moved/later/X.md', 'X.md');
  check('files:rename-same', same === null && renames === 0 && await js(`!document.querySelector('.tree .edit')`), `${same}, ${renames} renames`);
  answers.rename = async () => { throw new Error('rename on purpose'); };
  const notRenamed = await act('rename', 'moved', 'other');
  check('files:rename-failed', notRenamed === '名前を変えられませんでした', `got ${notRenamed}`);
  await expectSoon('files:rename-failed:note-stays', async () => (await debug('state')).text, '# X\n');
  await logged('files:rename-failed:logged', /rename on purpose/);
  answers.rename = rename;
  const refused = await act('newFolder', '', '.git');
  check('files:create-failed', refused === '作れませんでした', `got ${refused}`);
  await logged('files:create-failed:logged', /\.git is not to be changed/);

  // --- By hand: the menu of the right button, the input, the keys ---
  const keys = async (...names) => { for (const name of names) { press(wc, name); await sleep(150); } };
  const menu = () => js(`[...document.querySelectorAll('.context-menu .label')].map((e) => e.textContent)`);
  const editing = () => js(`(() => { const input = document.querySelector('.tree .edit input'); return input && document.activeElement === input ? [input.value, input.value.slice(input.selectionStart, input.selectionEnd)] : null; })()`);
  const inList = () => js(`document.activeElement === document.querySelector('.tree')`);
  const choose = async (label) => {
    await expectSoon(`files:menu:${label}`, async () => (await menu()).includes(label), true);
    await js(`[...document.querySelectorAll('.context-menu button')].findIndex((b, i, all) => { all.forEach((o) => o.removeAttribute('id')); if (b.querySelector('.label').textContent !== ${JSON.stringify(label)}) return false; b.id = 'chosen'; return true; })`);
    await click(wc, '#chosen');
  };
  await keys('Escape');
  await expectSoon('files:input:escape', async () => [await editing(), await js(`document.querySelectorAll('.tree .edit').length`), await inList()], [null, 0, true]);

  const ROW_MENU = ['新規ノート', '新規フォルダ', '名前の変更', '削除', '既定のアプリで開く', 'フォルダで表示'];
  await click(wc, row('top.md'), 'right');
  await expectSoon('files:menu:row', menu, ROW_MENU);
  await sleep(200);
  await expectSoon('files:menu:stays', menu, ROW_MENU);
  await shot(wc, 'menu');
  await keys('Escape');
  await expectSoon('files:menu:escape', async () => [await menu(), await inList()], [[], true]);
  await click(wc, row('top.md'), 'right');
  await expectSoon('files:menu:again', menu, ROW_MENU);
  await click(wc, '.file-name');
  await expectSoon('files:menu:press-elsewhere', menu, []);
  await click(wc, row('top.md'), 'right');
  await expectSoon('files:menu:once-more', menu, ROW_MENU);
  await js(`document.querySelector('.toggle-side').focus()`);
  await expectSoon('files:menu:blur', async () => [await menu(), await js(`document.activeElement.className`)], [[], 'toggle-side']);
  await js(`document.querySelector('.tree').focus()`);
  press(wc, 'F10', ['shift']);
  await expectSoon('files:menu:by-key', menu, ROW_MENU);
  await keys('Down', 'Down', 'Up', 'Up');
  await expectSoon('files:menu:arrows', () => js(`document.activeElement.querySelector('.label')?.textContent`), 'フォルダで表示');
  await keys('Escape');
  const openWithOs = answers.openWithOs;
  const given = [];
  answers.openWithOs = async (_e, p) => { given.push(p); };
  await click(wc, row('top.md'), 'right');
  await choose('既定のアプリで開く');
  await expectSoon('files:menu:open-with-os', () => given, ['top.md']);
  answers.openWithOs = openWithOs;

  // Beside a file.
  await click(wc, row('docs/api.md'), 'right');
  await choose('新規ノート');
  await expectSoon('files:input:focus', editing, ['', '']);
  await wc.insertText('api.md');
  await expectSoon('files:input:reason-while-typing', () => js(`document.querySelector('.tree .edit .reason')?.textContent`), TAKEN);
  await keys('Enter');
  await expectSoon('files:input:not-taken', editing, ['api.md', '']);
  await shot(wc, 'new-note-reason');
  await js(`document.querySelector('.tree .edit input').select()`);
  await wc.insertText('手で');
  await expectSoon('files:input:reason-goes', () => js(`document.querySelector('.tree .edit .reason')?.textContent`), '');
  // The Enter that ends the conversion of Japanese input is not a decision.
  await js(`document.querySelector('.tree .edit input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))`);
  await sleep(200);
  await expectSoon('files:input:composing', async () => [(await editing())?.[0], disk('docs')], ['手で', ['api.md']]);
  await keys('Enter');
  await expectSoon('files:input:enter', async () => [disk('docs'), await file()], [['api.md', '手で.md'], 'docs/手で.md']);
  await expectSoon('files:new-note:in-the-editor', () => js(`document.activeElement === document.querySelector('.content .ProseMirror')`), true);
  await wc.insertText('すぐに打つ');
  await expectSoon('files:new-note:typed-at-once', async () => (await debug('state')).text?.trim(), 'すぐに打つ');
  await js(`document.querySelector('.tree').focus()`);

  // Two requests at once: the later one gets the input, and the list goes on.
  const edits = () => js(`document.querySelectorAll('.tree .edit').length`);
  const cursor = () => js(`document.querySelector('.tree .cursor')?.dataset.path`);
  for (const [delay, wait] of [[150, 100], [30, 20]]) {
    answers.list = async (...args) => { await sleep(delay); return list(...args); };
    await click(wc, row('docs'), 'right');
    await choose('新規ノート');
    await sleep(wait);
    press(wc, 'F2');
    await sleep(delay * 6);
    await expectSoon(`files:overlap:${delay}`, async () => [await edits(), await editing()], [1, ['docs', 'docs']]);
    answers.list = list;
    await keys('Escape');
    const shows = (await tree()).includes('docs/api.md');
    await click(wc, row('docs'));
    await expectSoon(`files:overlap:${delay}:goes-on`, async () => (await tree()).includes('docs/api.md'), !shows);
    await click(wc, row('docs'));
    await expectSoon(`files:overlap:${delay}:goes-on:again`, async () => (await tree()).includes('docs/api.md'), shows);
  }

  // A press under the input of something new: its row goes only when the press is over.
  const LOWER = 'moved/later/X.md';
  for (const button of ['right', 'left']) {
    await click(wc, row('docs'), 'right');
    await choose('新規ノート');
    await expectSoon(`files:press-under-new:${button}:input`, editing, ['', '']);
    await wc.insertText('api');
    await expectSoon(`files:press-under-new:${button}:reason`, () => js(`document.querySelector('.tree .edit .reason')?.textContent`), TAKEN);
    await click(wc, row(LOWER), button, 100);
    if (button === 'right') await expectSoon('files:press-under-new:right', async () => [await cursor(), await menu(), await edits()], [LOWER, ROW_MENU, 0]);
    else await expectSoon('files:press-under-new:left', async () => [await cursor(), await file(), await edits()], [LOWER, LOWER, 0]);
    await keys('Escape');
  }

  // Esc does not take the input away while the change is on its way: a failure is said under it.
  const create = answers.create;
  answers.create = async () => { await sleep(400); throw new Error('create on purpose'); };
  await click(wc, row('docs'), 'right');
  await choose('新規ノート');
  await expectSoon('files:busy:input', editing, ['', '']);
  await wc.insertText('late');
  await keys('Enter', 'Escape');
  await expectSoon('files:busy:escape', async () => [(await editing())?.[0], await js(`document.querySelector('.tree .edit .reason')?.textContent`)], ['late', '作れませんでした']);
  await logged('files:busy:escape:logged', /create on purpose/);
  answers.create = create;
  await keys('Escape');
  await expectSoon('files:busy:escape-after', async () => [await edits(), await inList()], [0, true]);
  await click(wc, row('docs/手で.md'));

  // F2 and Delete on the row the keyboard is on.
  await keys('F2');
  await expectSoon('files:keys:f2', editing, ['手で.md', '手で']);
  await keys('Delete');
  await expectSoon('files:keys:delete-in-input', async () => [(await editing())?.[0], disk('docs')], ['.md', ['api.md', '手で.md']]);
  await wc.insertText('by-hand');
  await keys('Enter');
  await expectSoon('files:keys:renamed', async () => [disk('docs'), await file(), await inList()], [['api.md', 'by-hand.md'], 'docs/by-hand.md', true]);
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await wc.insertText('ab');
  await keys('Home', 'Delete');
  await expectSoon('files:keys:delete-in-note', async () => [(await debug('state')).text.trim(), disk('docs')], ['bすぐに打つ', ['api.md', 'by-hand.md']]);
  await js(`document.querySelector('.tree').focus()`);
  await keys('F2');
  await expectSoon('files:input:open-again', async () => (await editing())?.[0], 'by-hand.md');
  await click(wc, row('docs/api.md'));
  await expectSoon('files:input:press-elsewhere', async () => [await js(`document.querySelectorAll('.tree .edit').length`), await file(), disk('docs')], [0, 'docs/api.md', ['api.md', 'by-hand.md']]);
  await keys('Down', 'Delete');
  await expectSoon('files:keys:delete', async () => [disk('docs'), await file(), await inList()], [['api.md'], 'docs/api.md', true]);

  // On nothing: at the project's top.
  const at = await js(`(() => { const tree = document.querySelector('.tree'); tree.scrollTop = tree.scrollHeight; const r = tree.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.bottom - 6) }; })()`);
  for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, ...at, button: 'right', clickCount: 1 });
  await expectSoon('files:menu:nothing', menu, ['新規ノート', '新規フォルダ']);
  await choose('新規フォルダ');
  await expectSoon('files:menu:nothing:input', editing, ['', '']);
  await wc.insertText('空');
  await keys('Enter');
  await expectSoon('files:menu:nothing:made', async () => [disk('.').includes('空/'), (await tree()).includes('空')], [true, true]);

  // --- Deleting ---
  const trash = answers.trash;
  answers.trash = async () => { throw new Error('trash on purpose'); };
  await click(wc, row('docs'), 'right');
  await choose('削除');
  await expectSoon('files:delete-failed', async () => [await cursor(), await js(`document.querySelector('.message').textContent`), disk('docs'), (await debug('state')).text], ['docs', 'ごみ箱に移せませんでした', ['api.md'], '# API\n']);
  await logged('files:delete-failed:logged', /trash on purpose/);
  answers.trash = trash;
  await act('delete', 'docs');
  await expectSoon('files:delete-folder', async () => [disk('.').includes('docs/'), await file(), (await tree()).filter((p) => p.startsWith('docs'))], [false, null, []]);

  // --- What a crash has left beside a note goes to the trash when its folder is listed, and nothing else does ---
  const left = (n) => `.konai-note-0b7c5b0e-1d5f-4a53-9a0e-00000000000${n}.tmp`;
  const box = path.join(dir, 'left');
  fs.mkdirSync(path.join(box, left(3)), { recursive: true });
  const others = ['.konai-note-x.tmp', `a${left(4)}`, 'note.md', left(2)];
  for (const name of [left(1), ...others]) fs.writeFileSync(path.join(box, name), 'typed');
  const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  // The second one may be in use by another konai-note.
  for (const name of [left(1), left(3), ...others.slice(0, 3)]) fs.utimesSync(path.join(box, name), old, old);
  await debug('open', 'left/note.md');
  const kept = [...others, left(3)].sort();
  await expectSoon('files:leftovers', async () => [fs.readdirSync(box).sort(), (await tree()).filter((p) => p.startsWith('left/')).sort()], [kept, kept.map((name) => `left/${name}`)]);
  if (process.platform === 'linux') {
    const trashed = path.join(process.env.XDG_DATA_HOME, 'Trash', 'files', left(1));
    await expectSoon('files:leftovers:in-the-trash', () => fs.existsSync(trashed) && fs.readFileSync(trashed, 'utf8'), 'typed');
  } else if (realBin) await expectSoon('files:leftovers:in-the-trash', () => inTheBin(path.join(box, left(1))), 'typed');
}

/** What both steps about saving use. */
function noteTools(folder, debug, js) {
  const dir = path.join(process.env.KONAI_NOTE_TEMP, folder);
  const composition = (type) => js(`document.querySelector('.content .ProseMirror').dispatchEvent(new CompositionEvent(${JSON.stringify(type)}, { bubbles: true, data: '' }))`);
  return {
    dir,
    disk: (file) => { try { return fs.readFileSync(path.join(dir, file), 'utf8'); } catch { return null; } },
    put: (file, text) => fs.writeFileSync(path.join(dir, file), text),
    /** Changes when the file is written, also with the same text (a save puts a new file in its place). */
    stamp: (file) => { const { mtimeMs, ino } = fs.statSync(path.join(dir, file)); return `${mtimeMs} ${ino}`; },
    type: (text) => debug('type', text),
    bar: () => debug('bar'),
    text: async () => (await debug('state')).text,
    file: async () => (await debug('state')).file,
    dirty: async () => (await debug('state')).dirty,
    status: () => js(`document.querySelector('.save-state').textContent`),
    message: () => js(`document.querySelector('.message').textContent`),
    startComposition: () => composition('compositionstart'),
    endComposition: () => composition('compositionend'),
  };
}

async function saving(debug, js, wc, logged) {
  const { dir, disk, put, stamp, type, bar, text, file, dirty, status, message, startComposition, endComposition } = noteTools('save', debug, js);
  /** Makes every write fail; gives what takes that back. */
  const failWrites = () => {
    const write = answers.write;
    answers.write = async () => { throw new Error('write on purpose'); };
    return () => { answers.write = write; };
  };
  const failLogged = (name) => logged(name, /write on purpose/);

  // --- By itself ---
  await debug('open', 'docs/api.md');
  await expectSoon('save:opened', async () => [await status(), await dirty()], ['保存済み', false]);
  await type('追記');
  await expectSoon('save:by-itself', async () => [disk('docs/api.md'), await dirty(), await status()], ['# API\n\n追記\n', false, '保存済み']);
  await startComposition();
  await type('変');
  await sleep(2000);
  check('save:composing:waits', disk('docs/api.md') === '# API\n\n追記\n' && await status() === '未保存', `${JSON.stringify(disk('docs/api.md'))}, ${await status()}`);
  await shot(wc, 'unsaved');
  await endComposition();
  await expectSoon('save:composing:after', async () => [disk('docs/api.md'), await dirty()], ['# API\n\n追記変\n', false]);
  await startComposition();
  await type('換');
  press(wc, 'S', ['control']);
  await sleep(1000);
  check('save:composing:ctrl-s-waits', disk('docs/api.md') === '# API\n\n追記変\n', JSON.stringify(disk('docs/api.md')));
  await endComposition();
  await expectSoon('save:composing:ctrl-s-after', () => disk('docs/api.md'), '# API\n\n追記変換\n');

  // --- What was not touched is not written ---
  const before = ['mixed.md', 'windows.md', 'docs/api.md'].map(stamp);
  for (const name of ['mixed.md', 'windows.md', 'docs/api.md']) {
    await debug('open', name);
    if (name === 'mixed.md') await sleep(2000);
    press(wc, 'S', ['control']);
    await sleep(200);
  }
  await debug('open', 'README.md');
  check('save:not-touched', before.join() === ['mixed.md', 'windows.md', 'docs/api.md'].map(stamp).join(), 'a file was written');
  check('save:not-touched:mixed', disk('mixed.md') === 'one\r\n\r\ntwo\n\nthree\r\n', JSON.stringify(disk('mixed.md')));

  await debug('open', 'windows.md');
  await type('X');
  await expectSoon('save:bom-crlf-front-matter', () => disk('windows.md'), '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文X\r\n');
  await type('Y');
  await expectSoon('save:bom-crlf-front-matter:again', () => disk('windows.md'), '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文XY\r\n');
  check('save:bom-crlf-front-matter:text', await text() === disk('windows.md'), JSON.stringify(await text()));

  // --- What is typed while it is being written ---
  await debug('open', 'README.md');
  const write = answers.write;
  let writes = 0;
  let letGo = null;
  answers.write = async (...args) => {
    if (++writes === 1) await new Promise((resolve) => { letGo = resolve; });
    return write(...args);
  };
  await type('a');
  await until(() => letGo, Boolean);
  await expectSoon('save:slow:status', status, '保存中…');
  await type('b');
  letGo();
  await expectSoon('save:slow:all', async () => [disk('README.md'), await dirty(), await status()], ['# README\n\nab\n', false, '保存済み']);
  answers.write = write;

  // --- A save that fails: Ctrl+S, the menu and the next change try again ---
  for (const [name, again] of [
    ['ctrl-s', () => press(wc, 'S', ['control'])],
    ['menu', () => menuItem(wc, 'ファイル', '保存')],
    ['change', () => type('!')],
  ]) {
    const old = disk('README.md');
    const restore = failWrites();
    await type(name);
    await expectSoon(`save:failed:${name}`, async () => [await status(), await dirty(), (await text()).includes(name), disk('README.md') === old], ['保存できません', true, true, true]);
    restore();
    await sleep(1200);
    check(`save:failed:${name}:left`, disk('README.md') === old, 'it was written with no one asking');
    await again();
    await expectSoon(`save:failed:${name}:again`, async () => [disk('README.md') === await text(), disk('README.md').includes(name), await status()], [true, true, '保存済み']);
    await failLogged(`save:failed:${name}:logged`);
  }

  // --- Going to another note, with unsaved text ---
  await debug('open', 'docs/api.md');
  await type('Y');
  await debug('open', 'README.md');
  check('save:switch', disk('docs/api.md') === '# API\n\n追記変換Y\n' && await file() === 'README.md', `${JSON.stringify(disk('docs/api.md'))}, ${await file()}`);
  await debug('open', 'docs/api.md');
  await startComposition();
  await type('Z');
  await debug('open', 'README.md');
  check('save:switch:composing', disk('docs/api.md') === '# API\n\n追記変換YZ\n' && await file() === 'README.md', `${JSON.stringify(disk('docs/api.md'))}, ${await file()}`);
  await debug('open', 'docs/api.md');
  const restore = failWrites();
  await type('残');
  await debug('open', 'README.md');
  await expectSoon('save:switch:failed', async () => [await file(), await text(), await message(), await status()], ['docs/api.md', '# API\n\n追記変換YZ残\n', 'いまのノートを保存できません。ノートの上の帯で、どうするかを選んでください', '保存できません']);
  await failLogged('save:switch:failed:logged');
  restore();
  await debug('open', 'README.md');
  check('save:switch:after-failure', disk('docs/api.md') === '# API\n\n追記変換YZ残\n' && await file() === 'README.md', `${JSON.stringify(disk('docs/api.md'))}, ${await file()}`);

  // --- Renaming what is open keeps what was typed ---
  await debug('open', 'docs/api.md');
  await type('改');
  await debug('treeAction', 'rename', 'docs/api.md', 'API2.md');
  await expectSoon('save:rename', async () => [disk('docs/api.md'), disk('docs/API2.md'), await file(), await text()], [null, '# API\n\n追記変換YZ残改\n', 'docs/API2.md', '# API\n\n追記変換YZ残改\n']);
  await type('名');
  await debug('treeAction', 'rename', 'docs', 'texts');
  await expectSoon('save:rename-folder', async () => [fs.existsSync(path.join(dir, 'docs')), disk('texts/API2.md'), await file(), await text()], [false, '# API\n\n追記変換YZ残改名\n', 'texts/API2.md', '# API\n\n追記変換YZ残改名\n']);

  // --- Changed outside with no notice of it: seen before the file is written ---
  await type('私');
  put('texts/API2.md', '# 外\n');
  await expectSoon('save:not-over-others', async () => [await bar(), disk('texts/API2.md'), await status()], ['changed', '# 外\n', '未保存']);
  await type('も');
  await sleep(1200);
  check('save:bar:stops-saving', disk('texts/API2.md') === '# 外\n', JSON.stringify(disk('texts/API2.md')));
  await debug('open', 'README.md');
  await expectSoon('save:bar:switch', async () => [await file(), (await text()).includes('私も')], ['texts/API2.md', true]);
  await expectSoon('save:bar:switch:message', message, '先に、ノートの上の問いに答えてください');
  await logged('save:bar:switch:logged', /not answered/);
  await debug('barAction', 'keep');
  await expectSoon('save:bar:keep', async () => [await bar(), disk('texts/API2.md'), await status(), await message()], [null, '# API\n\n追記変換YZ残改名私も\n', '保存済み', '']);
  await type('。');
  await expectSoon('save:bar:goes-on', () => disk('texts/API2.md'), '# API\n\n追記変換YZ残改名私も。\n');

  // --- Ctrl+S answers only a bar that was there to be seen ---
  const API2 = 'texts/API2.md';
  /** The main process's notice, sent by hand: none comes by itself in this step. */
  const notice = () => wc.send('changed', [API2]);
  const read = answers.read;
  let letRead = null;
  answers.read = async (...args) => {
    if (!letRead) await new Promise((resolve) => { letRead = resolve; });
    return read(...args);
  };
  await type('二');
  put(API2, '# 外 A\n');
  // Before the first reading of the file ends: no bar is there yet.
  await until(() => letRead, Boolean);
  await js(`(() => { for (let i = 0; i < 2; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })); })()`);
  letRead();
  answers.read = read;
  await expectSoon('save:ctrl-s-twice:bar', bar, 'changed');
  await sleep(300);
  check('save:ctrl-s-twice', disk(API2) === '# 外 A\n' && await bar() === 'changed', `${JSON.stringify(disk(API2))}, ${await bar()}`);
  await debug('barAction', 'keep');
  await expectSoon('save:ctrl-s-twice:keep', async () => [await bar(), disk(API2) === await text()], [null, true]);

  await startComposition();
  await type('三');
  put(API2, '# 外 B\n');
  notice();
  press(wc, 'S', ['control']);
  await sleep(300);
  await endComposition();
  await expectSoon('save:composing:ctrl-s-outside:bar', bar, 'changed');
  await sleep(300);
  check('save:composing:ctrl-s-outside', disk(API2) === '# 外 B\n' && await bar() === 'changed', `${JSON.stringify(disk(API2))}, ${await bar()}`);

  // --- A reload that fails is said ---
  answers.read = async () => { throw new Error('read on purpose'); };
  await debug('barAction', 'reload');
  await expectSoon('save:reload-failed', async () => [await message(), await bar(), (await text()).includes('三')], ['外での変更を読み込めませんでした', 'changed', true]);
  await logged('save:reload-failed:logged', /read on purpose/);
  answers.read = read;
  await debug('barAction', 'reload');
  await expectSoon('save:reload-again', async () => [await message(), await bar(), await text()], ['', null, '# 外 B\n']);

  // --- Gone, and there again with something else in it ---
  await type('四');
  fs.rmSync(path.join(dir, API2));
  notice();
  await expectSoon('save:missing', bar, 'missing');
  put(API2, '# 外 C\n');
  await debug('barAction', 'save');
  await expectSoon('save:missing:back', async () => [await bar(), disk(API2), (await text()).includes('四')], ['changed', '# 外 C\n', true]);
  await debug('barAction', 'keep');
  await expectSoon('save:missing:back:keep', async () => [await bar(), disk(API2)], [null, '# 外 B\n\n四\n']);

  // --- A note that has grown past what is opened stays open ---
  answers.read = async (e, file, held) => (held === undefined ? { kind: 'tooLarge', bytes: 9e6 } : read(e, file, held));
  await type('五');
  await expectSoon('save:grown', () => disk(API2), '# 外 B\n\n四五\n');
  notice();
  await type('六');
  await expectSoon('save:grown:again', async () => [disk(API2), await bar(), (await debug('state')).kind, await status()], ['# 外 B\n\n四五六\n', null, 'markdown', '保存済み']);
  notice();
  await sleep(500);
  check('save:grown:stays', (await debug('state')).kind === 'markdown' && await bar() === null, (await debug('state')).kind);
  // Now it is not the note's own text.
  put(API2, '# 外 D\n');
  notice();
  await expectSoon('save:grown:outside', async () => (await debug('state')).kind, 'tooLarge');
  answers.read = read;

  // --- Changed while it is being opened ---
  await debug('open', 'README.md');
  let reads = 0;
  answers.read = async (...args) => {
    const got = await read(...args);
    if (++reads === 1) {
      put(API2, '# API\n\n追記\n');
      notice();
      await sleep(200);
    }
    return got;
  };
  await debug('open', API2);
  await expectSoon('save:changed-while-opening', text, '# API\n\n追記\n');
  answers.read = read;

  // --- Deleted while something of it is on its way: what comes of that is not said over the note that is open by then ---
  const { trash, createFile } = answers;
  const PNG = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')];
  /** What is on its way when the note goes, and the answer it gets when the next one is there. */
  const late = {
    '': { start: (name) => wc.send('changed', [name]), read },
    ':read-failed': { start: (name) => wc.send('changed', [name]), read: async () => { throw new Error('late read on purpose'); }, logged: /late read on purpose/ },
    ':picture-failed': { start: () => debug('paste', PNG, null), createFile: async () => { throw new Error('late picture on purpose'); }, logged: /late picture on purpose/ },
  };
  for (const [kind, { start, logged: pattern, ...given }] of Object.entries(late)) {
    const name = `late${kind.replace(':', '-')}.md`;
    put(name, '# L\n');
    await debug('open', name);
    await expectSoon(`save:late${kind}:opened`, async () => [await file(), await status()], [name, '保存済み']);
    let [letTrash, letLate] = [null, null];
    answers.trash = async (...args) => {
      const done = await trash(...args);
      await new Promise((resolve) => { letTrash = resolve; });
      return done;
    };
    const deleted = debug('treeAction', 'delete', name);
    await until(() => letTrash, Boolean);
    const [[channel, answer]] = Object.entries(given);
    const usual = answers[channel];
    answers[channel] = async (...args) => {
      if (channel === 'read' && args[1] !== name) return usual(...args);
      await new Promise((resolve) => { letLate = resolve; });
      return answer(...args);
    };
    await start(name);
    await until(() => letLate, Boolean);
    await sleep(300);
    letTrash();
    await deleted;
    await debug('open', API2);
    await expectSoon(`save:late${kind}:next`, async () => [await file(), await status(), await message()], [API2, '保存済み', '']);
    letLate();
    await sleep(500);
    check(`save:late${kind}`, await status() === '保存済み' && await message() === '', `${await status()}, ${await message()}`);
    if (pattern) await logged(`save:late${kind}:logged`, pattern);
    Object.assign(answers, { trash, read, createFile });
  }

  // --- Another folder: written to the old one, before ---
  await type('旧');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, '..', 'other')] });
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await expectSoon('save:folder', async () => [(await debug('state')).tree, disk('texts/API2.md'), await status()], [['other.md'], '# API\n\n追記旧\n', '']);
  check('save:folder:nothing-new', fs.readdirSync(path.join(dir, '..', 'other')).join() === 'other.md', String(fs.readdirSync(path.join(dir, '..', 'other'))));
}

/** Waits for the window to be gone, and the app to end with it. */
async function windowGone(name, tries) {
  await expectSoon(name, () => [BrowserWindow.getAllWindows().length, quits], [0, 1], tries);
}

/** Closing the window, or quitting, right after typing and a press on the button for the theme, which makes it this one. */
const leaving = (name, leave, theme) => async (debug, js, wc) => {
  const { disk, type } = noteTools('leave', debug, js);
  await type('最後');
  // As on a slow disk.
  const { rename } = fs.promises;
  fs.promises.rename = async (from, to) => {
    if (to === settingsFile) await sleep(1000);
    return rename(from, to);
  };
  // The main process hears of the press when it has begun to close the window.
  const pressed = js(`document.querySelector('.settings-bar .theme').click()`);
  leave(BrowserWindow.fromWebContents(wc));
  await pressed;
  await windowGone(`save:${name}:gone`);
  check(`save:${name}:settings`, kept().theme === theme, String(kept().theme));
  check(`save:${name}`, disk(`${name}.md`).endsWith('\n\n最後\n'), JSON.stringify(disk(`${name}.md`)));
};

const UNSAVED = ['保存できていない内容があります。このまま閉じると、その内容は失われます。', ['保存せずに閉じる', 'キャンセル']];
const NO_ANSWER = ['ノートがまだ応答していません（大きなノートの表示を作っている途中かもしれません）。', ['待つ', '保存せずに閉じる']];

/** Closing the window when the text cannot be saved: asks first. */
async function leavingFailed(debug, js, wc, logged) {
  const { disk, type, text } = noteTools('leave', debug, js);
  const win = BrowserWindow.fromWebContents(wc);
  delete process.env.KONAI_NOTE_CONFIRM;
  // A question that cannot be asked must not leave a window that never closes.
  let broken = 0;
  dialog.showMessageBox = async () => { broken++; throw new Error('dialog on purpose'); };
  const save = answers.write;
  const fail = async () => { throw new Error('write on purpose'); };
  answers.write = fail;
  await type('最');
  win.close();
  await expectSoon('save:fail:no-dialog', () => [broken, win.isDestroyed()], [1, false]);
  answers.write = save;
  await type('後');
  await expectSoon('save:fail:no-dialog:goes-on', () => disk('fail.md'), '# F\n\n最後\n');
  const asked = [];
  let answer = 1;
  dialog.showMessageBox = async (_win, { message, buttons }) => { asked.push([message, buttons]); return { response: answer }; };
  answers.write = fail;
  await type('終');
  win.close();
  // A second press while it is being saved changes nothing.
  win.close();
  await expectSoon('save:fail:asks', () => asked, [UNSAVED]);
  await expectSoon('save:fail:stays', async () => [win.isDestroyed(), await text()], [false, '# F\n\n最後終\n']);
  answer = 0;
  win.close();
  await windowGone('save:fail:gone');
  check('save:fail:asked-again', asked.length === 2 && disk('fail.md') === '# F\n\n最後\n', `${asked.length}, ${JSON.stringify(disk('fail.md'))}`);
  answers.write = save;
  await logged('save:fail:logged', /write on purpose/);
}

/** Closing the window when the save does not end: waits as long as the person wants. */
async function leavingHung(debug, js, wc) {
  const { disk, type, text } = noteTools('leave', debug, js);
  const win = BrowserWindow.fromWebContents(wc);
  delete process.env.KONAI_NOTE_CONFIRM;
  const asked = [];
  let answer = 0;
  dialog.showMessageBox = async (_win, { message, buttons, defaultId, cancelId }) => { asked.push([message, buttons, defaultId, cancelId]); return { response: answer }; };
  const question = [...NO_ANSWER, 0, 0];
  const save = answers.write;
  answers.write = () => new Promise(() => {});
  await type('終');
  win.close();
  win.close();
  await expectSoon('save:hang:asks', () => asked, [question]);
  await expectSoon('save:hang:stays', async () => [win.isDestroyed(), await text()], [false, '# H\n\n終\n']);
  answer = 1;
  await expectSoon('save:hang:asks-again', () => asked, [question, question], 100);
  await windowGone('save:hang:gone');
  check('save:hang', disk('hang.md') === '# H\n', JSON.stringify(disk('hang.md')));
  answers.write = save;
}

/** Closing the window when the page stands still for a while: it closes when the page answers, and nothing is lost. */
async function leavingFrozen(debug, js, wc) {
  const { disk, type } = noteTools('leave', debug, js);
  const win = BrowserWindow.fromWebContents(wc);
  delete process.env.KONAI_NOTE_CONFIRM;
  const asked = [];
  let taken = 0;
  dialog.showMessageBox = async (_win, { message, buttons, signal }) => {
    asked.push([message, buttons]);
    if (asked.length === 1) return { response: 0 };
    // The second one is still on the screen when the page answers.
    await new Promise((resolve) => { signal.addEventListener('abort', resolve); });
    taken++;
    return { response: 0 };
  };
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await type('最後');
  await js(`(() => { setTimeout(() => { const end = performance.now() + 11000; while (performance.now() < end); }); })()`);
  await sleep(200);
  // Pressed while the page does not hear it.
  wc.sendInputEvent({ type: 'keyDown', keyCode: 'a' });
  wc.sendInputEvent({ type: 'char', keyCode: 'a' });
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'a' });
  win.close();
  await expectSoon('save:frozen:gone', () => [BrowserWindow.getAllWindows().length, quits], [0, 1], 200);
  check('save:frozen:asked', JSON.stringify(asked) === JSON.stringify([NO_ANSWER, NO_ANSWER]) && taken === 1, JSON.stringify([asked, taken]));
  check('save:frozen', disk('frozen.md') === '# Z\n\n最後a\n', JSON.stringify(disk('frozen.md')));
}

async function outside(debug, js, wc, logged) {
  const { dir, disk, put, stamp, type, bar, text, file, dirty, status, startComposition, endComposition } = noteTools('outside', debug, js);
  const tree = async () => (await debug('state')).tree;
  const pressButton = (label) => js(`[...document.querySelectorAll('.bar button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);

  // --- Nothing unsaved: the note follows ---
  await debug('open', 'docs/api.md');
  put('docs/api.md', '# 外から\n');
  await expectSoon('outside:reload', async () => [await text(), await bar(), await dirty(), await js(`document.querySelectorAll('.content .milkdown').length`)], ['# 外から\n', null, false, 1]);
  await type('私');
  await expectSoon('outside:own-save', () => disk('docs/api.md'), '# 外から\n\n私\n');
  // Its notice comes and changes nothing: the editor is the same one, and no bar is there.
  await js(`document.querySelector('.content .milkdown').id = 'same'; 0`);
  await sleep(700);
  await expectSoon('outside:own-save:nothing', async () => [await bar(), await status(), await js(`!!document.querySelector('#same')`)], [null, '保存済み', true]);

  await debug('open', 'long.md');
  const long = disk('long.md');
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  press(wc, 'Home', ['control']);
  press(wc, 'Down');
  press(wc, 'End');
  await sleep(200);
  await js(`document.querySelector('.note-scroll').scrollTop = 900; 0`);
  put('long.md', long.replace('80 行目', '80 行目（外）'));
  await expectSoon('outside:reload:place', async () => [(await text()).includes('（外）'), await js(`document.querySelector('.note-scroll')?.scrollTop`)], [true, 900]);
  await wc.insertText('印');
  await expectSoon('outside:reload:cursor', () => disk('long.md'), long.replace('80 行目', '80 行目（外）').replace('2 行目', '2 行目印'));
  put('long.md', '短い\n');
  await expectSoon('outside:reload:shorter', text, '短い\n');
  await wc.insertText('末');
  await expectSoon('outside:reload:shorter:cursor', () => disk('long.md'), '短い末\n');

  await startComposition();
  put('long.md', '変換のあと\n');
  await sleep(1000);
  check('outside:composing:waits', await text() === '短い末\n', JSON.stringify(await text()));
  await endComposition();
  await expectSoon('outside:composing:after', text, '変換のあと\n');

  // --- Something unsaved: the person is asked ---
  await debug('open', 'docs/api.md');
  await type('X');
  put('docs/api.md', '# 外 1\n');
  await expectSoon('outside:ask', bar, 'changed');
  await shot(wc, 'bar-changed');
  await pressButton('自分の内容を残す');
  await expectSoon('outside:keep', async () => [await bar(), disk('docs/api.md'), await text()], [null, '# 外から\n\n私X\n', '# 外から\n\n私X\n']);
  await type('X');
  put('docs/api.md', '# 外 2\n');
  await expectSoon('outside:ask:again', bar, 'changed');
  await debug('barAction', 'reload');
  await expectSoon('outside:reload-mine', async () => [await bar(), await text(), disk('docs/api.md'), await dirty()], [null, '# 外 2\n', '# 外 2\n', false]);
  await type('X');
  put('docs/api.md', '# 外 3\n');
  await expectSoon('outside:ask:ctrl-s', bar, 'changed');
  press(wc, 'S', ['control']);
  await expectSoon('outside:ctrl-s-keeps', async () => [await bar(), disk('docs/api.md')], [null, '# 外 2\n\nX\n']);
  // The other one takes its change back: nothing is left to ask, and saving goes on.
  await type('X');
  put('docs/api.md', '# 外 4\n');
  await expectSoon('outside:ask:taken-back', bar, 'changed');
  put('docs/api.md', '# 外 2\n\nX\n');
  await expectSoon('outside:taken-back', async () => [await bar(), disk('docs/api.md')], [null, '# 外 2\n\nXX\n']);

  // --- Gone ---
  await type('Y');
  fs.rmSync(path.join(dir, 'docs', 'api.md'));
  await expectSoon('outside:missing', async () => [await bar(), await text(), await file()], ['missing', '# 外 2\n\nXXY\n', 'docs/api.md']);
  await shot(wc, 'bar-missing');
  await sleep(1200);
  check('outside:missing:not-written', disk('docs/api.md') === null, JSON.stringify(disk('docs/api.md')));
  await pressButton('このまま保存する');
  await expectSoon('outside:missing:save', async () => [await bar(), disk('docs/api.md'), await status()], [null, '# 外 2\n\nXXY\n', '保存済み']);
  await type('Z');
  await expectSoon('outside:missing:goes-on', () => disk('docs/api.md'), '# 外 2\n\nXXYZ\n');
  // With its folder, and nothing typed: it can be saved again, or left.
  await debug('open', 'gone/a.md');
  fs.rmSync(path.join(dir, 'gone'), { recursive: true });
  await expectSoon('outside:missing-folder', async () => [await bar(), await text(), (await tree()).filter((p) => p.startsWith('gone'))], ['missing', '# G\n', []]);
  await debug('barAction', 'save');
  await expectSoon('outside:missing-folder:save', async () => [await bar(), disk('gone/a.md')], [null, '# G\n']);
  fs.rmSync(path.join(dir, 'gone'), { recursive: true });
  await expectSoon('outside:missing-folder:again', bar, 'missing');
  await debug('open', 'docs/api.md');
  await expectSoon('outside:missing-folder:left', async () => [await file(), disk('gone/a.md'), await bar()], ['docs/api.md', null, null]);

  // --- Not a note any more ---
  put('docs/api.md', Buffer.from([0x93, 0xfa, 0x96, 0x7b]));
  await expectSoon('outside:not-utf8', async () => [await js(NOTICE), (await debug('state')).kind], ['UTF-8 ではないので開けません', 'notUtf8']);

  // --- The list ---
  put('docs/new.md', '');
  await expectSoon('outside:list:new', async () => (await tree()).filter((p) => p.startsWith('docs/')), ['docs/api.md', 'docs/new.md']);
  fs.rmSync(path.join(dir, 'docs', 'new.md'));
  await expectSoon('outside:list:gone', async () => (await tree()).filter((p) => p.startsWith('docs/')), ['docs/api.md']);
  fs.renameSync(path.join(dir, 'docs'), path.join(dir, 'texts'));
  await expectSoon('outside:list:folder', async () => (await tree()).filter((p) => /^(docs|texts)/.test(p)), ['texts']);
  // A save does not build the list anew: a press on a row that takes a while is still a press on it.
  await debug('open', 'README.md');
  await js(`document.querySelector('.tree [data-path="README.md"]').id = 'row-kept'; 0`);
  const old = stamp('README.md');
  await type('押');
  await until(() => stamp('README.md'), (now) => now !== old);
  await sleep(700);
  check('outside:list:kept', await js(`!!document.querySelector('#row-kept')`), 'the rows were made anew');

  await swaps(debug, js, wc);

  // --- Another folder is followed instead ---
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, 'texts')] });
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await expectSoon('outside:folder', tree, ['api.md']);
  put('texts/more.md', '');
  await expectSoon('outside:folder:followed', tree, ['api.md', 'more.md']);

  // --- The folder itself is moved away and put back. Windows may keep it where it is, as it is being followed ---
  if (process.platform === 'win32') return;
  await debug('open', 'more.md');
  const lost = () => js(`document.querySelector('.watch-lost').checkVisibility()`);
  await expectSoon('outside:folder:lost:not-yet', async () => [await file(), await lost()], ['more.md', false]);
  fs.renameSync(path.join(dir, 'texts'), path.join(dir, 'away'));
  await expectSoon('outside:folder:lost', lost, true);
  fs.renameSync(path.join(dir, 'away'), path.join(dir, 'texts'));
  await click(wc, '.watch-lost button');
  await expectSoon('outside:folder:again', async () => [await lost(), await bar(), await text()], [false, null, '']);
  put('texts/more.md', '戻った\n');
  put('texts/last.md', '');
  await expectSoon('outside:folder:again:followed', async () => [await text(), await tree()], ['戻った\n', ['api.md', 'last.md', 'more.md']]);
}

/**
 * A folder is gone, and at once something else has its name: Node's own watcher for all folders ends the app at that on
 * Linux, or is deaf to them from then on. For the step outside.
 */
async function swaps(debug, js, wc) {
  const { dir, put, bar, text } = noteTools('outside', debug, js);
  const at = (rel) => path.join(dir, rel);
  const tree = async () => (await debug('state')).tree;
  /** The note is followed, and so is the list, there and at the top. */
  const goesOn = async (name, folder) => {
    await debug('open', `${folder}/n.md`);
    put(`${folder}/n.md`, `${name}\n`);
    await expectSoon(`outside:swap:${name}:note`, async () => [await text(), await bar()], [`${name}\n`, null]);
    for (const rel of [`${folder}/later.md`, 'texts/later.md', 'later.md']) {
      await debug('open', rel.startsWith('texts/') ? 'texts/api.md' : `${folder}/n.md`);
      put(rel, '');
      await expectSoon(`outside:swap:${name}:list:${rel}`, async () => (await tree()).includes(rel), true);
      await persist(() => fs.rmSync(at(rel)));
      await expectSoon(`outside:swap:${name}:list:${rel}:gone`, async () => (await tree()).includes(rel), false);
    }
  };
  /**
   * On Windows a file that is being read holds its folder, for a moment. Not rmSync's own maxRetries: nothing goes on here
   * while that waits, and it may be this app that reads. When it works at once, nothing else runs in between.
   */
  const persist = async (run) => {
    for (let left = 20; ; left--) {
      try {
        return run();
      } catch (cause) {
        if (left === 0) throw cause;
      }
      await sleep(50);
    }
  };
  const git = (...args) => {
    const done = spawnSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8' });
    if (done.status !== 0) throw new Error(`git ${args[0]}: ${done.error?.message ?? done.stderr}`);
  };

  put('texts/api.md', '# API\n');
  fs.mkdirSync(at('one/in'), { recursive: true });
  put('one/in/n.md', 'n\n');
  await expectSoon('outside:swap:new', async () => (await tree()).includes('one'), true);
  await goesOn('new', 'one/in');
  await persist(() => fs.renameSync(at('one'), at('two')));
  put('one', 'a file\n');
  await expectSoon('outside:swap:renamed:list', async () => (await tree()).filter((p) => /^(one|two)$/.test(p)).sort(), ['one', 'two']);
  await expectSoon('outside:swap:renamed:missing', bar, 'missing');
  await goesOn('renamed', 'two/in');

  await persist(() => fs.rmSync(at('two'), { recursive: true, force: true }));
  await persist(() => fs.mkdirSync(at('two/in'), { recursive: true }));
  put('two/in/n.md', 'made again\n');
  await expectSoon('outside:swap:made-again', async () => [await text(), await bar()], ['made again\n', null]);
  await goesOn('made-again', 'two/in');

  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'a folder');
  git('branch', 'folder');
  git('rm', '-q', '-r', 'two');
  put('two', 'a file\n');
  git('add', '.');
  git('commit', '-q', '-m', 'a file');
  // The note that was open is gone meanwhile, or is seen again before that is noticed.
  git('checkout', '-q', 'folder');
  await expectSoon('outside:swap:git', async () => [await text(), await bar()], ['made-again\n', null]);
  await goesOn('git', 'two/in');

  // --- More folders than there are watchers: said, and tried again when it is asked for ---
  if (process.platform !== 'linux') return;
  const lost = () => js(`document.querySelector('.watch-lost').checkVisibility()`);
  const { watch } = fs;
  let left = 2;
  fs.watch = (...args) => {
    if (left-- > 0) return watch(...args);
    throw Object.assign(new Error('ENOSPC on purpose'), { code: 'ENOSPC' });
  };
  check('outside:swap:limit:not-yet', !await lost(), 'is lost');
  for (const name of ['m1', 'm2', 'm3']) fs.mkdirSync(at(name));
  await expectSoon('outside:swap:limit', lost, true);
  await click(wc, '.watch-lost button');
  await sleep(300);
  await expectSoon('outside:swap:limit:in-vain', lost, true);
  fs.watch = watch;
  await click(wc, '.watch-lost button');
  await expectSoon('outside:swap:limit:again', lost, false);
  await goesOn('limit', 'two/in');
}

async function view(debug, js, wc, logged) {
  const { dir, disk, put, stamp, type, bar, text, dirty, status } = noteTools('view', debug, js);
  const viewNow = async () => (await debug('state')).view;
  const RIGHT = '.content .note-scroll .ProseMirror';
  const right = () => js(`document.querySelector('${RIGHT}')?.textContent ?? null`);
  const pressed = () => js(`[...document.querySelectorAll('.views button')].map((b) => [b.textContent, b.getAttribute('aria-pressed'), b.disabled])`);
  const notice = () => js(`document.querySelector('.view-notice').textContent`);
  const composition = (kind, at = '.source .cm-content') => js(`document.querySelector('.content ${at}').dispatchEvent(new CompositionEvent(${JSON.stringify(kind)}, { bubbles: true, data: '' }))`);
  const tell = (file) => wc.send('changed', [file]);
  const keys = async (...names) => {
    for (const name of names) {
      const parts = name.split('+');
      const key = parts.pop();
      wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: parts });
      if (key === 'Enter') wc.sendInputEvent({ type: 'char', keyCode: '\r', modifiers: parts });
      wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: parts });
      await sleep(50);
    }
  };

  // --- Going round the views changes nothing ---
  for (const name of fs.readdirSync(path.join(dir, 'same')).sort()) {
    const file = `same/${name}`;
    const [whole, before] = [disk(file), stamp(file)];
    await debug('open', file);
    const seen = [];
    for (const next of ['source', 'split', 'preview']) {
      await debug('setView', next);
      if (next === 'split') await until(right, (t) => t !== null);
      const state = await debug('state');
      seen.push(state.view, state.text === whole, state.dirty);
    }
    press(wc, 'S', ['control']);
    await expectSoon(`view:same:${name}`, async () => [seen, await status(), disk(file) === whole, stamp(file) === before], [['source', true, false, 'split', true, false, 'preview', true, false], '保存済み', true, true]);
  }

  // --- Front matter is not in the preview, and that is said; a rule at the top is no front matter ---
  const LINE = '.content .front-matter';
  const line = () => js(`(() => { const e = document.querySelector('${LINE}'); return e?.checkVisibility() ? [...e.children].map((c) => c.textContent) : null; })()`);
  const SAID = ['このノートには front matter（先頭の設定）があります。ソース表示で見られます', 'ソースで見る'];
  await debug('open', 'front.md');
  const front = disk('front.md');
  await expectSoon('view:front-matter:said', async () => [await line(), (await right()).includes('title'), await js(`!!document.querySelector('.content .note-body .front-matter')`)], [SAID, false, false]);
  await shot(wc, 'front-matter');
  for (const theme of ['light', 'dark']) {
    const got = await js(`(() => {
      const html = document.documentElement; const before = html.dataset.theme; html.dataset.theme = '${theme}';
      const light = (color) => { const [r, g, b] = color.match(/[\\d.]+/g).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ground = light(getComputedStyle(document.querySelector('.main')).backgroundColor);
      const all = [...document.querySelectorAll('${LINE} > *')].map((e) => { const ink = light(getComputedStyle(e).color); return (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05); });
      html.dataset.theme = before;
      return all;
    })()`);
    check(`view:front-matter:readable:${theme}`, got.length === 2 && got.every((contrast) => contrast >= 4.5), String(got));
  }
  await type('打');
  await expectSoon('view:front-matter:body-edited', () => disk('front.md'), front.replace(/\n$/, '打\n'));
  // With the keyboard, from far down in the note: the top of the source, where it can be typed at once.
  await js(`document.querySelector('.note-scroll').scrollTop = 1e6; document.querySelector('${LINE} button').focus()`);
  await keys('Enter');
  await expectSoon('view:front-matter:source', async () => [await viewNow(), await line(), await js(`document.querySelector('.source .cm-scroller')?.scrollTop < 50 && document.activeElement === document.querySelector('.source .cm-content')`)], ['source', null, true]);
  await js(`document.execCommand('insertText', false, 'x: 1')`);
  await expectSoon('view:front-matter:cursor', () => disk('front.md').startsWith('x: 1---\n'), true);
  press(wc, 'Z', ['control']);
  await expectSoon('view:front-matter:cursor:undone', () => disk('front.md'), front.replace(/\n$/, '打\n'));
  await debug('setView', 'split');
  await expectSoon('view:front-matter:split', async () => [(await right())?.includes('見出し'), await line()], [true, null]);
  await debug('setView', 'preview');
  await expectSoon('view:front-matter:back', line, SAID);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('view:front-matter:english', line, ['This note has front matter (settings at its top). It is shown in the source view', 'Show Source']);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('view:front-matter:japanese', line, SAID);
  // Taken out and put in by another program.
  put('front.md', '# 無い\n');
  tell('front.md');
  await expectSoon('view:front-matter:gone', async () => [await right(), await line()], ['無い', null]);

  await debug('open', 'rule.md');
  const [rule, ruleBefore] = [disk('rule.md'), stamp('rule.md')];
  await expectSoon('view:rule:all-shown', async () => [await js(`[...document.querySelectorAll('${RIGHT} > :is(h1, p)')].map((e) => e.textContent)`), await js(`document.querySelectorAll('${RIGHT} hr').length`), await line(), await text() === rule], [['Title', 'some text', 'more'], 2, null, true]);
  press(wc, 'S', ['control']);
  await expectSoon('view:rule:not-written', async () => [await status(), stamp('rule.md') === ruleBefore], ['保存済み', true]);
  // Blocks with no blank line between them get one, as anywhere (docs/roundtrip.md). The top stays as it is.
  await type('打');
  await expectSoon('view:rule:edited', () => disk('rule.md'), rule.replace('more', '\nmore打'));

  // --- The source is saved as it is typed ---
  await debug('open', 'README.md');
  const readme = disk('README.md');
  await shot(wc, 'view-preview');
  await debug('setView', 'source');
  await expectSoon('view:source:panes', () => js(`[document.querySelectorAll('.content .source').length, document.querySelectorAll('.content .ProseMirror').length]`), [1, 0]);
  await shot(wc, 'view-source');
  await type('S');
  await expectSoon('view:source:saved', async () => [disk('README.md'), await dirty()], [`${readme}S`, false]);
  await debug('setView', 'preview');
  await expectSoon('view:source:in-preview', async () => [(await right()).endsWith('S'), await text(), await dirty()], [true, `${readme}S`, false]);
  // Typed in the preview, seen in the source.
  await type('P');
  await debug('setView', 'source');
  await expectSoon('view:preview:in-source', async () => [(await text()).includes('SP'), disk('README.md') === await text()], [true, true]);

  // --- Side by side ---
  await debug('setView', 'split');
  await until(right, Boolean);
  await type('T');
  await expectSoon('view:split:follows', async () => (await right()).includes('SPT'), true);
  await expectSoon('view:split:right-readonly', () => js(`document.querySelector('${RIGHT}')?.getAttribute('contenteditable')`), 'false');
  await expectSoon('view:split:saved', async () => [disk('README.md').includes('SPT'), await dirty()], [true, false]);
  await shot(wc, 'view-split');
  await composition('compositionstart');
  await type('漢');
  await sleep(1500);
  check('view:composing:waits', !disk('README.md').includes('漢') && !(await right()).includes('漢') && await status() === '未保存', JSON.stringify([disk('README.md').slice(-20), (await right()).slice(-20), await status()]));
  await composition('compositionend');
  await expectSoon('view:composing:after', async () => [disk('README.md').includes('SPT漢'), (await right()).includes('SPT漢')], [true, true]);

  // A conversion whose end never comes does not keep the view from changing.
  await composition('compositionstart');
  await type('字');
  await debug('setView', 'preview');
  await expectSoon('view:composing:switch', async () => [await viewNow(), (await text()).includes('漢字')], ['preview', true]);
  // Nor does it keep the next pane from being saved, or the right side from being made.
  await composition('compositionstart', '.ProseMirror');
  await type('留');
  await debug('setView', 'split');
  await expectSoon('view:composing:lost:right', async () => (await right())?.includes('留'), true);
  await type('後');
  await expectSoon('view:composing:lost:saved', async () => [disk('README.md').includes('後'), await dirty()], [true, false]);

  // --- What was typed is on the disk before a preview is made: that stops the page for long ---
  await debug('setView', 'source');
  const write = answers.write;
  answers.write = async (...args) => { await sleep(300); return write(...args); };
  await js(`(() => {
    window.atMaking = [];
    window.making = new MutationObserver((changes) => { for (const c of changes) for (const n of c.addedNodes) if (n.className === 'loading') atMaking.push(document.querySelector('.save-state').textContent); });
    making.observe(document.querySelector('.note-scroll'), { childList: true });
  })()`);
  await type('先');
  await debug('setView', 'preview');
  check('view:saved-before-the-preview', (await js(`atMaking.join()`)) === '保存済み' && disk('README.md').includes('先'), `${await js(`atMaking.join()`)}, ${JSON.stringify(disk('README.md').slice(-20))}`);
  answers.write = write;
  await js(`making.disconnect()`);

  // --- A conversion begun while the note is saved for another view goes on in the source, which stays ---
  await debug('setView', 'source');
  await type('起');
  answers.write = async (...args) => {
    answers.write = write;
    await composition('compositionstart');
    return write(...args);
  };
  await debug('setView', 'split');
  await type('換');
  await sleep(1500);
  check('view:composing:pane-kept', !disk('README.md').includes('換') && await status() === '未保存', JSON.stringify([disk('README.md').slice(-20), await status()]));
  await composition('compositionend');
  await expectSoon('view:composing:pane-kept:after', async () => [disk('README.md').includes('起換'), await dirty()], [true, false]);
  await debug('setView', 'preview');
  // But not over what others have written: the question is still there after the switch.
  await debug('setView', 'source');
  await type('問');
  put('README.md', '# 外\n');
  tell('README.md');
  await expectSoon('view:switch:ask', bar, 'changed');
  await debug('setView', 'preview');
  await expectSoon('view:switch:ask:stays', async () => [await viewNow(), await bar(), disk('README.md'), (await text()).includes('問')], ['preview', 'changed', '# 外\n', true]);
  await debug('barAction', 'keep');
  await expectSoon('view:switch:ask:keep', async () => [await bar(), disk('README.md').includes('問')], [null, true]);

  // --- A right side that cannot be made is said ---
  await js(`(() => { window.realAppend = Element.prototype.append; Element.prototype.append = function (...nodes) { if (this.className === 'loading') throw new Error('preview on purpose'); return realAppend.apply(this, nodes); }; })()`);
  await debug('setView', 'split');
  const failed = () => js(`document.querySelector('.note-scroll .notice')?.textContent ?? null`);
  await expectSoon('view:split:failed', failed, '表示を切り替えられませんでした');
  await logged('view:split:failed:logged', /preview on purpose/);
  await debug('setView', 'preview');
  const message = () => js(`document.querySelector('.message').textContent`);
  await expectSoon('view:preview:failed', async () => [await viewNow(), await message()], ['split', '表示を切り替えられませんでした']);
  await logged('view:preview:failed:logged', /preview on purpose/);
  await js(`(() => { Element.prototype.append = realAppend; })()`);
  await type('直');
  await expectSoon('view:split:failed:over', async () => [await failed(), (await right())?.includes('直'), await status(), await message()], [null, true, '保存済み', '']);

  // --- Mixed line endings: only the line that was typed in changes ---
  for (const [next, mark, whole] of [['source', 'X', 'one\r\n\r\ntwo\n\nthree\r\nX'], ['preview', 'Y', null]]) {
    await debug('setView', next);
    put('mixed.md', 'one\r\n\r\ntwo\n\nthree\r\n');
    await debug('open', 'mixed.md');
    await type(mark);
    await expectSoon(`view:mixed:${next}`, async () => [disk('mixed.md'), await text() === disk('mixed.md')], [whole ?? 'one\r\n\r\ntwo\n\nthreeY\r\n', true]);
    await debug('open', 'README.md');
  }
  await debug('setView', 'split');

  await debug('open', 'long.md');
  await expectSoon('view:kept-for-the-next', viewNow, 'split');
  await until(right, Boolean);
  const ratio = (selector) => js(`(() => { const e = document.querySelector('${selector}'); return e && e.scrollTop / (e.scrollHeight - e.clientHeight); })()`);
  const LEFT = '.source .cm-scroller';
  await js(`(() => { const e = document.querySelector('${LEFT}'); e.scrollTop = (e.scrollHeight - e.clientHeight) / 2; })()`);
  // The left one finds out how tall its lines are as it goes: its place is a little off the middle.
  await expectSoon('view:split:scroll', async () => { const [l, r] = [await ratio(LEFT), await ratio('.note-scroll')]; return [Math.abs(l - 0.5) < 0.1, Math.abs(l - r) < 0.02]; }, [true, true]);
  // It moves the right by itself while it finds that out; when it is still, so is the right.
  const place = () => js(`document.querySelector('${LEFT}')?.scrollTop`);
  let before = null;
  const left = await until(place, (now) => { const still = now === before; before = now; return still; });
  await until(async () => {
    await js(`document.querySelector('.note-scroll').scrollTop = 0; 0`);
    await sleep(300);
    return ratio('.note-scroll');
  }, (r) => r === 0, 10);
  check('view:split:scroll:one-way', typeof left === 'number' && await place() === left && await ratio('.note-scroll') === 0, `${left}, ${await place()}, ${await ratio('.note-scroll')}`);

  // --- In another view, the same place is on the screen, and what is typed goes in there ---
  await debug('setView', 'source');
  const middle = [];
  await js(`document.querySelector('.source .cm-content').focus()`);
  for (const [next, scroller, mark] of [['preview', '.note-scroll', '甲'], ['source', LEFT, '乙']]) {
    await debug('setView', next);
    middle.push(Math.abs(await until(() => ratio(scroller), (r) => Math.abs(r - 0.5) < 0.1) - 0.5) < 0.1);
    await wc.insertText(mark);
    await until(text, (t) => t.includes(mark));
    const line = Number(/(\d+) 行目/.exec((await text()).slice((await text()).indexOf(mark)))?.[1]);
    middle.push(line > 25 && line < 50);
  }
  check('view:place', middle.every(Boolean), `${middle}, ${JSON.stringify((await text()).slice(200, 700))}`);

  // --- What stands round the text, and single returns, are kept ---
  await debug('setView', 'source');
  await debug('open', 'windows.md');
  await expectSoon('view:source:front-matter', () => js(`document.querySelector('.source .cm-line')?.textContent`), '---');
  await type('X');
  await expectSoon('view:source:bom-crlf', async () => [disk('windows.md'), await text() === disk('windows.md')], ['\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\nX', true]);
  await js(`(() => { const data = new DataTransfer(); data.setData('text/plain', 'a\\r\\nb'); document.querySelector('.source .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
  await expectSoon('view:source:pasted-lines', () => disk('windows.md').endsWith('Xa\r\nb'), true);
  await debug('open', 'return.md');
  await type('X');
  await expectSoon('view:source:single-return', () => disk('return.md'), 'one\rtwo\n\nthree\nX');

  // --- Changed outside: the note follows, or asks ---
  await debug('open', 'long.md');
  const long = disk('long.md');
  await js(`document.querySelector('.source .cm-content').focus()`);
  await keys('control+Home', 'Down', 'Down', 'End');
  await js(`document.querySelector('.source .cm-scroller').scrollTop = 900; 0`);
  // Until the lines there are drawn.
  await until(() => js(`(() => { const r = document.querySelector('.source .cm-scroller')?.getBoundingClientRect(); return !!r && !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.cm-line'); })()`), Boolean);
  put('long.md', long.replace('80 行目', '80 行目（外）'));
  tell('long.md');
  await expectSoon('view:source:reload', async () => [(await text()).includes('（外）'), await dirty(), await bar(), await js(`document.querySelector('.source .cm-scroller')?.scrollTop`)], [true, false, null, 900]);
  await wc.insertText('印');
  await expectSoon('view:source:reload:cursor', () => disk('long.md'), long.replace('80 行目', '80 行目（外）').replace('2 行目', '2 行目印'));
  await type('私');
  put('long.md', '外\n');
  tell('long.md');
  await expectSoon('view:source:ask', bar, 'changed');
  press(wc, 'S', ['control']);
  await expectSoon('view:source:ctrl-s-keeps', async () => [await bar(), disk('long.md').endsWith('私')], [null, true]);
  await debug('setView', 'split');
  await type('も');
  put('long.md', '外 2\n');
  tell('long.md');
  await expectSoon('view:split:ask', bar, 'changed');
  await debug('barAction', 'reload');
  await expectSoon('view:split:reload', async () => [await bar(), await text(), await dirty(), await right()], [null, '外 2\n', false, '外 2']);

  // --- Saved at once when the window loses the focus; the wait grows with the cost ---
  await debug('setView', 'preview');
  await js(`(() => {
    window.realTimeout = window.setTimeout;
    window.waits = [];
    window.setTimeout = (run, ms, ...args) => { if (ms >= 800) { waits.push(ms); return 0; } return realTimeout.call(window, run, ms, ...args); };
  })()`);
  await type('幕');
  await expectSoon('view:wait:short', () => js(`waits.at(-1)`), 800);
  await js(`window.dispatchEvent(new Event('blur'))`);
  await expectSoon('view:blur', async () => [disk('long.md').includes('幕'), await dirty()], [true, false]);
  await js(`(() => { window.realNow = performance.now; let more = 0; performance.now = () => realNow.call(performance) + (more += 150); })()`);
  await type('遅');
  await dirty();
  await type('い');
  await js(`(() => { performance.now = realNow; })()`);
  await expectSoon('view:wait:long', () => js(`waits.at(-1)`), 2500);
  press(wc, 'S', ['control']);
  await expectSoon('view:wait:ctrl-s', () => disk('long.md').includes('遅い'), true);
  await js(`(() => { window.setTimeout = realTimeout; })()`);

  // --- The buttons, the key and the menu ---
  await debug('open', 'README.md');
  const [P, S, B] = ['プレビュー', 'ソース', '並べる'];
  const buttons = (on, ...off) => [P, S, B].map((label) => [label, String(label === on), off.includes(label)]);
  await expectSoon('view:buttons', pressed, buttons(P));
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await click(wc, '.views button:nth-child(2)');
  await expectSoon('view:buttons:press', async () => [await viewNow(), await pressed(), await js(`document.activeElement.classList.contains('cm-content')`)], ['source', buttons(S), true]);
  await keys('control+/', 'control+/');
  await expectSoon('view:key', async () => [await viewNow(), await pressed()], ['preview', buttons(P)]);
  menuItem(wc, '表示', B);
  await expectSoon('view:menu', viewNow, 'split');
  menuItem(wc, '表示', P);
  await expectSoon('view:menu:preview', viewNow, 'preview');
  // The keyboard stays where it was when that is not the note.
  await js(`document.querySelector('.tree').focus()`);
  await keys('control+/');
  await expectSoon('view:focus:list', async () => [await viewNow(), await js(`document.activeElement === document.querySelector('.tree')`)], ['source', true]);
  // Tab indents; after Esc it leaves the source.
  await js(`document.querySelector('.source .cm-content').focus()`);
  const firstLine = () => js(`document.querySelector('.source .cm-line').textContent`);
  const first = await firstLine();
  await keys('Tab');
  await expectSoon('view:source:tab', async () => [await firstLine(), await js(`document.activeElement.classList.contains('cm-content')`)], [`  ${first}`, true]);
  await keys('shift+Tab');
  await expectSoon('view:source:shift-tab', async () => [await firstLine(), await dirty()], [first, false]);
  await keys('Escape', 'Tab');
  await expectSoon('view:source:esc-tab', async () => [await js(`document.activeElement.classList.contains('cm-content')`), await dirty()], [false, false]);
  await debug('setView', 'preview');

  // --- Find, in the preview ---
  const find = () => js(`(() => { const b = document.querySelector('.find-bar'); return b && [b.querySelector('input').value, b.querySelector('.count').textContent, CSS.highlights.size, document.activeElement === b.querySelector('input')]; })()`);
  await debug('open', 'find.md');
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await keys('control+F');
  await expectSoon('view:find:open', find, ['', '', 0, true]);
  await wc.insertText('api');
  await expectSoon('view:find:typed', find, ['api', '1 / 306', 2, true]);
  await shot(wc, 'view-find');
  await keys('Enter');
  await expectSoon('view:find:next', find, ['api', '2 / 306', 2, true]);
  await keys('shift+Enter', 'shift+Enter');
  await expectSoon('view:find:before', find, ['api', '306 / 306', 2, true]);
  /** Whether the match that is shown as the current one is on the screen. */
  const currentSeen = () => js(`(() => {
    const [range] = CSS.highlights.get('find-current') ?? [];
    const line = range?.startContainer.parentElement?.closest('.cm-line');
    if (!line) return null;
    const [r, box] = [range.getBoundingClientRect(), document.querySelector('.note-scroll').getBoundingClientRect()];
    return [range.toString().toLowerCase(), line.textContent, r.height > 0 && r.top >= box.top && r.bottom <= box.bottom];
  })()`);
  await expectSoon('view:find:far', currentSeen, ['api', 'api(300);', true]);
  await js(`document.querySelector('.find-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))`);
  await sleep(200);
  check('view:find:composing', (await find())[1] === '306 / 306', String(await find()));
  await type('api');
  await expectSoon('view:find:changed', async () => (await find())[1], '306 / 307');
  await keys('Escape');
  await expectSoon('view:find:closed', async () => [await find(), await js(`[CSS.highlights.size, document.activeElement === document.querySelector('.content .ProseMirror')]`)], [null, [0, true]]);
  // Esc in the text closes it as well, and leaves the keyboard there.
  await keys('control+F');
  await expectSoon('view:find:esc-in-text:open', async () => (await find()) !== null, true);
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await keys('Escape');
  await expectSoon('view:find:esc-in-text', async () => [await find(), await js(`document.activeElement === document.querySelector('.content .ProseMirror')`)], [null, true]);
  // Back to the note, also when its editor is another one by then.
  await expectSoon('view:find:reload:saved', dirty, false);
  await keys('control+F');
  put('find.md', '# 新しい\n');
  tell('find.md');
  await expectSoon('view:find:reload', text, '# 新しい\n');
  await keys('Escape');
  await expectSoon('view:find:reload:focus', async () => [await find(), await js(`document.activeElement === document.querySelector('.content .ProseMirror')`)], [null, true]);
  await debug('open', 'same/ai-doc.md');
  const count = await debug('find', 'api');
  check('view:find:debug', count > 0 && await js(`CSS.highlights.size > 0`), String(count));
  await expectSoon('view:find:not-dirty', async () => [await dirty(), await text() === disk('same/ai-doc.md')], [false, true]);
  // Under a question about the note, not over it.
  await type('。');
  put('same/ai-doc.md', '# 外\n');
  await expectSoon('view:find:bar', async () => [await bar(), await js(`document.querySelector('.find-bar')?.getBoundingClientRect().top >= document.querySelector('.bar')?.getBoundingClientRect().bottom`)], ['changed', true]);
  await debug('barAction', 'keep');
  await expectSoon('view:find:bar:kept', bar, null);
  // --- And in the source ---
  await debug('setView', 'source');
  await expectSoon('view:find:gone-with-the-view', async () => [await find(), await js(`CSS.highlights.size`)], [null, 0]);
  menuItem(wc, '編集', '検索');
  await expectSoon('view:find:source', () => js(`document.activeElement === document.querySelector('.source .cm-search [name=search]')`), true);
  await wc.insertText('api');
  // CodeMirror's input looks for a key.
  await keys('Right');
  await expectSoon('view:find:source:marked', () => js(`document.querySelectorAll('.source .cm-searchMatch').length > 0`), true);
  await shot(wc, 'view-find-source');
  await keys('Escape');
  await expectSoon('view:find:source:closed', () => js(`[document.querySelector('.cm-search'), document.activeElement.classList.contains('cm-content')]`), [null, true]);
  await debug('setView', 'preview');

  // --- Large notes ---
  await debug('open', 'large.md');
  await expectSoon('view:large', async () => [await viewNow(), await pressed(), await notice()], ['source', buttons(S, B), '大きいノートなので、ソース表示で開きました']);
  await shot(wc, 'view-large');
  const NO_SPLIT = '0.3 MB を超えるノートは、並べて表示できません';
  await expectSoon('view:large:tooltip', () => js(`document.querySelector('.views button:nth-child(3)').title`), NO_SPLIT);
  menuItem(wc, '表示', B);
  await expectSoon('view:large:split', async () => [await viewNow(), await message()], ['source', NO_SPLIT]);
  await type('大');
  await expectSoon('view:large:saved', async () => [disk('large.md').endsWith('\n大'), await dirty()], [true, false]);
  await sourceAtRest(js, wc, 'view:large:at-rest', 'Up');
  // Ctrl+/ goes past the view it cannot have, and says that it is at work.
  await js(`(() => {
    window.said = [];
    window.saying = new MutationObserver(() => said.push(document.querySelector('.view-notice').textContent));
    saying.observe(document.querySelector('.view-notice'), { childList: true, characterData: true, subtree: true });
  })()`);
  // A letter typed while that is being drawn is on the disk before the page stands still, too.
  await js(`(() => {
    window.atMaking = [];
    window.making = new MutationObserver((changes) => { for (const c of changes) for (const n of c.addedNodes) if (n.className === 'loading') atMaking.push(document.querySelector('.save-state').textContent); });
    making.observe(document.querySelector('.note-scroll'), { childList: true });
    const notice = document.querySelector('.view-notice');
    new MutationObserver((_, me) => { if (notice.textContent.includes('作って')) { me.disconnect(); __konaiNoteDebug.type('急'); } }).observe(notice, { childList: true });
  })()`);
  await keys('control+/');
  await expectSoon('view:large:key', viewNow, 'preview', 600);
  await expectSoon('view:large:typed-late', async () => [await js(`atMaking.join()`), disk('large.md').includes('大急')], ['保存済み', true]);
  await js(`making.disconnect()`);
  await expectSoon('view:large:key:said', async () => [await js(`said.includes('プレビューを作っています…')`), await notice(), await message()], [true, '', '']);
  await js(`saying.disconnect()`);
  await keys('control+/');
  await expectSoon('view:large:key:back', viewNow, 'source');
  await sourceAtRest(js, wc, 'view:large:key:back:at-rest', 'Down');
  await debug('open', 'README.md');
  await debug('setView', 'preview');
  await debug('open', 'huge.md');
  await expectSoon('view:huge', async () => [await viewNow(), await pressed(), await js(`document.querySelector('.views button').title`)], ['source', buttons(S, P, B), '1 MB を超えるノートは、ソース表示だけで開けます']);
  await keys('control+/');
  await expectSoon('view:huge:key', message, '1 MB を超えるノートは、ソース表示だけで開けます');
  await debug('setView', 'split');
  check('view:huge:stays', await viewNow() === 'source', await viewNow());
  await sourceAtRest(js, wc, 'view:huge:at-rest', 'Down');
  await debug('open', 'README.md');
  await expectSoon('view:large:over', async () => [await viewNow(), await notice()], ['preview', '']);
  // A small note that has become very large outside is not made into a preview.
  put('README.md', disk('huge.md'));
  tell('README.md');
  await expectSoon('view:grown-outside', async () => [await viewNow(), await text() === disk('huge.md'), await pressed(), await notice()], ['source', true, buttons(S, P, B), '大きいノートなので、ソース表示で開きました']);
  await sourceAtRest(js, wc, 'view:grown-outside:at-rest', 'Down');
}

/** Drops files of the disk on the note, where the cursor is. Real ones, with their paths: the page cannot make them. */
async function dropFiles(wc, paths) {
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  await wc.executeJavaScript(`(() => { document.querySelector('#dropped')?.remove(); const input = document.createElement('input'); Object.assign(input, { type: 'file', multiple: true, id: 'dropped', hidden: true }); document.body.append(input); })()`);
  const { root: page } = await wc.debugger.sendCommand('DOM.getDocument');
  const { nodeId } = await wc.debugger.sendCommand('DOM.querySelector', { nodeId: page.nodeId, selector: '#dropped' });
  await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: paths });
  await wc.executeJavaScript(`__konaiNoteDebug.drop(document.querySelector('#dropped').files)`);
}

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const pastePicture = (js, name) => js(`__konaiNoteDebug.paste(Uint8Array.from(${JSON.stringify([...PIXEL])}), ${JSON.stringify(name)})`);

/** To type in the preview as a person does. */
function typingTools(js, wc) {
  /** Selects text in a block of the preview; at its end when from is not given. */
  const select = async (selector, from, to = from) => {
    const range = `const block = document.querySelector('.content .ProseMirror ${selector}'); const text = block && document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode(); if (!text) return false; const [from, to] = [${from ?? 'text.length'}, ${to ?? 'text.length'}]; const chosen = getSelection();`;
    // A note that has just been opened may still put its own cursor back.
    const selected = await until(async () => {
      await js(`(() => { ${range} document.querySelector('.content .ProseMirror').focus(); chosen.setBaseAndExtent(text, from, text, to); })()`);
      await sleep(200);
      return js(`(() => { ${range} return chosen.anchorNode === text && chosen.anchorOffset === from && chosen.focusOffset === to; })()`);
    }, Boolean, 10);
    if (selected !== true) throw new Error(`nothing could be selected in ${selector}`);
  };
  const typeKeys = async (keys) => { for (const keyCode of keys) { for (const kind of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type: kind, keyCode }); await sleep(30); } };
  const paragraphs = () => js(`[...document.querySelectorAll('.content .ProseMirror > p')].map((p) => p.textContent)`);
  return { select, typeKeys, paragraphs };
}

async function images(debug, js, wc, logged) {
  const { dir, disk, put, type, text, dirty, status, message } = noteTools('images', debug, js);
  const elsewhere = (name) => path.join(process.env.KONAI_NOTE_TEMP, 'elsewhere', name);
  const inAsset = () => fs.readdirSync(path.join(dir, 'asset')).sort();
  const START = inAsset();
  const added = () => inAsset().filter((name) => !START.includes(name));
  /** For each picture on the page: its width, and what it is. */
  const IMG = '.content .ProseMirror img:not(.ProseMirror-separator)';
  const shown = () => js(`[...document.querySelectorAll('${IMG}')].map((img) => [img.complete && img.naturalWidth, img.getAttribute('src')?.startsWith('data:') ? [...new DOMParser().parseFromString(decodeURIComponent(img.src.replace(/^[^,]*,|#.*$/g, '')), 'image/svg+xml').querySelectorAll('text')].map((e) => e.textContent).join('|') : img.src.split(':')[0]])`);
  const PICTURE = [1, 'konai-asset'];
  const outside = (host = 'example.com') => [360, `外部の画像（押すか Enter で読み込む）|${host}`];
  const LOST = [360, '画像が見つかりません|'];
  const TIME = /image-\d{8}-\d{6}(-\d+)?\.png/;

  // --- Shown ---
  await debug('open', 'docs/api.md');
  await expectSoon('images:block', shown, [PICTURE]);
  await debug('open', 'docs/inline.md');
  await expectSoon('images:inline', shown, [PICTURE, outside()]);
  const before = disk('docs/inline.md');
  await debug('setView', 'split');
  await expectSoon('images:split', shown, [PICTURE, outside()]);
  await debug('setView', 'preview');
  await expectSoon('images:not-changed', async () => [await text() === before, await dirty(), disk('docs/inline.md') === before], [true, false, true]);
  await debug('open', 'lost.md');
  await expectSoon('images:lost', shown, [LOST, LOST, LOST, LOST, LOST]);
  await expectSoon('images:lost:not-changed', dirty, false);
  // Each kind that the app calls a picture.
  await debug('open', 'formats.md');
  const KINDS = { avif: [16, 'avif'], bmp: [3, 'bmp'], gif: [3, 'gif'], jpeg: [3, 'jpeg'], jpg: [3, 'jpeg'], png: [1, 'png'], svg: [10, 'svg+xml'], webp: [3, 'webp'] };
  await expectSoon('images:formats', shown, Object.values(KINDS).map(([width]) => [width, 'konai-asset']));
  for (const [ending, [, type]] of Object.entries(KINDS)) {
    const { status: ok, headers } = await net.fetch(`konai-asset://p/formats/x.${ending}`);
    check(`images:formats:${ending}`, ok === 200 && headers.get('content-type') === `image/${type}` && Date.parse(headers.get('last-modified')) > 0, JSON.stringify([ok, ...headers]));
  }
  // By the real file, not by the name of the link to it.
  const asset = async (file) => (await net.fetch(`konai-asset://p/asset/${file}`)).status;
  if (START.includes('linked.png')) await expectSoon('images:asset:link', async () => [await asset('linked.png'), await asset('a.png')], [403, 200]);

  // --- Pasted ---
  await debug('open', 'docs/api.md');
  await until(shown, (all) => all.length === 1);
  await pastePicture(js, null);
  await expectSoon('images:paste', async () => [added().length, TIME.test(added()[0]), disk('docs/api.md').includes(`![${added()[0]}](../asset/${added()[0]})`), await dirty(), await shown()], [1, true, true, false, [PICTURE, PICTURE]]);
  check('images:paste:bytes', fs.readFileSync(path.join(dir, 'asset', added()[0])).equals(PIXEL), 'not what was pasted');
  check('images:paste:rest', disk('docs/api.md').includes('# API\n') && disk('docs/api.md').includes('![a](../asset/a.png)\n'), disk('docs/api.md'));
  await debug('open', 'README.md');
  await pastePicture(js, null);
  await expectSoon('images:paste:top', () => disk('README.md').replaceAll(new RegExp(TIME, 'g'), 'T'), '![T](asset/T)\n\n# README\n');
  await type('下');
  await pastePicture(js, 'a:b(1).png');
  await expectSoon('images:paste:name', () => [disk('README.md').includes('![a-b(1).png](asset/a-b%281%29.png)'), added().includes('a-b(1).png')], [true, true]);
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('images:paste:undo', () => [disk('README.md').includes('a-b'), disk('README.md').includes('下')], [false, true]);
  // A real one, by way of the clipboard.
  if (ownClipboard) {
    const { clipboard, ClipboardItem } = require('electron');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([PIXEL], { type: 'image/png' }) })]);
    const count = added().length;
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    wc.paste();
    await expectSoon('images:paste:clipboard', () => [added().length - count, added().filter((name) => !/^image-\d|^a-b/.test(name))], [1, []]);
  }
  // With the text of a table comes a picture of it, too: the text is meant. A picture of a web page has no text.
  const pasteWith = (texts) => js(`(() => { const data = new DataTransfer(); data.items.add(new File([Uint8Array.from(${JSON.stringify([...PIXEL])})], 'copied.png', { type: 'image/png' })); for (const [type, text] of Object.entries(${JSON.stringify(texts)})) data.setData(type, text); document.querySelector('.content .ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
  await pasteWith({ 'text/html': '<p>表の文字</p>', 'text/plain': '表の文字' });
  await expectSoon('images:paste:text-meant', () => [disk('README.md').includes('表の文字'), added().includes('copied.png')], [true, false]);
  await pasteWith({ 'text/html': '<img src="https://example.com/copied.png">' });
  await expectSoon('images:paste:from-a-page', () => [disk('README.md').includes('](asset/copied.png)'), disk('README.md').includes('https:'), added().includes('copied.png')], [true, false, true]);

  // --- Typed on after a paste, with real keys ---
  const { select, typeKeys, paragraphs } = typingTools(js, wc);
  await debug('open', 'end.md');
  await select('p');
  await pastePicture(js, 'one.png');
  await expectSoon('images:type-after:pasted', async () => [disk('end.md'), await dirty()], ['# E\n\nlast words\n\n![one.png](asset/one.png)\n', false]);
  await pastePicture(js, 'two.png');
  await expectSoon('images:in-turn', async () => [disk('end.md'), await dirty()], ['# E\n\nlast words\n\n![one.png](asset/one.png)\n\n![two.png](asset/two.png)\n', false]);
  await typeKeys('xyz');
  await expectSoon('images:type-after:end', () => disk('end.md'), '# E\n\nlast words\n\n![one.png](asset/one.png)\n\n![two.png](asset/two.png)\n\nxyz\n');
  await debug('open', 'heading.md');
  await select('h1');
  await pastePicture(js, 'h.png');
  await expectSoon('images:type-after:heading:pasted', () => disk('heading.md'), '# H\n\n![h.png](asset/h.png)\n');
  await typeKeys('xyz');
  await expectSoon('images:type-after:heading', () => disk('heading.md'), '# H\n\n![h.png](asset/h.png)\n\nxyz\n');
  // Whatever follows, what is typed gets a paragraph of its own; until then nothing of that is in the file.
  for (const file of fs.readdirSync(path.join(dir, 'follow'))) {
    const name = path.basename(file, '.md');
    const old = disk(`follow/${file}`);
    const [head, tail] = [old.slice(0, old.indexOf('\n\n') + 2), old.slice(old.indexOf('\n\n') + 2)];
    const pasted = `${head}![f-${name}.png](../asset/f-${name}.png)\n\n`;
    await debug('open', `follow/${file}`);
    await select('p');
    await pastePicture(js, `f-${name}.png`);
    await expectSoon(`images:follow:${name}`, async () => [disk(`follow/${file}`), await dirty()], [pasted + tail, false]);
    // Left unused, it stays on the screen, and is not in the file; undone and done again neither.
    await select('p');
    await expectSoon(`images:follow:${name}:left`, async () => [(await paragraphs()).includes(''), await text()], [true, pasted + tail]);
    menuItem(wc, '編集', '元に戻す');
    await expectSoon(`images:follow:${name}:undo`, text, old);
    menuItem(wc, '編集', 'やり直す');
    await expectSoon(`images:follow:${name}:redo`, text, pasted + tail);
    menuItem(wc, '編集', '元に戻す');
    await expectSoon(`images:follow:${name}:undo:again`, async () => [disk(`follow/${file}`), await dirty()], [old, false]);
    await select('p');
    await pastePicture(js, `g-${name}.png`);
    await until(text, (t) => t.includes('g-'));
    menuItem(wc, '編集', '元に戻す');
    menuItem(wc, '編集', 'やり直す');
    await expectSoon(`images:follow:${name}:redo:at-once`, text, pasted.replaceAll('f-', 'g-') + tail);
    await typeKeys('x');
    press(wc, 'Backspace');
    await expectSoon(`images:follow:${name}:typed-and-taken-back`, text, pasted.replaceAll('f-', 'g-') + tail);
    await typeKeys('xyz');
    await expectSoon(`images:follow:${name}:typed`, () => disk(`follow/${file}`), `${pasted.replaceAll('f-', 'g-')}xyz\n\n${tail}`);
  }
  await debug('open', 'item.md');
  await select('li p');
  await pastePicture(js, 'item.png');
  await until(text, (t) => t.includes('item.png'));
  await expectSoon('images:follow:item', async () => /^- one\n\n? *!\[item\.png\]\(asset\/item\.png\)\n\n?- two\n$/.test(disk('item.md')) || disk('item.md'), true);
  await typeKeys('xyz');
  await expectSoon('images:follow:item:typed', () => /item\.png\)\n\n? *xyz\n\n?- two\n$/.test(disk('item.md')) || disk('item.md'), true);
  await debug('open', 'code.md');
  await select('p');
  await pastePicture(js, 'c.png');
  await until(() => disk('code.md'), (t) => t.includes('c.png'));
  await typeKeys('xyz');
  await expectSoon('images:type-after:before-code', () => disk('code.md'), 'before\n\n![c.png](asset/c.png)\n\nxyz\n\n```\ncode\n```\n');
  await debug('open', 'order.md');
  await select('p');
  await Promise.all([pastePicture(js, 'm1.png'), pastePicture(js, 'm2.png')]);
  await expectSoon('images:at-once', () => disk('order.md'), 'first\n\n![m1.png](asset/m1.png)\n\n![m2.png](asset/m2.png)\n\nsecond\n');
  await debug('open', 'end.md');
  await select('p:last-of-type');
  await Promise.all([pastePicture(js, 'm3.png'), pastePicture(js, 'm4.png')]);
  await expectSoon('images:at-once:end', () => disk('end.md').split('xyz')[1], '\n\n![m3.png](asset/m3.png)\n\n![m4.png](asset/m4.png)\n');
  // What is selected is replaced; not when the file is refused.
  await debug('open', 'selected.md');
  await select('p', 4, 7);
  await js(`__konaiNoteDebug.paste(new Uint8Array(1), 'no.txt')`);
  await expectSoon('images:selected:refused', async () => [await message(), await text()], ['画像ではないファイルは、ノートに入れられません', 'one two three\n\nnext\n']);
  await pastePicture(js, 'sel.png');
  await expectSoon('images:selected', () => disk('selected.md'), 'one\n\n![sel.png](asset/sel.png)\n\nthree\n\nnext\n');
  await typeKeys('xyz');
  await expectSoon('images:selected:type-after', () => disk('selected.md'), 'one\n\n![sel.png](asset/sel.png)\n\nxyz\n\nthree\n\nnext\n');
  // Typed while the picture is being saved: nothing of that is lost.
  const { createFile: create } = answers;
  for (const name of ['typed-p', 'typed-s', 'inside-p', 'inside-s']) {
    const [kind, view] = name.split('-');
    await debug('setView', view === 's' ? 'source' : 'preview');
    await debug('open', `${name}.md`);
    const choose = view === 'p' ? (from, to) => select('p', from, to) : (from, to) => js(`(() => { const text = document.querySelector('.source .cm-line').firstChild; document.querySelector('.source .cm-content').focus(); getSelection().setBaseAndExtent(text, ${from}, text, ${to}); })()`).then(() => sleep(150));
    answers.createFile = async (...args) => { await sleep(1000); return create(...args); };
    await choose(4, 7);
    await pastePicture(js, `${name}.png`);
    if (kind === 'inside') await choose(5, 5);
    await typeKeys('xyz');
    check(`images:${name}:in-time`, !(await text()).includes('.png'), await text());
    const link = `![${name}.png](asset/${name}.png)`;
    const word = kind === 'inside' ? 'txyzwo' : 'xyz';
    await expectSoon(`images:${name}`, () => disk(`${name}.md`), view === 'p' ? `one ${word}\n\n${link}\n\nthree\n\nnext\n` : `one ${word}${link} three\n\nnext\n`);
    answers.createFile = create;
  }
  await debug('setView', 'preview');
  // In the middle of a sentence, without anything selected.
  await debug('open', 'middle.md');
  await select('p', 3);
  await pastePicture(js, 'middle.png');
  await expectSoon('images:middle', () => disk('middle.md'), 'one\n\n![middle.png](asset/middle.png)\n\ntwo three\n\nnext\n');
  await debug('open', 'whole.md');
  await select('p', 0, 3);
  await pastePicture(js, 'all.png');
  await expectSoon('images:selected:paragraph', () => disk('whole.md'), '![all.png](asset/all.png)\n\nnext\n');

  // --- Dropped ---
  let names = inAsset();
  await debug('open', 'docs/api.md');
  await dropFiles(wc, [path.join(dir, 'asset', 'plan.svg')]);
  await expectSoon('images:drop:in-project', () => [disk('docs/api.md').includes('![plan.svg](../asset/plan.svg)'), inAsset().join() === names.join()], [true, true]);
  await debug('open', 'README.md');
  for (const name of ['x.png', 'x-2.png']) {
    await dropFiles(wc, [elsewhere('x.png')]);
    await expectSoon(`images:drop:${name}`, () => [disk('README.md').includes(`![${name}](asset/${name})`), inAsset().includes(name)], [true, true]);
  }
  await dropFiles(wc, [elsewhere('y.png'), elsewhere('notes.txt'), elsewhere('x.png')]);
  await expectSoon('images:drop:several', async () => [/!\[y\.png\]\(asset\/y\.png\)\s+!\[x-3\.png\]\(asset\/x-3\.png\)/.test(disk('README.md')), await message(), inAsset().includes('notes.txt')], [true, '画像ではないファイルは、ノートに入れられません', false]);
  names = inAsset();
  const readme = disk('README.md');
  await dropFiles(wc, [elsewhere('big.png')]);
  await expectSoon('images:drop:too-large', message, '20 MB を超える画像は、ノートに入れられません');
  await expectSoon('images:drop:refused', async () => [inAsset().join() === names.join(), await text() === readme, await dirty()], [true, true, false]);
  const { createFile } = answers;
  answers.createFile = async () => { throw new Error('picture on purpose'); };
  await dropFiles(wc, [elsewhere('y.png')]);
  await expectSoon('images:drop:failed', async () => [await message(), await text() === readme], ['画像を入れられませんでした', true]);
  await logged('images:drop:failed:logged', /picture on purpose/);
  // The note is left before the picture is on the disk: the link is not lost.
  answers.createFile = async (...args) => { await sleep(500); return createFile(...args); };
  await debug('open', 'late.md');
  await dropFiles(wc, [elsewhere('y.png')]);
  await debug('open', 'README.md');
  await expectSoon('images:drop:left-at-once', () => [disk('late.md').includes('](asset/y-2.png)'), inAsset().includes('y-2.png')], [true, true]);
  answers.createFile = createFile;
  // Something else takes the name after the list of them was read.
  fs.mkdirSync(path.join(dir, 'asset'), { recursive: true });
  answers.createFile = async (...args) => {
    answers.createFile = createFile;
    fs.writeFileSync(path.join(dir, 'asset', 'race.png'), 'theirs');
    return createFile(...args);
  };
  await debug('open', 'late.md');
  await pastePicture(js, 'race.png');
  await expectSoon('images:name-taken-meanwhile', () => [disk('asset/race.png'), disk('late.md').includes('](asset/race-2.png)')], ['theirs', true]);
  await dropFiles(wc, [elsewhere('notes.txt'), elsewhere('big.png'), elsewhere('notes.txt')]);
  await expectSoon('images:drop:refused:several', message, '画像ではないファイルは、ノートに入れられません（ほか 2 件も入れられませんでした）');
  await pastePicture(js, 'fine.png');
  await expectSoon('images:drop:refused:over', message, '');
  // A table and a list stay what they are.
  await debug('open', 'table.md');
  await js(`(() => { const cell = document.querySelector('.content td'); getSelection().collapse(cell.querySelector('p') ?? cell, 0); document.querySelector('.content .ProseMirror').focus(); })()`);
  await sleep(200);
  await dropFiles(wc, [elsewhere('y.png')]);
  await expectSoon('images:drop:table', () => /^\| a +\| b +\|\n\|[ -]+\|[ -]+\|\n\| !\[y-3\.png\]\(asset\/y-3\.png\)x \| y +\|\n$/.test(disk('table.md')) || disk('table.md'), true);
  await debug('open', 'list.md');
  await type('三');
  await pastePicture(js, 'l.png');
  await expectSoon('images:paste:list', () => [disk('list.md').includes('- 一\n- 二\n'), disk('list.md').includes('三'), disk('list.md').includes('![l.png](asset/l.png)')], [true, true, true]);

  // --- In the source, and side by side ---
  await debug('open', 'source.md');
  await debug('setView', 'split');
  await js(`document.querySelector('.source .cm-content').focus()`);
  press(wc, 'End', ['control']);
  press(wc, 'Up');
  press(wc, 'Right');
  await sleep(200);
  await pastePicture(js, 's[1].png');
  await expectSoon('images:source:paste', () => disk('source.md'), '# S\n\n前![s\\[1\\].png](asset/s[1].png)後\n');
  await expectSoon('images:source:right', shown, [PICTURE]);
  await dropFiles(wc, [elsewhere('x.png'), path.join(dir, 'asset', 'a.png')]);
  await expectSoon('images:source:drop', () => disk('source.md'), '# S\n\n前![s\\[1\\].png](asset/s[1].png)![x-4.png](asset/x-4.png)\n\n![a.png](asset/a.png)後\n');
  await js(`(() => { const all = document.querySelector('.source .cm-content'); getSelection().setBaseAndExtent(all.firstChild.firstChild, 0, all.firstChild, all.firstChild.childNodes.length); })()`);
  await sleep(200);
  await pastePicture(js, 'line.png');
  await expectSoon('images:source:selected', () => disk('source.md').split('\n')[0], '![line.png](asset/line.png)');
  // On the right side nothing can be put in.
  const written = disk('source.md');
  await js(`(() => { const e = document.querySelector('.note-scroll .ProseMirror'); const data = new DataTransfer(); data.items.add(new File(['x'], 'r.png', { type: 'image/png' })); const { left, top } = e.getBoundingClientRect(); const send = (type) => e.dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: left + 40, clientY: top + 10, bubbles: true, cancelable: true })); window.dropped = [send('dragover'), send('drop')]; })()`);
  await expectSoon('images:drop:right', async () => [await js('dropped'), await message(), disk('source.md') === written], [[false, false], '右側には入れられません。左のソースにドロップしてください', true]);
  // A picture dragged from the preview beside it.
  await js(`(() => { const data = new DataTransfer(); data.items.add(new File(['x'], 'a.png', { type: 'image/png' })); data.setData('text/html', '<img data-pm-slice="0 0 []">'); data.setData('text/plain', '![m](asset/a.png)\\n'); const e = document.querySelector('.source .cm-content'); const { left, top } = e.querySelector('.cm-line').getBoundingClientRect(); e.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: left, clientY: top + 8, bubbles: true, cancelable: true })); })()`);
  await expectSoon('images:source:drop:from-the-preview', () => disk('source.md').startsWith('![m](asset/a.png)![line'), true);
  await dropFiles(wc, [elsewhere('notes.txt')]);
  await expectSoon('images:source:drop:refused', async () => [await message(), disk('source.md').endsWith('後\n'), await dirty()], ['画像ではないファイルは、ノートに入れられません', true, false]);

  // --- HTML and links in a note do nothing ---
  for (const next of ['split', 'preview']) {
    await debug('setView', next);
    await debug('open', 'bad.md');
    await expectSoon(`images:html:${next}:shown`, () => js(`document.querySelector('.content .note-scroll .ProseMirror')?.textContent.includes('押す') ?? false`), true);
    await js(`(() => { for (const a of document.querySelectorAll('.content .ProseMirror a')) a.click(); })()`);
    await sleep(500);
    await expectSoon(`images:html:${next}`, () => js(`[String(window.__pwned), document.querySelectorAll('.content :is(script, iframe, [onerror], [onload], a[href^="javascript"], img[src^="javascript"])').length, location.protocol]`), ['undefined', 0, 'file:']);
  }
  check('images:html:one-window', BrowserWindow.getAllWindows().length === 1, 'another window was opened');
  await expectSoon('images:html:not-changed', dirty, false);
  check('images:no-request', requests.length === 0, JSON.stringify(requests));

  // --- From outside, when pressed ---
  const served = [];
  const PICTURES = { '/e.png': ['image/png', PIXEL], '/s.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>'], '/html.png': ['image/png', '<!doctype html>'], '/plan.png': ['image/png', PIXEL] };
  const server = http.createServer((request, response) => {
    served.push([request.url, request.headers.cookie ?? null, request.headers.referer ?? null]);
    if (request.url === '/moved.png') return response.writeHead(302, { location: '/e.png', 'set-cookie': 'a=1' }).end();
    if (request.url === '/inward.png') return response.writeHead(302, { location: `http://127.0.0.1:${port}/e.png` }).end();
    if (request.url === '/scheme.png') return response.writeHead(302, { location: 'konai-asset://p/asset/a.png' }).end();
    const [kind, body] = PICTURES[request.url] ?? [];
    response.writeHead(body ? 200 : 404, { 'content-type': kind ?? 'text/plain', 'set-cookie': 'a=1' }).end(body);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  const host = `pictures.test:${port}`;
  const names2 = ['e.png', 'moved.png', 'inward.png', 's.svg', 'html.png', 'none.png', 'scheme.png'];
  put('outside.md', `${names2.map((name) => `![${name}](http://${host}/${name})`).join('\n\n')}\n\n![local](http://127.0.0.1:${port}/e.png)\n\n文の中 ![e](http://${host}/e.png)\n`);
  const outsideText = disk('outside.md');
  await debug('open', 'outside.md');
  await expectSoon('images:outside', shown, [...names2.map(() => outside(host)), outside(`127.0.0.1:${port}`), outside(host)]);
  check('images:outside:nothing-asked', served.length === 0 && requests.length === 0, JSON.stringify([served, requests]));
  const FAILED = (h = host) => [360, `読み込めませんでした（押すか Enter でもう一度）|${h}`];
  const pressAt = async (i) => {
    await js(`(() => { document.querySelector('#pressed')?.removeAttribute('id'); const img = document.querySelectorAll('${IMG}')[${i}]; img.id = 'pressed'; img.scrollIntoView({ block: 'center' }); })()`);
    await sleep(100);
    await click(wc, '#pressed');
  };
  const LOADED = [1, 'blob'];
  await pressAt(0);
  // Both places of the same picture, and no other.
  await expectSoon('images:outside:pressed', shown, [LOADED, ...names2.slice(1).map(() => outside(host)), outside(`127.0.0.1:${port}`), LOADED]);
  for (let i = 1; i < 8; i++) {
    await pressAt(i);
    await expectSoon(`images:outside:pressed:${names2[i] ?? 'local'}`, async () => (await shown())[i], i === 1 ? LOADED : FAILED(i === 7 ? `127.0.0.1:${port}` : host));
  }
  // The server in the person's own network was not asked, neither at first nor by a redirect; and no cookies went.
  await expectSoon('images:outside:served', () => served, ['/e.png', '/moved.png', '/e.png', '/inward.png', '/s.svg', '/html.png', '/none.png', '/scheme.png'].map((url) => [url, null, null]));
  // Pressed again when it had failed.
  PICTURES['/none.png'] = ['image/png', PIXEL];
  await pressAt(5);
  await expectSoon('images:outside:again', async () => (await shown())[5], LOADED);
  const count = served.length;
  await debug('setView', 'split');
  await expectSoon('images:outside:remembered', async () => [(await shown()).map(([, kind]) => kind === 'blob'), served.length === count], [[true, true, false, false, false, true, false, false, true], true]);
  // In the right side, too.
  await pressAt(4);
  await expectSoon('images:outside:split:pressed', async () => [(await shown())[4], served.length === count + 1], [FAILED(), true]);
  await expectSoon('images:outside:not-changed', async () => [await text() === outsideText, await dirty(), await status(), disk('outside.md') === outsideText], [true, false, '保存済み', true]);
  await debug('setView', 'preview');
  const blob = await js(`document.querySelector('${IMG}').src`);
  await debug('open', 'README.md');
  await expectSoon('images:outside:forgotten:blob', () => js(`new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(true); img.onerror = () => resolve(false); img.src = ${JSON.stringify(blob)}; })`), false);
  await debug('open', 'outside.md');
  await expectSoon('images:outside:forgotten', async () => (await shown())[0], outside(host));
  check('images:page-asks-nothing', requests.length > 0 && requests.every(({ page }) => !page), JSON.stringify(requests));
  const cookies = await session.defaultSession.cookies.get({});
  check('images:outside:no-cookies', cookies.length === 0, JSON.stringify(cookies));
  // Whatever the page asks for by itself.
  const asked = await js(`Promise.all(['http://localhost/a.png', 'file:///etc/hostname', 1].map((url) => window.konaiNote.fetchImage(url).catch((e) => /string is expected/.test(e.message))))`);
  check('images:outside:refused', JSON.stringify(asked) === '[null,null,true]', JSON.stringify(asked));

  // --- Not there at first; here no notice of a change comes ---
  put('gone.md', 'text\n\n![1](asset/gone.png)\n');
  await debug('open', 'gone.md');
  await expectSoon('images:gone', shown, [LOST]);
  await select('p');
  await pastePicture(js, 'gone.png');
  await expectSoon('images:gone:pasted', async () => [await shown(), disk('gone.md')], [[PICTURE, PICTURE], 'text\n\n![gone.png](asset/gone.png)\n\n![1](asset/gone.png)\n']);
  put('gone.md', '![1](asset/gone-later.png)\n');
  await debug('open', 'README.md');
  await debug('open', 'gone.md');
  await expectSoon('images:gone:later', shown, [LOST]);
  put('asset/gone-later.png', PIXEL);
  await debug('setView', 'source');
  await debug('setView', 'preview');
  await expectSoon('images:gone:other-view', shown, [PICTURE]);

  // --- To look at ---
  if (process.env.KONAI_NOTE_SHOTS) {
    PICTURES['/plan.png'][1] = await wc.capturePage({ x: 0, y: 0, width: 500, height: 200 }).then((image) => image.toPNG());
    put('shots.md', disk('shots.md').replace('https://example.com/e.png', `http://${host}/plan.png`));
    await debug('open', 'shots.md');
    await sleep(500);
    await shot(wc, 'images');
    await pressAt(1);
    await until(shown, (all) => all[1][1] === 'blob');
    await shot(wc, 'images-loaded');
    await js(`document.querySelectorAll('${IMG}')[2].scrollIntoView()`);
    await shot(wc, 'images-lost');
    await debug('open', 'docs/inline.md');
    await shot(wc, 'images-inline');
    await debug('open', 'README.md');
    await shot(wc, 'images-pasted');
  }
  server.closeAllConnections();
  server.close();
}

/** Empty paragraphs are not in the file, however they come to be. With real keys and the menu's undo. */
async function emptyParagraphs(debug, js, wc) {
  const { disk, put, text, dirty } = noteTools('empty', debug, js);
  const { select, typeKeys, paragraphs } = typingTools(js, wc);
  const enter = async () => { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' }); await sleep(50); };
  const undo = async () => { menuItem(wc, '編集', '元に戻す'); await sleep(150); };
  const redo = async () => { menuItem(wc, '編集', 'やり直す'); await sleep(150); };
  /** The kind of the block of the note the cursor is in, and the text of that. */
  const cursorIn = () => js(`(() => { const at = getSelection().anchorNode; const block = [...document.querySelector('.content .ProseMirror')?.children ?? []].find((e) => e.contains(at)); return block ? [block.tagName, block.textContent] : null; })()`);
  /** Longer than a save takes, and than what is typed before and after is undone together. */
  const PAUSE = 1000;
  /** Opens a new note with this in it. */
  const start = async (name, body) => { put(`${name}.md`, body); await debug('open', `${name}.md`); };
  const link = (name) => `![${name}.png](asset/${name}.png)`;
  /** Types in the first paragraph, and expects this of the file. */
  const typeFirst = async (name, wanted) => {
    await select('p');
    await typeKeys('q');
    await expectSoon(`empty:${name}:type-elsewhere`, async () => [disk(`${name}.md`), await dirty()], [wanted, false]);
    await debug('open', 'README.md');
    await debug('open', `${name}.md`);
    await expectSoon(`empty:${name}:opened-again`, text, wanted);
  };

  await start('undone', 'a\n\nb\n');
  await select('p');
  await pastePicture(js, 'u1.png');
  await until(text, (t) => t.includes('u1'));
  await sleep(PAUSE);
  await typeKeys('xyz');
  await sleep(PAUSE);
  await expectSoon('empty:undone:typed', () => disk('undone.md'), `a\n\n${link('u1')}\n\nxyz\n\nb\n`);
  await select('p');
  await undo();
  await expectSoon('empty:undone', () => disk('undone.md'), `a\n\n${link('u1')}\n\nb\n`);
  await typeFirst('undone', `aq\n\n${link('u1')}\n\nb\n`);

  await start('redone', 'a\n\nb\n');
  await select('p');
  await pastePicture(js, 'u2.png');
  await until(text, (t) => t.includes('u2'));
  await sleep(PAUSE);
  await typeKeys('xyz');
  await sleep(PAUSE);
  await select('p');
  await undo();
  await undo();
  await expectSoon('empty:undone:twice', () => disk('redone.md'), 'a\n\nb\n');
  await redo();
  await expectSoon('empty:redone', () => disk('redone.md'), `a\n\n${link('u2')}\n\nb\n`);
  await typeFirst('redone', `aq\n\n${link('u2')}\n\nb\n`);

  await start('entered', 'a\n\nb\n');
  await select('p');
  await pastePicture(js, 'u3.png');
  await until(text, (t) => t.includes('u3'));
  await sleep(PAUSE);
  await enter();
  await expectSoon('empty:entered:shown', async () => (await paragraphs()).filter((t) => t === '').length, 2);
  await typeFirst('entered', `aq\n\n${link('u3')}\n\nb\n`);

  await start('enter-paste', 'a\n\nb\n');
  await select('p');
  await enter();
  await pastePicture(js, 'u4.png');
  await until(text, (t) => t.includes('u4'));
  await select('p:last-of-type');
  await expectSoon('empty:enter-paste', async () => [disk('enter-paste.md'), await dirty()], [`a\n\n${link('u4')}\n\nb\n`, false]);
  await typeFirst('enter-paste', `aq\n\n${link('u4')}\n\nb\n`);

  // Without a picture. What is round it stays as it was written, and it is not said that there is something to save.
  /** Notes what the state of the save says from now on. */
  const watchState = () => js(`(() => { window.said = []; window.watching?.disconnect(); window.watching = new MutationObserver(() => window.said.push(document.querySelector('.save-state').textContent)); window.watching.observe(document.querySelector('.save-state'), { childList: true, characterData: true, subtree: true }); })()`);
  const saidUnsaved = () => js(`window.said.includes('未保存')`);
  for (const [name, body, act, wanted] of [
    ['enter', 'a\n\nb\n', enter, 'aq\n\nb\n'],
    ['enter:twice', 'a\n\nb\n', async () => { await enter(); await enter(); }, 'aq\n\nb\n'],
    ['enter:odd', 'a\n\n\nb\\-c\n* * *\n~~~\nd\n~~~\n', async () => { await enter(); await enter(); }, 'aq\n\nb\\-c\n* * *\n~~~\nd\n~~~\n'],
    ['spaces', 'a\n\nb\n', async () => { await enter(); await typeKeys('  '); }, 'aq\n\nb\n'],
    ['line', 'a\n\n<br />\n\nb\n\n<br>\n\nc\\-d\n', enter, 'aq\n\n<br />\n\nb\n\n<br>\n\nc\\-d\n'],
    ['end', 'a\n\nb\n', async () => { await select('p:last-of-type'); await enter(); await enter(); }, 'aq\n\nb\n'],
    ['quote', '> a\n\nb\n', enter, '> aq\n\nb\n'],
  ]) {
    const file = name.replace(':', '-');
    await start(file, body);
    await select('p');
    const before = (await js(`document.querySelectorAll('.content .ProseMirror p').length`));
    await watchState();
    await act();
    await sleep(PAUSE);
    await expectSoon(`empty:${name}`, async () => [disk(`${file}.md`), await text() === body, await dirty(), await saidUnsaved(), await js(`document.querySelectorAll('.content .ProseMirror p').length`) > before], [body, true, false, false, true]);
    await typeFirst(file, wanted);
  }
  // An empty item is one of the list, and is written as before.
  await start('item', '- one\n- two\n');
  await select('li p');
  await enter();
  await expectSoon('empty:item', () => disk('item.md'), '- one\n- <br />\n- two\n');

  // The cursor is never in the picture or in what follows, wherever undo and redo leave it.
  for (const [kind, after] of [['code', '```\ncode\n```\n'], ['picture', '![p](asset/p.png)\n\nlast\n']]) for (const [name, steps] of Object.entries({
    'paste': [], 'undo': [undo], 'redo': [undo, redo], 'redo:undo': [undo, redo, undo], 'two': ['c2'],
    'two:undo': ['c2', undo], 'two:undo:redo': ['c2', undo, redo], 'two:undo:undo': ['c2', undo, undo], 'two:undo:undo:redo': ['c2', undo, undo, redo], 'two:undo:undo:redo:redo': ['c2', undo, undo, redo, redo],
  })) {
    const file = `cursor-${kind}-${name.replaceAll(':', '-')}`;
    await start(file, `a\n\n${after}`);
    await select('p');
    for (const step of ['c1', ...steps]) {
      if (typeof step !== 'string') await step();
      else {
        await pastePicture(js, `${step}.png`);
        await until(text, (t) => t.includes(step));
        await sleep(PAUSE);
      }
    }
    const at = await cursorIn();
    const pictures = (await text()).split('.png](').length;
    await typeKeys('xyz');
    const asTyped = (body) => body.endsWith(`\n\n${after}`) && body.includes('xyz') && body.split('.png](').length === pictures;
    const body = await until(() => disk(`${file}.md`), asTyped);
    check(`empty:cursor:${kind}:${name}`, at?.[0] === 'P' && asTyped(body), JSON.stringify([at, body]));
  }
  // What is undone in the code or on a picture itself leaves the cursor there.
  await start('in-code', 'a\n\n```\ncode\n```\n');
  await until(() => js(`!!document.querySelector('.content .cm-line')`), Boolean);
  await js(`(() => { document.querySelector('.content .cm-content').focus(); getSelection().collapse(document.querySelector('.content .cm-line').firstChild, 4); })()`);
  await sleep(200);
  await typeKeys('xyz');
  await expectSoon('empty:cursor:in-code', () => disk('in-code.md'), 'a\n\n```\ncodexyz\n```\n');
  await undo();
  await typeKeys('k');
  await expectSoon('empty:cursor:in-code:undo', () => disk('in-code.md'), 'a\n\n```\ncodek\n```\n');
}

/** Where asset/ cannot be made. */
async function imagesBlocked(debug, js) {
  const { disk, dirty, message } = noteTools('blocked', debug, js);
  await debug('open', 'note.md');
  await pastePicture(js, null);
  await expectSoon('images:asset-is-a-file', async () => [await message(), disk('note.md'), disk('asset'), await dirty()], ['「asset」という名前のファイルがあるので、画像を置くフォルダを作れません', '# N\n', 'a file', false]);
}

const settingsFile = path.join(profile, 'settings.json');
/** What is in it; nothing when it cannot be read. The app writes it a moment after a change: wait for what is wanted, or for settingsWritten. */
const kept = () => { try { return JSON.parse(fs.readFileSync(settingsFile, 'utf8')); } catch { return {}; } };
/** Resolves when all that the page has changed of the settings until now is in the file, or could not be written. */
async function settingsWritten() {
  const [win] = BrowserWindow.getAllWindows();
  // The page is answered in the order it asks: what it sent before this has come. Without a window, all has.
  if (win) await win.webContents.executeJavaScript('konaiNote.settings().then(() => 0)');
  await Promise.allSettled(settingsOnTheWay);
}
/** Everything the page says: its texts, and what the names, hints and placeholders of its parts are. */
const SAID = `(() => {
  const said = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof Text) said.push(node.data);
    else {
      for (const name of ['title', 'aria-label', 'placeholder', 'data-placeholder']) if (node.hasAttribute(name)) said.push(node.getAttribute(name));
      if (node instanceof HTMLImageElement && node.src.startsWith('data:')) said.push(decodeURIComponent(node.src));
    }
  }
  return said.map((text) => text.trim()).filter((text) => text !== '' && text !== '日本語');
})()`;
const JAPANESE = /[\u3000-\u30ff\u4e00-\u9fff\uff00-\uffef]/;
/** How light the letters or the ground of a part of the page are, from 0 to 1. */
const lightness = (js, selector, property = 'backgroundColor') => js(`(() => {
  let e = document.querySelector(${JSON.stringify(selector)});
  const color = () => getComputedStyle(e).${property}.match(/[\\d.]+/g).map(Number);
  // The ground of what has none is that of what it is in.
  while (color()[3] === 0 && e.parentElement) e = e.parentElement;
  const [r, g, b] = color();
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
})()`);
/** The same of a point of the window, as it is drawn. */
async function lightnessAt(wc, x, y) {
  const [b, g, r] = (await wc.capturePage({ x: Math.round(x), y: Math.round(y), width: 1, height: 1 })).toBitmap();
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}
/** What the settings' part of the bottom bar says. */
const BAR = `[...document.querySelectorAll('.settings-bar button')].map((b) => b.textContent)`;
/** Of a note in the step settings. */
const LONG_PATH = 'docs/superpowers/specs/2026-12-26-konai-note-design.md';
const OTHER_LANGUAGE = '.settings-bar .lang [aria-pressed="false"]';
const theme = (js) => js(`document.documentElement.dataset.theme`);
const menuLabels = () => Menu.getApplicationMenu().items.flatMap(({ label, submenu }) => [label, ...submenu.items.filter((item) => item.type !== 'separator').map((item) => item.label)]);
/** The item of the `/` menu that Enter would take. */
const slashChosen = (js) => js(`document.querySelector('.milkdown-slash-menu[data-show="true"] .menu-group li.hover')?.textContent.trim() ?? null`);
const slashItems = (js) => js(`[...document.querySelectorAll('.milkdown-slash-menu[data-show="true"] .menu-group li')].map((li) => li.textContent.trim())`);

/** Every setting is changed, and holds at once. */
async function settingsChanged(debug, js, wc, logged) {
  const { dir, disk, put, stamp, type, text, dirty, status, message, startComposition, endComposition } = noteTools('settings', debug, js);
  const { select, typeKeys } = typingTools(js, wc);
  await expectSoon('settings:first', () => { const { lang, theme, fontSize, sidebar, view, lastRoot } = kept(); return { lang, theme, fontSize, sidebar, view, lastRoot }; },
    { lang: 'ja', theme: 'system', fontSize: 15, sidebar: true, view: 'preview', lastRoot: dir });
  await expectSoon('settings:first:bar', () => js(BAR), ['−', '100%', '+', 'OS に合わせる', '日本語', 'EN']);

  // --- Language: nothing is lost by it, and nothing is written that no one has changed ---
  await debug('open', 'docs/api.md');
  const untouched = stamp('docs/api.md');
  await js(`document.querySelector('.content .milkdown').id = 'before'; 0`);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('settings:english', async () => [await js(`document.querySelector('.menu button').textContent`), await status(), await js(BAR), await js(`document.documentElement.lang`), kept().lang],
    ['Open Folder…', 'Saved', ['−', '100%', '+', 'Match System', '日本語', 'EN'], 'en', 'en']);
  await expectSoon('settings:english:new-pane', () => js(`[document.querySelectorAll('.content .milkdown').length, !!document.querySelector('#before')]`), [1, false]);
  await sleep(1200);
  check('settings:english:not-written', stamp('docs/api.md') === untouched && !await dirty() && await text() === disk('docs/api.md'), JSON.stringify([await dirty(), await text()]));

  // With everything open that has texts: no Japanese is left, on the page and in the menu bar.
  const allEnglish = async (name) => {
    const left = (await until(() => js(SAID), (all) => !all.some((s) => JAPANESE.test(s)), 20)).filter((s) => JAPANESE.test(s));
    check(`settings:english:${name}`, left.length === 0, JSON.stringify(left));
  };
  const back = async () => { await click(wc, OTHER_LANGUAGE); await expectSoon('settings:language:back', () => js(`document.documentElement.lang`), 'ja'); await sleep(300); };
  const toEnglish = async () => { await click(wc, OTHER_LANGUAGE); await expectSoon('settings:language:english', () => js(`document.documentElement.lang`), 'en'); };
  check('settings:english:menu-bar', !menuLabels().some((label) => JAPANESE.test(label)), String(menuLabels()));
  await back();
  // The page has the language first; the menu bar gets it from the main process.
  await expectSoon('settings:japanese:menu-bar', () => ['ファイル', '文字を大きく'].filter((label) => menuLabels().includes(label)), ['ファイル', '文字を大きく']);
  await debug('open', 'README.md');
  await select('p', 4);
  press(wc, 'F', ['control']);
  await expectSoon('settings:english:find-open', () => js(`!!document.querySelector('.find-bar')`), true);
  await js(`document.execCommand('insertText', false, 'word')`);
  const finding = () => js(`(() => { const bar = document.querySelector('.find-bar'); return bar && [bar.querySelector('input').value, bar.querySelector('.count').textContent, document.activeElement === bar.querySelector('input'), CSS.highlights.has('find-current')]; })()`);
  await expectSoon('settings:english:find', finding, ['word', '1 / 1', true, true]);
  await toEnglish();
  await allEnglish('note');
  await expectSoon('settings:english:find:stays', finding, ['word', '1 / 1', true, true]);
  // Out of the bar, the cursor is where it was.
  press(wc, 'Escape');
  await expectSoon('settings:english:find:cursor', () => js(`(() => { const { anchorNode: at, anchorOffset } = getSelection(); return [at?.parentElement?.closest('p')?.textContent.slice(0, 10), anchorOffset, !!document.activeElement.closest('.content .ProseMirror')]; })()`), ['Some words', 4, true]);
  await expectSoon('settings:english:pictures', () => js(`[...document.querySelectorAll('.content .ProseMirror img')].filter((img) => img.src.startsWith('data:')).map((img) => decodeURIComponent(img.src)).map((s) => [s.includes('press or Enter to load'), s.includes('not found')])`), [[true, false], [false, true]]);
  await click(wc, '.tree [data-path="README.md"]', 'right');
  await expectSoon('settings:english:list-menu', () => js(`[...document.querySelectorAll('.context-menu .label')].map((e) => e.textContent)`), ['New note', 'New folder', 'Rename', 'Delete', 'Open with the default app', 'Show in folder']);
  press(wc, 'Escape');
  await back();
  // What stands in the place of a drawing's picture, and what is said of one that cannot be made.
  process.env.FAKE_DRAW = 'renderFails';
  put('asset/konai/late.konai', drawing(1));
  await debug('open', 'drawings.md');
  // Here no notice of a change comes: all is looked at when the folder is followed.
  await js('window.konaiNote.follow()');
  const DRAWINGS = `[...document.querySelectorAll('.content .ProseMirror img')].map((img) => img.getAttribute('aria-label'))`;
  await expectSoon('settings:japanese:drawings', async () => [await js(DRAWINGS), await message()],
    [['empty — まだ描かれていません', 'broken — 図を読めません', 'late — 絵がまだありません'], '図の絵を作れませんでした'], 300);
  process.env.FAKE_DRAW = 'new';
  await toEnglish();
  await expectSoon('settings:english:drawings', async () => [await js(DRAWINGS), await message()],
    [['empty — Not drawn yet', 'broken — The drawing cannot be read', 'late — There is no picture yet'], 'The picture of a drawing could not be made']);
  await click(wc, '.content .ProseMirror img', 'right');
  await expectSoon('settings:english:drawings:menu', () => js(`[...document.querySelectorAll('.context-menu .label')].map((e) => e.textContent)`), ['Make the picture again']);
  await allEnglish('drawings:page');
  press(wc, 'Escape');
  // The same as cards, and one of them by itself.
  await click(wc, '.tree [data-path="asset"] span:last-child');
  const CARDS = `[document.querySelector('.cards')?.getAttribute('aria-label') ?? null, ...[...document.querySelectorAll('.card')].map((e) => e.getAttribute('aria-label'))]`;
  await expectSoon('settings:english:cards', () => js(CARDS),
    ['Pictures', 'broken.png — drawing — The drawing cannot be read', 'empty.png — drawing — Not drawn yet', 'late.png — drawing — There is no picture yet']);
  await allEnglish('cards');
  await back();
  await expectSoon('settings:japanese:cards', () => js(CARDS), ['画像の一覧', 'broken.png — 図 — 図を読めません', 'empty.png — 図 — まだ描かれていません', 'late.png — 図 — 絵がまだありません']);
  await click(wc, '.card');
  await expectSoon('settings:japanese:card', () => js(`[document.querySelector('.back').textContent, ${NOTICE}]`), ['← 一覧へ', '図を読めません']);
  await toEnglish();
  await expectSoon('settings:english:card', () => js(`[document.querySelector('.back').textContent, ${NOTICE}]`), ['← All pictures', 'The drawing cannot be read']);
  await allEnglish('card');
  await back();
  await debug('open', 'bin.dat');
  await expectSoon('settings:notice:japanese', () => js(NOTICE), '表示できません');
  await toEnglish();
  await expectSoon('settings:notice:english', () => js(NOTICE), 'This file cannot be shown');
  await allEnglish('notice');
  await back();
  await debug('open', 'README.md');
  for (const view of ['source', 'split']) {
    await debug('setView', view);
    if (view === 'source') {
      press(wc, 'F', ['control']);
      await expectSoon('settings:source:find', () => js(`document.querySelector('.cm-search input')?.placeholder`), '検索');
      await js(`document.querySelector('.source .cm-content').id = 'same-source'; 0`);
    } else await until(() => js(`!!document.querySelector('.note-scroll .milkdown')`), Boolean);
    await toEnglish();
    await allEnglish(view);
    if (view === 'source') await expectSoon('settings:source:find:english', () => js(`[document.querySelector('.cm-search input')?.placeholder, !!document.querySelector('#same-source')]`), ['Find', true]);
    await back();
  }
  await debug('setView', 'preview');

  // The questions of the main process.
  await toEnglish();
  const asked = [];
  const showMessageBox = dialog.showMessageBox;
  dialog.showMessageBox = async (...args) => { asked.push(args.at(-1)); return { response: 1 }; };
  delete process.env.KONAI_NOTE_CONFIRM;
  await debug('treeAction', 'delete', 'code.ts');
  menuItem(wc, 'Help', 'About konai-note');
  await expectSoon('settings:english:questions', () => asked.map(({ message, buttons }) => [message, buttons]), [['Move “code.ts” to the trash?', ['Move to Trash', 'Cancel']], ['konai-note', ['OK']]]);
  dialog.showMessageBox = showMessageBox;
  process.env.KONAI_NOTE_CONFIRM = 'yes';
  check('settings:english:questions:kept', fs.existsSync(path.join(dir, 'code.ts')), 'it was deleted');

  // What is not saved yet is there after the change, also when it cannot be saved, and under a question.
  await debug('open', 'docs/api.md');
  const { write } = answers;
  answers.write = async () => { throw new Error('write on purpose'); };
  await type('kept');
  await back();
  const mine = 'API\n===\n\n\nWritten\\-so\n* * *\n\nkept\n';
  await expectSoon('settings:language:unsaved', async () => [await text(), await dirty(), disk('docs/api.md') === mine], [mine, true, false]);
  await logged('settings:language:unsaved:logged', /write on purpose/);
  answers.write = write;
  await type('!');
  await expectSoon('settings:language:unsaved:saved', () => disk('docs/api.md'), mine.replace('kept', 'kept!'));
  await type('?');
  put('docs/api.md', 'other\n');
  await debug('state');
  BrowserWindow.getAllWindows()[0].webContents.send('changed', ['docs/api.md']);
  await expectSoon('settings:language:question', () => js(`document.querySelector('.bar span')?.textContent`), 'このノートは外で変更されました');
  await toEnglish();
  await expectSoon('settings:language:question:english', () => js(`[...document.querySelectorAll('.bar > *')].map((e) => e.textContent)`), ['This note was changed outside the app', 'Reload', 'Keep mine']);
  check('settings:language:question:text', (await text()).endsWith('kept!?\n') && disk('docs/api.md') === 'other\n', JSON.stringify([await text(), disk('docs/api.md')]));
  await debug('barAction', 'keep');
  await expectSoon('settings:language:question:kept', () => disk('docs/api.md'), mine.replace('kept', 'kept!?'));
  // A conversion is not cut off by a language that is asked for in it: the pane waits for its end.
  await js(`document.querySelector('.content .milkdown').id = 'before'; 0`);
  await startComposition();
  await js(`document.querySelector('${OTHER_LANGUAGE}').click()`);
  await sleep(200);
  check('settings:language:composing', await js(`!!document.querySelector('#before')`), 'the pane went in a conversion');
  await endComposition();
  await expectSoon('settings:language:composing:after', async () => [await js(`!!document.querySelector('#before')`), await text()], [false, mine.replace('kept', 'kept!?')]);
  await toEnglish();
  // The keyboard is in the note after it, at the same place, also when there was a conversion.
  for (const composing of [false, true]) {
    const name = composing ? 'in-conversion' : 'typing';
    await until(() => js(`!!document.querySelector('.content .loading')`), (loading) => !loading);
    await select('p:last-of-type', 4);
    if (composing) await startComposition();
    await js(`document.querySelector('.content .milkdown').id = 'before'; 0`);
    await js(`document.querySelector('${OTHER_LANGUAGE}').click()`);
    // The browser's own end of it, which the made-up conversion has not, comes when the focus goes.
    if (composing) await until(() => js(`document.activeElement === document.body`), Boolean), await endComposition();
    await until(() => js(`!!document.querySelector('#before')`), (old) => !old);
    await expectSoon(`settings:language:${name}:focus`, () => js(`!!document.activeElement.closest('.content .ProseMirror')`), true);
    await typeKeys(composing ? 'B' : 'A');
    await expectSoon(`settings:language:${name}:goes-on`, async () => (await text()).split('\n').at(-2), composing ? 'keptBA!?' : 'keptA!?');
  }

  // The first item of the `/` menu. What is typed for it is taken away again.
  await debug('open', 'README.md');
  await select('p', undefined);
  press(wc, 'End');
  for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
  await sleep(150);
  await typeKeys('/');
  await expectSoon('settings:english:slash', async () => (await slashItems(js)).slice(0, 2), ['Text', 'Heading 1']);
  press(wc, 'Escape');
  press(wc, 'Backspace');
  await sleep(1200);

  // --- Theme ---
  const button = () => js(`document.querySelector('.settings-bar .theme').textContent`);
  await click(wc, '.settings-bar .theme');
  await expectSoon('settings:light', async () => [await theme(js), await button(), kept().theme, nativeTheme.themeSource], ['light', 'Light', 'light', 'light']);
  check('settings:light:note', await lightness(js, '.content .milkdown') > 0.9, String(await lightness(js, '.content .milkdown')));
  // Crepe makes the editor of a code block when it comes near to what is seen.
  const toCode = async () => {
    await js(`document.querySelector('.content .milkdown-code-block').scrollIntoView({ block: 'center' })`);
    await until(() => js(`!!document.querySelector('.content .milkdown-code-block .cm-editor')`), Boolean);
  };
  await toCode();
  check('settings:light:code', await lightness(js, '.content .milkdown-code-block .cm-editor') > 0.85, String(await lightness(js, '.content .milkdown-code-block .cm-editor')));
  await js(`document.querySelector('.content .ProseMirror img[src^="data:"]').scrollIntoView({ block: 'center' })`);
  const inPicture = async () => {
    await sleep(300);
    const { x, y } = await js(`(() => { const r = document.querySelector('.content .ProseMirror img[src^="data:"]').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 15 }; })()`);
    return lightnessAt(wc, x, y);
  };
  const lightPicture = await inPicture();
  await click(wc, '.settings-bar .theme');
  await expectSoon('settings:dark', async () => [await theme(js), await button(), kept().theme], ['dark', 'Dark', 'dark']);
  await expectSoon('settings:dark:window', () => BrowserWindow.fromWebContents(wc).getBackgroundColor().toLowerCase(), '#1a1a1a');
  await toCode();
  for (const part of ['.content .milkdown', '.side', '.status', '.content .milkdown-code-block', '.content .milkdown-code-block .cm-editor']) {
    const got = await lightness(js, part);
    check(`settings:dark:${part}`, got < 0.3, String(got));
    const ink = await lightness(js, part, 'color');
    check(`settings:dark:${part}:letters`, ink > 0.5, String(ink));
  }
  await click(wc, '.tree [data-path="asset"] span:last-child');
  await until(() => js(`!!document.querySelector('.card')`), Boolean);
  for (const [part, property, isLight] of [['.pictures', 'backgroundColor', false], ['.card-picture', 'backgroundColor', false], ['.card-name', 'color', true], ['.card-said', 'color', true]]) {
    const got = await lightness(js, part, property);
    check(`settings:dark:${part}:${property}`, isLight ? got > 0.5 : got < 0.3, String(got));
  }
  await debug('open', 'README.md');
  await toCode();
  await js(`document.querySelector('.content .ProseMirror img[src^="data:"]').scrollIntoView({ block: 'center' })`);
  const darkPicture = await inPicture();
  check('settings:dark:picture', lightPicture > 0.9 && darkPicture < 0.3, `${lightPicture}, ${darkPicture}`);
  await click(wc, '.settings-bar .theme');
  await expectSoon('settings:system', async () => [await button(), nativeTheme.themeSource], ['Match System', 'system']);
  // The OS changes.
  for (const [source, wanted] of [['dark', 'dark'], ['light', 'light']]) {
    nativeTheme.themeSource = source;
    await expectSoon(`settings:system:follows:${source}`, async () => [await theme(js), await button()], [wanted, 'Match System']);
  }
  nativeTheme.themeSource = 'system';
  for (const wanted of ['light', 'dark']) {
    await click(wc, '.settings-bar .theme');
    await expectSoon(`settings:theme:${wanted}`, () => theme(js), wanted);
  }

  // --- Size: the note and the source, not the frame ---
  const sizes = () => js(`['.content .ProseMirror p', '.row', '.status'].map((s) => document.querySelector(s)).map((e) => e && parseFloat(getComputedStyle(e).fontSize))`);
  const percent = () => js(`document.querySelector('.settings-bar .text-size').textContent`);
  const [, ROW, STATUS] = await sizes();
  await expectSoon('settings:size:first', sizes, [15, ROW, STATUS]);
  check('settings:size:frame', ROW > 0 && STATUS > 0, `${ROW}, ${STATUS}`);
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  press(wc, '=', ['control']);
  await expectSoon('settings:size:ctrl-=', async () => [await sizes(), await percent()], [[16, ROW, STATUS], '107%']);
  press(wc, 'Plus', ['control', 'shift']);
  await expectSoon('settings:size:ctrl-plus', sizes, [17, ROW, STATUS]);
  press(wc, '-', ['control']);
  await expectSoon('settings:size:ctrl-minus', sizes, [16, ROW, STATUS]);
  press(wc, '0', ['control']);
  await expectSoon('settings:size:ctrl-0', async () => [await sizes(), await percent()], [[15, ROW, STATUS], '100%']);
  for (let i = 0; i < 4; i++) menuItem(wc, 'View', 'Smaller Text');
  await expectSoon('settings:size:least', async () => [(await sizes())[0], await percent(), await js(`document.querySelector('.settings-bar .smaller').disabled`)], [12, '80%', true]);
  menuItem(wc, 'View', 'Normal Text Size');
  // Held down, the keys go on; those that save do not.
  await expectSoon('settings:size:normal', percent, '100%');
  const hold = (keyCode) => { for (const isAutoRepeat of [false, true, true]) wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: isAutoRepeat ? ['control', 'isautorepeat'] : ['control'] }); wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: ['control'] }); };
  hold('=');
  await expectSoon('settings:size:held', percent, '120%');
  hold('-');
  await expectSoon('settings:size:held:back', percent, '100%');
  // Each save that is asked for would try again to write what could not be written.
  const { write: writeNote } = answers;
  let writes = 0;
  answers.write = async () => { writes++; throw new Error('held on purpose'); };
  await type('held');
  await expectSoon('settings:save:failed', status, 'Cannot be saved');
  writes = 0;
  hold('S');
  await until(() => writes, Boolean);
  await sleep(500);
  check('settings:save:held', writes === 1, `${writes} times`);
  await logged('settings:save:held:logged', /held on purpose/);
  answers.write = writeNote;
  hold('S');
  await expectSoon('settings:save:held:saved', async () => [await status(), await dirty(), disk('README.md').endsWith('\n\nheld\n')], ['Saved', false, true]);
  for (let i = 0; i < 3; i++) await click(wc, '.settings-bar .larger');
  await expectSoon('settings:size:18', async () => [(await sizes())[0], kept().fontSize], [18, 18]);
  check('settings:size:not-written', !await dirty(), 'the note is dirty');

  // --- The view and the list. A large note does not change what is wanted ---
  await debug('setView', 'split');
  await expectSoon('settings:size:source', () => js(`(() => { const e = document.querySelector('.source .cm-content'); return e && parseFloat(getComputedStyle(e).fontSize); })()`), 16.8);
  await debug('open', 'large.md');
  await expectSoon('settings:view:large', async () => [(await debug('state')).view, kept().view], ['source', 'split']);
  await sourceAtRest(js, wc, 'settings:view:large:at-rest', 'Down');
  await debug('open', 'README.md');
  await expectSoon('settings:view', async () => (await debug('state')).view, 'split');
  press(wc, 'L', ['control', 'shift']);
  await expectSoon('settings:sidebar', () => [kept().sidebar, kept().lang, kept().theme], [false, 'en', 'dark']);

  // --- What the main process does not take ---
  const asIs = JSON.stringify(kept());
  await js(`window.konaiNote.saveSettings({ ...${asIs}, lang: 'fr', lastRoot: '/etc', konaiDraw: '/etc/konai-draw', more: 1 })`);
  check('settings:checked', JSON.stringify(kept()) === asIs, JSON.stringify(kept()));
  // It cannot be written: the person is told, and has what they chose until the app ends.
  const { saveSettings } = answers;
  answers.saveSettings = async () => { throw new Error('settings on purpose'); };
  await click(wc, '.settings-bar .larger');
  await expectSoon('settings:not-saved', async () => [await message(), await percent()], ['The settings could not be saved', '127%']);
  await logged('settings:not-saved:logged', /settings on purpose/);
  await messageRoom(debug, js, wc, logged);
  answers.saveSettings = saveSettings;
  await click(wc, '.settings-bar .smaller');
  await expectSoon('settings:saved-again', async () => [kept().fontSize, await message()], [18, '']);
  check('settings:not-in-the-project', fs.readdirSync(dir).sort().join() === ['README.md', 'asset', 'bin.dat', 'code.ts', 'docs', 'drawings.md', 'large.md'].sort().join(), String(fs.readdirSync(dir)));
}

/** A message is seen in the narrowest window, whatever else is in the bottom bar. Saving the settings fails by now. */
async function messageRoom(debug, js, wc, logged) {
  const win = BrowserWindow.fromWebContents(wc);
  const size = win.getContentSize();
  win.setContentSize(640, 452);
  await debug('open', LONG_PATH);
  /** Of the message: how much of it is seen, and what is wrong in the bar. */
  const seen = () => js(`(() => {
    const bar = document.querySelector('.status').getBoundingClientRect();
    const parts = [...document.querySelectorAll('.status > *, .status button')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().width > 0);
    const wrong = [];
    for (const a of parts) {
      const r = a.getBoundingClientRect();
      if (r.left < bar.left || r.right > bar.right + 0.5 || r.top < bar.top || r.bottom > bar.bottom + 0.5) wrong.push(a.className + ' leaves the bar');
      for (const b of parts) {
        const q = b.getBoundingClientRect();
        if (a !== b && !a.contains(b) && !b.contains(a) && r.left < q.right - 0.5 && q.left < r.right - 0.5 && r.top < q.bottom - 0.5 && q.top < r.bottom - 0.5) wrong.push(a.className + ' is over ' + b.className);
      }
    }
    const message = document.querySelector('.message');
    const range = document.createRange();
    range.selectNodeContents(message);
    const width = message.getBoundingClientRect().width;
    return { said: message.textContent, all: width > 0 && width + 1 >= range.getBoundingClientRect().width, cut: width > 0 && message.scrollWidth > message.clientWidth, title: message.title === message.textContent, path: document.querySelector('.path').title, wide: innerWidth, wrong };
  })()`);
  for (const lost of [false, true]) {
    if (lost) wc.send('followLost');
    for (const [lang, said] of [['ja', '設定を保存できませんでした'], ['en', 'The settings could not be saved']]) {
      await click(wc, OTHER_LANGUAGE);
      const name = `settings:bar:${lang}${lost ? ':watch-lost' : ''}`;
      await expectSoon(name, seen, { said, all: true, cut: false, title: true, path: LONG_PATH, wide: 640, wrong: [] });
      await logged(`${name}:logged`, /settings on purpose/);
      await shot(wc, `bar-${lang}${lost ? '-watch-lost' : ''}`);
    }
  }
  // Longer than the bar: cut, and still in it.
  await js(`document.querySelector('.message').textContent = 'long '.repeat(60)`);
  await expectSoon('settings:bar:too-long', async () => { const { cut, wrong } = await seen(); return [cut, wrong]; }, [true, []]);
  await click(wc, '.watch-lost button');
  await expectSoon('settings:bar:followed-again', () => js(`document.querySelector('.watch-lost').hidden`), true);
  await debug('open', 'README.md');
  win.setContentSize(...size);
}

/** Started again: all is as it was left. */
async function settingsStay(debug, js, wc) {
  await expectSoon('settings:again:window', () => BrowserWindow.fromWebContents(wc).getBackgroundColor().toLowerCase(), '#1a1a1a');
  await expectSoon('settings:again', async () => [await theme(js), await js(`document.documentElement.lang`), await js(BAR), await js(`document.querySelector('.side').getBoundingClientRect().width`)],
    ['dark', 'en', ['−', '120%', '+', 'Dark', '日本語', 'EN'], 0]);
  check('settings:again:menu-bar', !menuLabels().some((label) => JAPANESE.test(label)), String(menuLabels()));
  await debug('open', 'README.md');
  await expectSoon('settings:again:view', async () => (await debug('state')).view, 'split');
  await debug('setView', 'preview');
  const got = await lightness(js, '.content .milkdown');
  check('settings:again:note', got < 0.3, String(got));
  await expectSoon('settings:again:size', () => js(`(() => { const e = document.querySelector('.content .ProseMirror p'); return e && getComputedStyle(e).fontSize; })()`), '18px');
}

/** Started without Chromium's sandbox: that is said, for as long as the app runs. */
async function openUnprotected(debug, js, wc) {
  await expectSoon('open:unprotected:list', async () => (await debug('state')).tree.includes('docs'), true);
  await expectSoon('open:unprotected', () => js(UNPROTECTED), '保護（サンドボックス）なしで動いています。README の「sandbox」を見てください');
  await debug('open', 'docs/api.md');
  await expectSoon('open:unprotected:stays', async () => [(await debug('state')).file, await js(UNPROTECTED) !== null], ['docs/api.md', true]);
  await shot(wc, 'unprotected');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:unprotected:english', () => js(UNPROTECTED), 'Running without protection (the sandbox). See “sandbox” in the README');
  // On the disk, too, one after the other: the next start reads it there.
  await expectSoon('open:unprotected:english:kept', () => kept().lang, 'en');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:unprotected:japanese', async () => [await js(`document.documentElement.lang`), kept().lang], ['ja', 'ja']);
}

/** The portable app is given `.`: it cannot know what that is, does not open its own folder, and says so. */
async function openPortable(debug, js, wc) {
  const said = () => js(`document.querySelector('.notice p')?.textContent`);
  await expectSoon('open:portable', async () => [await said(), await js('window.konaiNote.opened()')],
    ['持ち運び版（portable）は、打たれた場所が分かりません。フォルダやファイルは、フルパスで渡してください。', { root: null, rootName: '', file: null, fullPathNeeded: true, notFound: null, sandboxed: true }]);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:portable:english', said, 'The portable app cannot tell where it was called from. Give the full path of the folder or file.');
  // On the disk, too, one after the other: the next start reads it there.
  await expectSoon('open:portable:english:kept', () => kept().lang, 'en');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:portable:japanese', async () => [await js(`document.documentElement.lang`), kept().lang], ['ja', 'ja']);
}

/** What is named on the command line is not there: that is said, and not only an empty window shown. */
async function openNotFound(debug, js, wc) {
  const said = () => js(`document.querySelector('.notice p')?.textContent`);
  await expectSoon('open:not-found', async () => [await said(), await js(`document.querySelector('.notice button')?.textContent`)], ['「docs/typo.md」が見つかりません。打ったパスを確かめるか、フォルダを開いてください。', 'フォルダを開く']);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:not-found:english', said, '“docs/typo.md” was not found. Check the path that was typed, or open a folder.');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('open:not-found:japanese', () => js(`document.documentElement.lang`), 'ja');
}

/** An empty folder: how to make a note is said, and File > New Note does it. */
async function firstNote(debug, js, wc) {
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'nothing');
  const editing = () => js(`(() => { const input = document.querySelector('.tree .edit input'); return !!input && document.activeElement === input; })()`);
  const name = async (typed) => { await wc.insertText(typed); press(wc, 'Enter'); };
  const HINT = 'ここにノートを作るには、メニューの［ファイル］→［新規ノート］（Ctrl+N）を選びます。';
  const file = async () => (await debug('state')).file;
  await expectSoon('files:none:hint', () => js(NOTICE), HINT);
  await shot(wc, 'no-notes');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('files:none:hint:english', () => js(NOTICE), 'To make a note here, choose File > New Note (Ctrl+N).');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('files:none:hint:japanese', () => js(NOTICE), HINT);
  // Another kind of file does not count, and takes the place of the hint while it is open.
  fs.writeFileSync(path.join(dir, 'x.ts'), 'x');
  await debug('open', 'x.ts');
  await expectSoon('files:none:other-file', async () => [await js(NOTICE), await js(`document.querySelector('.content pre')?.textContent`)], [null, 'x']);
  await debug('treeAction', 'delete', 'x.ts');
  await expectSoon('files:none:hint:again', () => js(NOTICE), HINT);

  // With the list put away: it is needed for the name.
  press(wc, 'L', ['control', 'shift']);
  await expectSoon('files:none:list-away', () => js(`document.querySelector('.side').classList.contains('closed')`), true);
  await click(wc, '.content .notice button');
  await expectSoon('files:none:button', editing, true);
  press(wc, 'Escape');
  await expectSoon('files:none:button:escape', editing, false);
  menuItem(wc, 'ファイル', '新規ノート');
  await expectSoon('files:new-note:menu', editing, true);
  await name('plan.final');
  await expectSoon('files:new-note:menu:made', async () => [fs.readdirSync(dir), await file(), await js(NOTICE), await js(`document.activeElement === document.querySelector('.content .ProseMirror')`)], [['plan.final.md'], 'plan.final.md', null, true]);
  // Beside the open note, and with the keyboard in it.
  await debug('treeAction', 'newFolder', '', 'docs');
  await debug('treeAction', 'newNote', 'docs', 'a');
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  press(wc, 'N', ['control']);
  await expectSoon('files:new-note:key', editing, true);
  await name('b');
  await expectSoon('files:new-note:key:made', async () => [fs.readdirSync(path.join(dir, 'docs')).sort(), await file()], [['a.md', 'b.md'], 'docs/b.md']);
}

/** The file of the settings is broken, and there is no argument. */
async function settingsBroken(debug, js, wc) {
  const button = () => js(`document.querySelector('.notice button')?.textContent`);
  await expectSoon('settings:broken', async () => [await button(), await js(BAR)], ['フォルダを開く', ['−', '100%', '+', 'OS に合わせる', '日本語', 'EN']]);
  check('settings:broken:left', fs.readFileSync(settingsFile, 'utf8') === '{broken', fs.readFileSync(settingsFile, 'utf8'));
  // On the welcome, too.
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('settings:welcome:english', async () => [await button(), kept().lang], ['Open folder', 'en']);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('settings:welcome:japanese', button, 'フォルダを開く');
  if (process.env.KONAI_NOTE_SHOTS) {
    for (const name of ['light', 'dark']) {
      await click(wc, '.settings-bar .theme');
      await shot(wc, `${name}-welcome`);
    }
    await click(wc, '.settings-bar .theme');
  }
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(process.env.KONAI_NOTE_TEMP, 'last')] });
  await click(wc, '.notice button');
  await expectSoon('settings:folder:kept', async () => [(await debug('state')).tree, kept().lastRoot && path.basename(kept().lastRoot)], [['here.md'], 'last']);
}

async function settingsLastFolder(debug) {
  await expectSoon('settings:last-folder', async () => { const { tree, file } = await debug('state'); return [tree, file]; }, [['here.md'], null]);
}

async function settingsLastFolderGone(debug, js) {
  await expectSoon('settings:last-folder:gone', async () => [await js(`document.querySelector('.notice button')?.textContent`), (await debug('state')).tree], ['フォルダを開く', []]);
}

/** The `/` menu, tables, undo and redo, with real keys; and what is said when changes cannot be followed. */
async function writing(debug, js, wc) {
  const { disk, put, stamp, text, dirty } = noteTools('writing', debug, js);
  const { select, typeKeys } = typingTools(js, wc);
  const key = async (keyCode, modifiers = []) => { press(wc, keyCode, modifiers); await sleep(150); };
  const enter = async () => { for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' }); await sleep(150); };
  const looking = Boolean(process.env.KONAI_NOTE_SHOTS);

  // --- The `/` menu ---
  const ITEMS = ['本文', '見出し 1', '見出し 2', '見出し 3', '見出し 4', '見出し 5', '見出し 6', '引用', '区切り線', '箇条書き', '番号付きリスト', 'タスクリスト', '画像', 'コード', '表'];
  await debug('open', 'empty.md');
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await typeKeys('/');
  await expectSoon('writing:slash', () => slashItems(js), ITEMS);
  await shot(wc, 'light-slash');
  await key('Escape');
  await key('Backspace');
  for (const [item, down, typed, wanted] of [
    ['見出し 1', 1, 't', /^# t\n$/], ['引用', 7, 't', /^> t\n$/], ['区切り線', 8, 't', /^(\*\*\*|---)\n\nt\n$/], ['箇条書き', 9, 't', /^[*-] t\n$/],
    ['番号付きリスト', 10, 't', /^1\. t\n$/], ['タスクリスト', 11, 't', /^[*-] \[ \] t\n$/], ['コード', 13, 't', /^```\nt\n```\n$/], ['表', 14, 't', /^\| t *\| +\| +\|\n\| :-+ \| :-+ \| :-+ \|\n/],
  ]) {
    const file = `slash-${down}.md`;
    put(file, '');
    await debug('open', file);
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    await typeKeys('/');
    // Each key is seen in the menu before the next one.
    const steps = [];
    for (let i = 0; i <= down; i++) {
      if (i > 0) press(wc, 'Down');
      steps.push(await until(() => slashChosen(js), (chosen) => chosen === ITEMS[i]));
    }
    check(`writing:slash:${item}:keys`, steps.join() === ITEMS.slice(0, down + 1).join(), steps.join());
    await enter();
    await until(async () => (await slashItems(js)).length, (n) => n === 0);
    await typeKeys(typed);
    const got = await until(() => disk(file), (body) => wanted.test(body));
    check(`writing:slash:${item}`, wanted.test(got), JSON.stringify(got));
  }

  // The menu opens and scrolls under a mouse that lies still: the keys choose. One that moves does choose.
  put('slash-mouse.md', '');
  await debug('open', 'slash-mouse.md');
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await typeKeys('/');
  await until(() => slashChosen(js), (chosen) => chosen === ITEMS[0]);
  const itemAt = (i) => js(`(() => { const r = document.querySelectorAll('.milkdown-slash-menu .menu-group li')[${i}].getBoundingClientRect(); return { x: Math.round(r.x + 30), y: Math.round(r.y + r.height / 2) }; })()`);
  const rest = await itemAt(2);
  await key('Escape');
  await key('Backspace');
  wc.sendInputEvent({ type: 'mouseMove', ...rest });
  await until(() => js(`document.querySelector('.content .ProseMirror')?.textContent`), (left) => left === '');
  await typeKeys('/');
  const chosen = [];
  for (let i = 0; i < ITEMS.length; i++) {
    if (i > 0) press(wc, 'Down');
    // Seen, and still so when the browser has told what lies under the mouse.
    await until(() => slashChosen(js), (one) => one === ITEMS[i], 10);
    await sleep(100);
    chosen.push(await slashChosen(js));
  }
  check('writing:slash:mouse-at-rest', chosen.join() === ITEMS.join(), chosen.join());
  check('writing:slash:mouse-at-rest:on-it', await js(`!!document.elementFromPoint(${rest.x}, ${rest.y})?.closest('.milkdown-slash-menu')`), 'the menu is not under the mouse');
  for (let i = 0; i < ITEMS.length; i++) press(wc, 'Up');
  await until(() => slashChosen(js), (one) => one === ITEMS[0]);
  // The menu scrolls back in its own time.
  let top = null;
  await until(async () => { const before = top; top = (await itemAt(0)).y; return top > 0 && top === before; }, Boolean);
  for (const i of [1, 2]) {
    wc.sendInputEvent({ type: 'mouseMove', ...await itemAt(i) });
    await expectSoon(`writing:slash:mouse-moves:${i}`, () => slashChosen(js), ITEMS[i]);
  }
  await key('Escape');
  await key('Backspace');

  // --- Tables ---
  const cell = () => js(`(() => { const at = getSelection().anchorNode; const e = (at instanceof Element ? at : at?.parentElement)?.closest('th, td'); return e ? [e.parentElement.rowIndex ?? -1, e.cellIndex, e.textContent] : null; })()`);
  await debug('open', 'table.md');
  /** Presses a cell with the mouse. */
  const pressCell = async (row, column) => {
    const { x, y } = await js(`(() => { const r = document.querySelectorAll('.content .ProseMirror tr')[${row}].children[${column}].getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
    await sleep(300);
  };
  await pressCell(0, 0);
  await key('End');
  await typeKeys('1');
  await expectSoon('writing:table:press-and-type', async () => (await text()).includes('| a1 | b |') || (await text()).includes('| a1  | b'), true);
  await key('Tab');
  await expectSoon('writing:table:tab', async () => (await cell())?.[2], 'b');
  await key('Tab');
  await expectSoon('writing:table:tab:next-row', async () => (await cell())?.[2], 'x');
  await key('Tab', ['shift']);
  await expectSoon('writing:table:shift-tab', async () => (await cell())?.[2], 'b');
  await key('Tab');
  await key('Tab');
  await expectSoon('writing:table:last', async () => (await cell())?.[2], 'y');
  // Tab in the last cell: a new row, and one undo takes it back.
  const rows = () => js(`document.querySelectorAll('.content .ProseMirror tr').length`);
  await expectSoon('writing:table:last:saved', () => disk('table.md').includes('a1'), true);
  const twoRows = disk('table.md');
  // Tab has selected what is in the cell.
  await key('End');
  // A real conversion: the browser gives the key as one of it.
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('Input.imeSetComposition', { text: 'へ', selectionStart: 1, selectionEnd: 1 });
  await expectSoon('writing:table:last:tab:conversion', async () => (await cell())?.[2], 'yへ');
  await js(`window.addEventListener('keydown', (e) => { window.__inConversion = e.isComposing; }, { capture: true, once: true }); 0`);
  await key('Tab');
  await until(() => js('window.__inConversion'), (there) => there !== undefined);
  check('writing:table:last:tab:composing', await js('window.__inConversion') === true && await rows() === 2 && (await cell())?.[2] === 'yへ', JSON.stringify([await js('window.__inConversion'), await rows(), await cell()]));
  await wc.debugger.sendCommand('Input.insertText', { text: 'へ' });
  await sleep(600);
  await key('Z', ['control']);
  await expectSoon('writing:table:last:tab:conversion:over', async () => [(await cell())?.[2], await dirty(), disk('table.md') === twoRows], ['y', false, true]);
  await key('Tab');
  await expectSoon('writing:table:last:tab', async () => [await rows(), await cell()], [3, [2, 0, '']]);
  await expectSoon('writing:table:last:tab:saved', () => disk('table.md').replace(/\n\| +\| +\|\n(?=\nafter)/, '\n<new>\n'), twoRows.replace('\n\nafter', '\n<new>\n\nafter'));
  await key('Z', ['control']);
  await expectSoon('writing:table:last:tab:undone', async () => [await rows(), (await cell())?.[2], disk('table.md') === twoRows], [2, 'y', true]);
  await key('Tab');
  await typeKeys('n');
  await key('Tab');
  await typeKeys('m');
  await expectSoon('writing:table:last:tab:typed', () => disk('table.md').replace(/\n\| n +\| m +\|\n(?=\nafter)/, '\n<new>\n'), twoRows.replace('\n\nafter', '\n<new>\n\nafter'));
  await key('Tab', ['shift']);
  await expectSoon('writing:table:last:shift-tab', async () => (await cell())?.[2], 'n');
  for (let i = 0; i < 4 && await rows() > 2; i++) await key('Z', ['control']);
  await expectSoon('writing:table:saved', () => /^Before\n\n\| a1 +\| b +\|\n.*\n\| x +\| y +\|\n\nafter\\-wards\n$/.test(disk('table.md')), true);
  // A table with its header only: one row comes, and goes.
  const header = 'be\\-fore\n\n| a | b |\n| - | - |\n\nafter\\-wards\n';
  put('header.md', header);
  await debug('open', 'header.md');
  await pressCell(0, 1);
  await key('Tab');
  await expectSoon('writing:table:header:tab', async () => [await rows(), await cell(), disk('header.md')], [2, [1, 0, ''], header.replace('- |\n\n', '- |\n|   |   |\n\n')]);
  await key('Z', ['control']);
  await expectSoon('writing:table:header:tab:undone', async () => [await rows(), (await cell())?.[2], disk('header.md')], [1, 'b', header]);
  await pressCell(0, 1);
  await key('End');
  await typeKeys('1');
  await expectSoon('writing:table:header:typed', () => disk('header.md').replace(/-+/g, '-'), header.replace('| b |', '| b1 |').replace(/-+/g, '-'));
  await tableButtons(debug, js, wc, { disk, pressCell });

  // --- Undo and redo: at the text of the file again, there is nothing to save ---
  for (const view of ['preview', 'source']) {
    await debug('open', 'undo.md');
    await debug('setView', view);
    const loaded = disk('undo.md');
    for (const [name, again] of [['ctrl-shift-z', ['Z', ['control', 'shift']]], ['ctrl-y', ['Y', ['control']]]]) {
      const before = stamp('undo.md');
      await debug('type', 'U');
      const typed = await text();
      check(`writing:undo:${view}:${name}:typed`, typed.includes('endU') || typed.endsWith('\nU'), JSON.stringify(typed));
      await js(`document.querySelector('.content ${view === 'source' ? '.cm-content' : '.ProseMirror'}').focus()`);
      await key('Z', ['control']);
      await expectSoon(`writing:undo:${view}:${name}:undone`, async () => [await text(), await dirty()], [loaded, false]);
      await sleep(1200);
      check(`writing:undo:${view}:${name}:not-written`, stamp('undo.md') === before, 'the file was written');
      await key(...again);
      await expectSoon(`writing:undo:${view}:${name}:redone`, text, typed);
      await expectSoon(`writing:undo:${view}:${name}:redone:saved`, () => disk('undo.md'), typed);
      await key('Z', ['control']);
      await expectSoon(`writing:undo:${view}:${name}:back`, () => disk('undo.md'), loaded);
    }
  }
  await debug('setView', 'preview');

  // --- An empty line of the file that is typed in, and cut in two ---
  const splitLine = async (name, keys, wanted) => {
    put('line.md', 'a\n\n<br />\n\nb\\-c\n');
    await debug('open', 'empty.md');
    await debug('open', 'line.md');
    await js(`(() => { document.querySelector('.content .ProseMirror').focus(); getSelection().collapse(document.querySelectorAll('.content .ProseMirror > p')[1], 0); })()`);
    await sleep(250);
    await keys();
    await sleep(1200);
    await expectSoon(`writing:line:${name}`, () => disk('line.md'), wanted);
  };
  await splitLine('enter-at-start', async () => { await typeKeys('xy'); await key('Home'); await enter(); }, 'a\n\nxy\n\nb\\-c\n');
  await splitLine('enter-inside', async () => { await typeKeys('xy'); await key('Left'); await enter(); }, 'a\n\nx\n\ny\n\nb\\-c\n');
  await splitLine('enter-in-empty', enter, 'a\n\n<br />\n\nb\\-c\n');
  await splitLine('undone', async () => { await enter(); await key('Z', ['control']); }, 'a\n\n<br />\n\nb\\-c\n');
  await splitLine('typed-and-taken-away', async () => { await typeKeys('x'); await key('Backspace'); }, 'a\n\n<br />\n\nb\\-c\n');

  // --- Changes cannot be followed any more ---
  const line = () => js(`(() => { const e = document.querySelector('.watch-lost'); return e.checkVisibility() ? [...e.children].map((c) => c.textContent) : null; })()`);
  const LOST = ['外での変更を追えなくなりました', 'もう一度'];
  await expectSoon('writing:watch:first', line, null);
  await debug('open', 'undo.md');
  watchers.at(-1).emit('error', new Error('no more watchers'));
  await expectSoon('writing:watch:lost', line, LOST);
  await shot(wc, 'light-watch-lost');
  // It stays, whatever else is done; a save still does not go over what others have written.
  put('undo.md', 'from outside\n');
  await debug('open', 'table.md');
  await debug('open', 'undo.md');
  await expectSoon('writing:watch:stays', line, LOST);
  put('undo.md', 'from outside again\n');
  await debug('type', 'mine');
  await expectSoon('writing:watch:save-asks', async () => [await debug('bar'), disk('undo.md')], ['changed', 'from outside again\n']);
  await debug('barAction', 'reload');
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('writing:watch:english', line, ['Changes made outside are no longer followed', 'Try Again']);
  await barHeight(debug, js, wc, disk);
  await stateWidth(js, 'en', ['Saved', 'Saving…', 'Not saved yet', 'Cannot be saved']);
  await click(wc, OTHER_LANGUAGE);
  await expectSoon('writing:watch:japanese', line, LOST);
  await stateWidth(js, 'ja', ['保存済み', '保存中…', '未保存', '保存できません']);
  // Again in vain, then not: what was changed meanwhile is there.
  const { watch } = fs;
  fs.watch = () => { throw new Error('still none'); };
  await click(wc, '.watch-lost button');
  await sleep(300);
  await expectSoon('writing:watch:again:in-vain', line, LOST);
  fs.watch = watch;
  put('undo.md', 'meanwhile\n');
  put('meanwhile.md', '');
  const before = watchers.length;
  await click(wc, '.watch-lost button');
  await expectSoon('writing:watch:again', async () => [await line(), watchers.length - before, await text(), (await debug('state')).tree.includes('meanwhile.md')], [null, 1, 'meanwhile\n', true]);
  watchers.at(-1).emit('change', 'rename', 'later.md');
  put('later.md', '');
  watchers.at(-1).emit('change', 'rename', 'later.md');
  await expectSoon('writing:watch:follows', async () => (await debug('state')).tree.includes('later.md'), true);

  if (looking) await looks(debug, js, wc);
}

/** The bottom bar does not change its height while one types: where its parts just fit, the state would tip them over. */
async function barHeight(debug, js, wc, disk) {
  const win = BrowserWindow.fromWebContents(wc);
  const size = win.getContentSize();
  win.setContentSize(760, 600);
  await until(() => js('innerWidth'), (width) => width === 760);
  await js(`(() => {
    const [bar, state] = ['.status', '.save-state'].map((s) => document.querySelector(s));
    const note = () => window.__bar.push([state.textContent, bar.offsetHeight]);
    window.__bar = [];
    window.__barWatch = new MutationObserver(note);
    window.__barWatch.observe(state, { childList: true, characterData: true, subtree: true });
    note();
  })()`);
  await debug('type', 'bar');
  await expectSoon('writing:bar:saved', async () => [disk('undo.md').endsWith('bar\n'), (await js('window.__bar')).at(-1)[0]], [true, 'Saved']);
  const seen = await js('window.__barWatch.disconnect(); window.__bar');
  check('writing:bar:height', ['Not saved yet', 'Saving…', 'Saved'].every((text) => seen.some(([said]) => said === text)) && new Set(seen.map(([, height]) => height)).size === 1, JSON.stringify(seen));
  win.setContentSize(...size);
  await until(() => js('innerWidth'), (width) => width === size[0]);
}

/** Whatever the save state says, it is as wide, and none of it is cut: with any font. */
async function stateWidth(js, lang, texts) {
  const widths = await js(`(() => {
    const copy = document.querySelector('.save-state').cloneNode();
    document.querySelector('.status').append(copy);
    const got = ${JSON.stringify(texts)}.map((text, i) => {
      copy.textContent = text;
      copy.classList.toggle('failed', i === 3);
      const range = document.createRange();
      range.selectNodeContents(copy);
      const { width } = copy.getBoundingClientRect();
      return [width, range.getBoundingClientRect().width <= width + 0.1];
    });
    copy.remove();
    return got;
  })()`);
  check(`writing:bar:state-width:${lang}`, new Set(widths.map(([width]) => width)).size === 1 && widths.every(([, whole]) => whole), JSON.stringify(widths));
}

/** What the buttons of Crepe's tables do: rows and columns in, out and moved, and the three alignments. */
async function tableButtons(debug, js, wc, { disk, pressCell }) {
  const BODY = '| a | b |\n| - | - |\n| x | y |\n| v | w |\n';
  const at = (e) => `(() => { const r = ${e}.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; })()`;
  const cellAt = (row, column) => js(at(`document.querySelectorAll('.content .ProseMirror tr')[${row}].children[${column}]`));
  const move = async (x, y) => { wc.sendInputEvent({ type: 'mouseMove', x, y }); await sleep(300); };
  const pressAt = async ({ x, y }) => { await move(x, y); for (const type of ['mouseDown', 'mouseUp']) { wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 }); await sleep(50); } await sleep(300); };
  const start = async () => {
    fs.writeFileSync(path.join(process.env.KONAI_NOTE_TEMP, 'writing', 'align.md'), BODY);
    await debug('open', 'empty.md');
    await debug('open', 'align.md');
    await pressCell(1, 0);
  };
  const saved = (name, pattern) => expectSoon(`writing:table:${name}`, async () => { const body = disk('align.md'); return pattern.test(body) || body; }, true);
  /** The handle of a column or a row, and one of the buttons that come with it. */
  const handle = async (role, row, column) => {
    const { x, y } = await cellAt(row, column);
    await move(x, y);
    return js(at(`document.querySelector('.content [data-role="${role}-drag-handle"]')`));
  };
  const chosen = async (role, row, column, label) => {
    await pressAt(await handle(role, row, column));
    await pressAt(await js(at(`document.querySelector('.content [data-role="${role}-drag-handle"] button[aria-label="${label}"]')`)));
  };
  for (const [name, label, pattern] of [['left', '左にそろえる', /\| :-+ +\| -+ \|/], ['center', '中央にそろえる', /\| :-+: \| -+ \|/], ['right', '右にそろえる', /\| -+: \| -+ \|/]]) {
    await start();
    await chosen('col', 1, 0, label);
    await saved(`align:${name}`, pattern);
  }
  await start();
  await chosen('col', 1, 0, '列を消す');
  await saved('delete-column', /^\| b \|\n\| -+ \|\n\| y \|\n\| w \|\n$/);
  // Moved by its handle: here the page is told what a drag tells it. The real mouse does it in drags.cjs.
  for (const [role, [row, column], [toRow, toColumn], pattern] of [
    ['col', [1, 0], [1, 1], /^\| b \| a \|\n\| -+ \| -+ \|\n\| y \| x \|\n\| w \| v \|\n$/],
    ['row', [1, 0], [2, 0], /^\| a \| b \|\n\| -+ \| -+ \|\n\| v \| w \|\n\| x \| y \|\n$/],
  ]) {
    await start();
    const from = await handle(role, row, column);
    const to = await cellAt(toRow, toColumn);
    const tell = (target, type, { x, y }) => js(`${target}.dispatchEvent(new DragEvent('${type}', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, dataTransfer: new DataTransfer() }))`);
    await tell(`document.querySelector('.content [data-role="${role}-drag-handle"]')`, 'dragstart', from);
    await sleep(200);
    await tell('window', 'dragover', to);
    await sleep(200);
    await tell('window', 'drop', to);
    await saved(`move:${role}`, pattern);
  }
  await start();
  await chosen('row', 1, 0, '行を消す');
  await saved('delete-row', /^\| a \| b \|\n\| -+ \| -+ \|\n\| v \| w \|\n$/);
  // Between two cells, a line comes with a button on it.
  await start();
  const second = await cellAt(1, 1);
  await move(second.left + 1, second.y);
  await pressAt(await js(at(`document.querySelector('.content [data-role="y-line-drag-handle"] button')`)));
  await saved('add-column', /^\| a \| +\| b \|\n/);
  await start();
  const low = await cellAt(2, 0);
  await move(low.x, low.bottom - 1);
  await pressAt(await js(at(`document.querySelector('.content [data-role="x-line-drag-handle"] button')`)));
  await saved('add-row', /\| v \| w \|\n\| +\| +\|\n$/);
}

/** Pictures of the window in both themes, to look at. */
async function looks(debug, js, wc) {
  const { select, typeKeys } = typingTools(js, wc);
  for (const [i, name] of ['light', 'dark'].entries()) {
    if (i === 0) await until(async () => { await click(wc, '.settings-bar .theme'); await sleep(200); return js(`document.querySelector('.settings-bar .theme').textContent`); }, (label) => label === '明るい', 3);
    else await click(wc, '.settings-bar .theme');
    await sleep(300);
    await debug('open', 'looks.md');
    await shot(wc, `${name}-note`);
    await js(`document.querySelector('.note-scroll').scrollTop = 1e6; 0`);
    await sleep(500);
    await shot(wc, `${name}-note-end`);
    await js(`document.querySelector('.note-scroll').scrollTop = 0; 0`);
    await click(wc, '.tree [data-path="table.md"]', 'right');
    await shot(wc, `${name}-menu`);
    press(wc, 'Escape');
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    press(wc, 'F', ['control']);
    await sleep(200);
    await debug('find', 'を');
    await shot(wc, `${name}-find`);
    press(wc, 'Escape');
    await select('p', 0, 4);
    await sleep(400);
    await shot(wc, `${name}-toolbar`);
    await debug('setView', 'source');
    await js(`document.querySelector('.source .cm-content').focus()`);
    press(wc, 'F', ['control']);
    await sleep(300);
    await shot(wc, `${name}-source`);
    press(wc, 'Escape');
    await debug('setView', 'split');
    await sleep(800);
    await shot(wc, `${name}-split`);
    await debug('setView', 'preview');
    await debug('open', 'empty.md');
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    await typeKeys('/');
    await sleep(300);
    await shot(wc, `${name}-slash`);
    press(wc, 'Escape');
    press(wc, 'Backspace');
    await debug('open', 'align.md');
    const { x, y } = await js(`(() => { const r = document.querySelector('.content td').getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + 12) }; })()`);
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await sleep(400);
    await js(`document.querySelector('.content [data-role="col-drag-handle"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    await click(wc, '.content [data-role="col-drag-handle"]');
    await shot(wc, `${name}-table`);
    await debug('type', 'q');
    fs.writeFileSync(path.join(process.env.KONAI_NOTE_TEMP, 'writing', 'align.md'), `| ${name} | b |\n| --- | --- |\n| 1 | 2 |\n`);
    BrowserWindow.fromWebContents(wc).webContents.send('changed', ['align.md']);
    BrowserWindow.fromWebContents(wc).webContents.send('followLost');
    await until(() => debug('bar'), Boolean);
    await shot(wc, `${name}-bar`);
    await debug('barAction', 'reload');
  }
  await debug('open', 'looks.md');
  for (let i = 0; i < 9; i++) press(wc, '=', ['control']);
  await shot(wc, 'dark-largest');
  press(wc, '0', ['control']);
}

/** What each start of a step checks. */
const steps = {
  roundtrip: [roundtrip],
  open: [openFolder, openFile, openNothing, openUnprotected, openPortable, openNotFound, guarded({ check, dialog, expectSoon, message: () => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`document.querySelector('.message').textContent`), press })],
  files: [files, firstNote],
  save: [
    saving,
    leaving('close', (win) => win.close(), 'light'),
    // The item 終了 of the menu is this.
    leaving('quit', () => app.quit(), 'dark'),
    leavingFailed,
    leavingHung,
    leavingFrozen,
    latePicture({ answers, check, dialog, expectSoon, menuItem, noteTools, until, windowGone }),
    latePictureAtTheEnd({ answers, check, dialog, expectSoon, noteTools, until, windowGone }),
    failedSave({ answers, check, click, dialog, expectSoon, menuItem, noteTools, press, shot, sleep, until }),
  ],
  outside: [outside],
  images: [images, imagesBlocked, emptyParagraphs, drags({ check, expectSoon, noteTools, press, until }),
    copying({ answers, check, click, dialog, expectSoon, menuItem, noteTools, press, shot, sleep, typingTools, until })],
  view: [view, changingView({ answers, check, expectSoon, kept, menuItem, noteTools, until }), pictureInPanes({ answers, check, expectSoon, noteTools, until })],
  daily: [...windowChecks({ check, click, dialog, expectSoon, kept, menuItem, press, settingsWritten, shot, sleep, until, windowGone }), daily({ answers, check, click, expectSoon, language: { edit: '編集', find: '検索' }, menuItem, noteTools, press, shot, sleep, typingTools, until })],
  draw: [
    draw({ check, dialog, expectSoon, menuItem, until, windowGone }),
    drawInNote({ answers, check, click, expectSoon, menuItem, noteTools, pictures, press, shot, sleep, typingTools, until, windowGone }),
    drawWithout({ check, click, expectSoon, noteTools, sleep, until }),
    cardsShown({ answers, check, click, dialog, expectSoon, menuItem, noteTools, pictures, press, shot, sleep, until, windows: BrowserWindow.getAllWindows }),
    cardsFollow({ answers, check, click, expectSoon, noteTools, pictures, press, shot, sleep, until }),
  ],
  settings: [settingsChanged, settingsStay, settingsBroken, settingsLastFolder, settingsLastFolderGone, writing],
};

// The checks go on when the app would end. It has heard of it before, and may have put it off for a moment.
let quits = 0;
app.on('will-quit', (e) => {
  if (e.defaultPrevented) return;
  quits++;
  e.preventDefault();
});

app.whenReady().then(async () => {
  const run = steps[step]?.[Number(process.env.KONAI_NOTE_RUN)];
  if (!run) throw new Error(`no step ${step}`);
  const wc = (await appWindow).webContents;
  const problems = [];
  // Chromium says this now and then when a note is opened: Crepe's handle beside a block (floating-ui) moves while the
  // text gets its size, and is told of that one frame later. Nothing is lost by it.
  const LATE = 'ResizeObserver loop completed with undelivered notifications.';
  /** For each LOOP, the check before it. */
  const loops = [];
  wc.on('console-message', (e) => {
    if (e.message === LOOP) loops.push(checked);
    else if (e.message !== LATE && (e.level === 'error' || e.level === 'warning')) problems.push(`${e.level}: ${e.message}`);
  });
  const js = (code) => wc.executeJavaScript(code);
  /** Checks that the page logged this, and takes it from the problems. */
  const logged = async (name, pattern) => {
    const there = await until(() => problems.some((p) => pattern.test(p)), Boolean);
    check(name, there, `not in the console: ${pattern}`);
    for (let i = problems.length - 1; i >= 0; i--) if (pattern.test(problems[i])) problems.splice(i, 1);
  };
  // Nearer to the size a person has; the headless window is small, but for the step daily, which says how large the screens are.
  if (process.env.KONAI_NOTE_SHOTS && step !== 'daily') BrowserWindow.fromWebContents(wc).setContentSize(1100, 700);
  // The page puts it there when it has shown what it was started with.
  const up = await until(() => js('!!window.__konaiNoteDebug').catch(() => false), Boolean, 300);
  check('the page starts', up, problems.join(' | '));
  if (up) await js(WATCH_LOOPS);
  if (up) await run((name, ...args) => js(`window.__konaiNoteDebug.${name}(...${JSON.stringify(args)})`), js, wc, logged);
  if (loops.length > 0) {
    const ends = await until(() => js('window.__loops'), (all) => all.length >= loops.length && !all.includes('waiting'), 60).catch((err) => [String(err)]);
    const counts = (all) => [...new Set(all)].map((one) => `${one} (${all.filter((other) => other === one).length})`).join(', ');
    const said = `${LOOP}: ${loops.length} times, after ${counts(loops)}; then ${counts(ends)}`;
    if (ends.length >= loops.length && ends.every((end) => end === 'at rest' || end === 'gone')) console.log(`ok let go: ${said}`);
    else problems.push(`warning: ${said}`);
  }
  // The next start of the step reads them, and app.exit waits for nothing.
  await settingsWritten();
  check('the page has no errors or warnings', problems.length === 0, problems.join(' | '));
  // The runner fails a run without this line: it ended before all was checked.
  console.log(`done ${step} ${process.env.KONAI_NOTE_RUN}`);
  app.exit(failures ? 1 : 0);
}).catch((err) => {
  // A check that throws must fail the run, not leave it to time out.
  console.log(`FAIL smoke script crashed — ${String(err?.stack ?? err).split('\n').slice(0, 4).map((l) => l.trim()).join(' | ')}`);
  app.exit(1);
});
