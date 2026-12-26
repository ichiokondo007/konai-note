// Smoke test: starts the real app with a throwaway profile, drives its page and checks the result. `npm run smoke` runs it.
//   KONAI_NOTE_STEP=roundtrip  the Markdown of tests/fixtures/roundtrip/, opened and written back
//   KONAI_NOTE_STEP=open       the window: the file list, and what is shown for each kind of file
//   KONAI_NOTE_STEP=files      new note, new folder, rename and delete in the file list
// KONAI_NOTE_SHOTS=<folder> also saves pictures of the window there, to look at.
// KONAI_NOTE_TRASH=<folder> takes the place of the OS's trash.
// KONAI_NOTE_RUN is which start of the step this is (from 0); scripts/run-smoke.mjs has the files and arguments of each.
const { app, BrowserWindow, dialog, ipcMain, Menu, net, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const step = process.env.KONAI_NOTE_STEP;
const profile = process.env.KONAI_NOTE_PROFILE;
if (!profile) throw new Error('KONAI_NOTE_PROFILE is required');
app.setPath('userData', profile);
// The texts checked are the Japanese ones, whatever this computer's language is.
app.commandLine.appendSwitch('lang', 'ja');
// What the main process answers the page with, by name: a check may put its own answer in for a while.
const answers = {};
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (name, answer) => {
  answers[name] = answer;
  handle(name, (...args) => answers[name](...args));
};
if (process.env.KONAI_NOTE_TRASH) {
  shell.trashItem = async (file) => {
    fs.mkdirSync(process.env.KONAI_NOTE_TRASH, { recursive: true });
    fs.renameSync(file, path.join(fs.mkdtempSync(path.join(process.env.KONAI_NOTE_TRASH, 'item-')), path.basename(file)));
  };
}
require('../../out/main.cjs');

const root = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, reason) => {
  console.log(ok ? `ok ${name}` : `FAIL ${name} — ${reason}`);
  if (!ok) failures++;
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
}

/** Waits until what `get` gives passes `test` (5 s at most, by default), and gives the last one. */
async function until(get, test, tries = 50) {
  let value = await get();
  for (let i = 0; i < tries && !test(value); i++) {
    await sleep(100);
    value = await get();
  }
  return value;
}

