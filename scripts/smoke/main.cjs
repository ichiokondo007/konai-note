// Smoke test: starts the real app with a throwaway profile, drives its page and checks the result. `npm run smoke` runs it.
//   KONAI_NOTE_STEP=roundtrip  the Markdown of tests/fixtures/roundtrip/, opened and written back
//   KONAI_NOTE_STEP=open       the window: the file list, and what is shown for each kind of file
// KONAI_NOTE_RUN is which start of the step this is (from 0); scripts/run-smoke.mjs has the files and arguments of each.
const { app, BrowserWindow, dialog, Menu, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const step = process.env.KONAI_NOTE_STEP;
const profile = process.env.KONAI_NOTE_PROFILE;
if (!profile) throw new Error('KONAI_NOTE_PROFILE is required');
app.setPath('userData', profile);
// The texts checked are the Japanese ones, whatever this computer's language is.
app.commandLine.appendSwitch('lang', 'ja');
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

/** Waits until what `get` gives passes `test` (30 s at most), and gives the last one. */
async function until(get, test) {
  let value = await get();
  for (let i = 0; i < 300 && !test(value); i++) {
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

const TOP = ['asset', 'docs', 'node_modules', 'src', 'big.md', 'bin.dat', 'plan.konai', 'sjis.md'];
/** What the right side says (a message), or null. */
const NOTICE = `document.querySelector('.content .notice p')?.textContent ?? null`;

async function openFolder(debug, js, wc) {
  const tree = async () => (await debug('state')).tree;
  const shown = async () => { const { file, kind, dirty, view, text } = await debug('state'); return { file, kind, dirty, view, text }; };
  const nothing = { dirty: false, view: 'preview', text: null };
  await expectSoon('open:list', async () => (await tree()).slice().sort(), TOP.slice().sort());
  check('open:list:folders-first', (await tree()).slice(0, 4).sort().join() === TOP.slice(0, 4).join(), String(await tree()));
  await expectSoon('open:project-name', () => js(`document.querySelector('.project').textContent`), 'open');
  await expectSoon('open:faint', () => js(`[...document.querySelectorAll('.tree .faint')].map((row) => row.dataset.path)`), ['node_modules']);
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

  const buttons = () => js(`document.querySelectorAll('.content .notice button').length`);
  for (const [file, kind, message, count] of [
    ['bin.dat', 'binary', '表示できません', 1],
    ['sjis.md', 'notUtf8', 'UTF-8 ではないので開けません', 1],
    ['big.md', 'tooLarge', '大きすぎるので開けません（5.0 MB）', 1],
    ['gone.md', 'missing', 'ファイルが見つかりません', 0],
    ['plan.konai', 'konai', 'konai-draw の図です（フェーズ 2 で開けるようになります）', 0],
    ['docs', 'failed', '開けませんでした', 0],
  ]) {
    await debug('open', file);
    await expectSoon(`open:${kind}`, async () => [await js(NOTICE), await buttons()], [message, count]);
    await expectSoon(`open:${kind}:state`, shown, { file, kind, ...nothing });
  }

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
  press(wc, 'B', ['control']);
  await expectSoon('open:ctrl-b:closes', width, 0);
  press(wc, 'B', ['control']);
  await expectSoon('open:ctrl-b:opens', width, 250);
  await js(`document.querySelector('.toggle-side').click()`);
  await expectSoon('open:button:closes', width, 0);
  const view = Menu.getApplicationMenu().items.find((item) => item.label === '表示');
  view.submenu.items[0].click();
  await expectSoon('open:menu:opens', width, 250);
  await expectSoon('open:unchanged', async () => (await shown()).dirty, false);
}

async function openFile(debug) {
  await expectSoon('open:file-argument', async () => { const { file, text } = await debug('state'); return { file, text }; }, { file: 'docs/api.md', text: '# API\n' });
  await expectSoon('open:file-argument:list', async () => (await debug('state')).tree.filter((p) => p.startsWith('docs')), ['docs', 'docs/api.md']);
}

async function openNothing(debug, js) {
  await expectSoon('open:no-folder', () => js(`document.querySelector('.notice button')?.textContent`), 'フォルダを開く');
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'open');
  // No one can answer a real dialog here.
  let answer = { canceled: true, filePaths: [] };
  dialog.showOpenDialog = async () => answer;
  await js(`document.querySelector('.notice button').click()`);
  await sleep(300);
  await expectSoon('open:pick:cancelled', async () => [(await debug('state')).tree, await js(`!!document.querySelector('.notice button')`)], [[], true]);
  answer = { canceled: false, filePaths: [dir] };
  await js(`document.querySelector('.notice button').click()`);
  await expectSoon('open:pick', async () => (await debug('state')).tree.slice().sort(), TOP.slice().sort());

  await debug('open', 'docs/api.md');
  answer = { canceled: false, filePaths: [path.join(dir, 'docs')] };
  await js(`document.querySelector('.project').click()`);
  await js(`document.querySelector('.menu button').click()`);
  await expectSoon('open:pick:another', async () => { const { tree, file } = await debug('state'); return { tree, file }; }, { tree: ['api.md'], file: null });
}

/** What each start of a step checks. */
const steps = { roundtrip: [roundtrip], open: [openFolder, openFile, openNothing] };

app.whenReady().then(async () => {
  const run = steps[step]?.[Number(process.env.KONAI_NOTE_RUN)];
  if (!run) throw new Error(`no step ${step}`);
  const wc = BrowserWindow.getAllWindows()[0].webContents;
  const problems = [];
  wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(`${e.level}: ${e.message}`); });
  const js = (code) => wc.executeJavaScript(code);
  // The page puts it there when it has shown what it was started with.
  const up = await until(() => js('!!window.__konaiNoteDebug').catch(() => false), Boolean);
  check('the page starts', up, problems.join(' | '));
  if (up) await run((name, ...args) => js(`window.__konaiNoteDebug.${name}(...${JSON.stringify(args)})`), js, wc);
  check('the page has no errors or warnings', problems.length === 0, problems.join(' | '));
  app.exit(failures ? 1 : 0);
}).catch((err) => {
  // A check that throws must fail the run, not leave it to time out.
  console.log(`FAIL smoke script crashed — ${String(err?.stack ?? err).split('\n').slice(0, 4).map((l) => l.trim()).join(' | ')}`);
  app.exit(1);
});
