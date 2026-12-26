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

// Where to type in each file: in an ordinary paragraph, and in what the file is about (twice for the lists: one
// written the way the serializer writes, one not).
const ANCHORS = {
  'ai-doc': ['JSON Schema で検査し', '送信元ごとに数える'],
  'table-aligned': ['そろえた表の前', '日本語の名前'],
  'nested-list': ['段落をはさみ', '準備をする', '4 つ空白の項目'],
  'task-list': ['来週の分', 'テストを書く'],
  code: ['言語なしの囲み', 'let inner'],
  'links-images': ['参照のリンク', '脚注のある文'],
  html: ['コメントの後ろの段落', '折りたたみの中の段落'],
  japanese: ['絵文字は', '全角のコロン'],
  escapes: ['最後の段落', '番号ではない'],
  'quote-rule': ['星の線の前', '引用の中のリスト'],
  spacing: ['空行が 3 行あと', '空行なしの段落'],
  'no-trailing-newline': ['途中の段落', '改行がありません'],
};

/** body cut round the run of non-blank lines that has anchor. */
function cut(body, anchor) {
  const at = body.indexOf(anchor);
  if (at < 0 || body.indexOf(anchor, at + 1) >= 0) throw new Error(`the anchor ${anchor} must be in the file exactly once`);
  for (const run of body.matchAll(/[^\n]*\S[^\n]*(?:\n[^\n]*\S[^\n]*)*/g)) {
    const end = run.index + run[0].length;
    if (at < end) return { before: body.slice(0, run.index), block: run[0], after: body.slice(end) };
  }
  throw new Error('unreachable');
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
    for (const anchor of anchors) {
      const { before, block, after } = cut(body, anchor);
      const r = await debug('typeAfter', body, anchor, 'X');
      if (r.startsWith(before) && r.endsWith(after) && r !== body) continue;
      reasons.push(`after ${anchor}: ${r === body ? 'nothing changed' : difference(before + block.replace(anchor, `${anchor}X`) + after, r)}`);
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