/** `expected` against what `get` gives, once it is so or the time is up. */
async function expectSoon(name, get, expected) {
  const want = JSON.stringify(expected);
  const got = await until(async () => JSON.stringify(await get()), (v) => v === want);
  check(name, got === want, `expected ${want}, got ${got}`);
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

/** Presses an item of the menu bar. */
function menuItem(wc, menu, label) {
  const { submenu } = Menu.getApplicationMenu().items.find((item) => item.label === menu);
  submenu.items.find((item) => item.label === label).click(undefined, BrowserWindow.fromWebContents(wc), wc);
}

const TOP = ['asset', 'docs', 'node_modules', 'src', '.env', 'big.md', 'bin.dat', 'mixed.md', 'plan.konai', 'sjis.md'];
/** What the right side says (a message), or null. */
const NOTICE = `document.querySelector('.content .notice p')?.textContent ?? null`;

async function openFolder(debug, js, wc, logged) {
  const tree = async () => (await debug('state')).tree;
  const shown = async () => { const { file, kind, dirty, view, text } = await debug('state'); return { file, kind, dirty, view, text }; };
  const nothing = { dirty: false, view: 'preview', text: null };
  await expectSoon('open:list', async () => (await tree()).slice().sort(), TOP.slice().sort());
  check('open:list:folders-first', (await tree()).slice(0, 4).sort().join() === TOP.slice(0, 4).join(), String(await tree()));
  await expectSoon('open:project-name', () => js(`document.querySelector('.project').textContent`), 'open');
  await expectSoon('open:faint', () => js(`[...document.querySelectorAll('.tree .faint')].map((row) => row.dataset.path).sort()`), ['.env', 'node_modules']);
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

  const buttons = () => js(`document.querySelectorAll('.content .notice button').length`);
  for (const [file, kind, message, count] of [
    ['bin.dat', 'binary', '表示できません', 1],
    ['sjis.md', 'notUtf8', 'UTF-8 ではないので開けません', 1],
    ['big.md', 'tooLarge', '大きすぎるので開けません（5.0 MB）', 1],
    ['gone.md', 'missing', 'ファイルが見つかりません', 0],
    ['asset/gone.png', 'missing', 'ファイルが見つかりません', 0],
    ['asset/broken.png', 'binary', '表示できません', 1],
    ['plan.konai', 'konai', 'konai-draw の図です（フェーズ 2 で開けるようになります）', 0],
    ['docs', 'failed', '開けませんでした', 0],
  ]) {
    await debug('open', file);
    await expectSoon(`open:${file}`, async () => [await js(NOTICE), await buttons()], [message, count]);
    await expectSoon(`open:${file}:state`, shown, { file, kind, ...nothing });
  }
  // The list never opens a folder this way: it is a failure no one expects, and only those are logged.
  await logged('open:docs:logged', /not a file/);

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

async function openFile(debug) {
  await expectSoon('open:file-argument', async () => { const { file, text } = await debug('state'); return { file, text }; }, { file: 'docs/api.md', text: '# API\n' });
  await expectSoon('open:file-argument:list', async () => (await debug('state')).tree.filter((p) => p.startsWith('docs')), ['docs', 'docs/api.md']);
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
  const message = () => js(`document.querySelector('.status')?.textContent`);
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
  await js(`document.querySelector('.menu button').click()`);
  await expectSoon('open:pick:another', async () => { const { tree, file } = await debug('state'); return { tree, file }; }, { tree: ['api.md'], file: null });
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
  const confirm = answers.confirm;
  const asked = [];
  answers.confirm = async (_e, ...question) => { asked.push(question); return false; };
  await act('delete', 'docs/memo.md');
  await expectSoon('files:delete:cancelled', async () => [disk('docs').includes('memo.md'), await file(), asked], [true, 'docs/memo.md', [['memo.mdをごみ箱に移しますか？', 'ごみ箱に移す']]]);
  answers.confirm = confirm;
  await act('delete', 'docs/memo.md');
  await expectSoon('files:delete', async () => [disk('docs'), await file(), await js(`document.querySelector('.content').children.length`), (await tree()).includes('docs/memo.md')], [['api.md'], null, 0, false]);
  if (process.platform === 'linux') {
    const trashed = path.join(process.env.XDG_DATA_HOME, 'Trash', 'files');
    await expectSoon('files:delete:in-the-trash', () => (fs.existsSync(trashed) ? fs.readdirSync(trashed) : null), ['memo.md']);
  }
  await expectSoon('files:delete:not-failed', () => js(`document.querySelector('.message').textContent`), '');

  // --- The list shows what was made, in folders it has not read yet ---
  await act('newNote', 'deep/inner', 'v1.2');
  await expectSoon('files:never-opened-folder', async () => [disk('deep/inner'), (await tree()).filter((p) => p.startsWith('deep'))], [['old.md', 'v1.2.md'], ['deep', 'deep/inner', 'deep/inner/old.md', 'deep/inner/v1.2.md']]);
  await act('newFolder', 'notes', 'box');
  await act('newNote', 'notes/box', 'in.txt');
  await expectSoon('files:folder-then-note', async () => [disk('notes/box'), await file(), (await tree()).filter((p) => p.startsWith('notes'))], [['in.txt'], 'notes/box/in.txt', ['notes', 'notes/box', 'notes/box/in.txt']]);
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

  const ROW_MENU = ['新規ノート', '新規フォルダ', '名前の変更', '削除', '既定のアプリで開く'];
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
  await expectSoon('files:menu:arrows', () => js(`document.activeElement.querySelector('.label')?.textContent`), '既定のアプリで開く');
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
  await expectSoon('files:keys:delete-in-note', async () => [(await debug('state')).text.trim(), disk('docs')], ['b', ['api.md', 'by-hand.md']]);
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
}

/** What each start of a step checks. */
const steps = { roundtrip: [roundtrip], open: [openFolder, openFile, openNothing], files: [files] };

app.whenReady().then(async () => {
  const run = steps[step]?.[Number(process.env.KONAI_NOTE_RUN)];
  if (!run) throw new Error(`no step ${step}`);
  const wc = BrowserWindow.getAllWindows()[0].webContents;
  const problems = [];
  wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(`${e.level}: ${e.message}`); });
  const js = (code) => wc.executeJavaScript(code);
  /** Checks that the page logged this, and takes it from the problems. */
  const logged = async (name, pattern) => {
    const there = await until(() => problems.some((p) => pattern.test(p)), Boolean);
    check(name, there, `not in the console: ${pattern}`);
    for (let i = problems.length - 1; i >= 0; i--) if (pattern.test(problems[i])) problems.splice(i, 1);
  };
  // Nearer to the size a person has; the headless window is small.
  if (process.env.KONAI_NOTE_SHOTS) BrowserWindow.fromWebContents(wc).setContentSize(1100, 700);
  // The page puts it there when it has shown what it was started with.
  const up = await until(() => js('!!window.__konaiNoteDebug').catch(() => false), Boolean, 300);
  check('the page starts', up, problems.join(' | '));
  if (up) await run((name, ...args) => js(`window.__konaiNoteDebug.${name}(...${JSON.stringify(args)})`), js, wc, logged);
  check('the page has no errors or warnings', problems.length === 0, problems.join(' | '));
  // The runner fails a run without this line: it ended before all was checked.
  console.log(`done ${step} ${process.env.KONAI_NOTE_RUN}`);
  app.exit(failures ? 1 : 0);
}).catch((err) => {
  // A check that throws must fail the run, not leave it to time out.
  console.log(`FAIL smoke script crashed — ${String(err?.stack ?? err).split('\n').slice(0, 4).map((l) => l.trim()).join(' | ')}`);
  app.exit(1);
});
