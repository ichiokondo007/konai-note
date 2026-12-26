// Smoke test: starts the real app with a throwaway profile, drives its page and checks the result. `npm run smoke` runs it.
//   KONAI_NOTE_STEP=roundtrip  the Markdown of tests/fixtures/roundtrip/, opened and written back
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const step = process.env.KONAI_NOTE_STEP;
const profile = process.env.KONAI_NOTE_PROFILE;
if (!profile) throw new Error('KONAI_NOTE_PROFILE is required');
app.setPath('userData', profile);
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

const steps = { roundtrip };

app.whenReady().then(async () => {
  if (!steps[step]) throw new Error(`no step ${step}`);
  const wc = BrowserWindow.getAllWindows()[0].webContents;
  const problems = [];
  wc.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') problems.push(`${e.level}: ${e.message}`); });
  const js = (code) => wc.executeJavaScript(code);
  const ready = () => js(`!!window.__konaiNoteDebug && document.querySelector('#app h1')?.textContent === 'konai-note'`).catch(() => false);
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    up = await ready();
    if (!up) await sleep(250);
  }
  check('the page shows the heading in the editor', up, problems.join(' | '));
  if (up) await steps[step]((name, ...args) => js(`window.__konaiNoteDebug.${name}(...${JSON.stringify(args)})`));
  check('the page has no errors or warnings', problems.length === 0, problems.join(' | '));
  app.exit(failures ? 1 : 0);
}).catch((err) => {
  // A check that throws must fail the run, not leave it to time out.
  console.log(`FAIL smoke script crashed — ${String(err?.stack ?? err).split('\n').slice(0, 4).map((l) => l.trim()).join(' | ')}`);
  app.exit(1);
});
