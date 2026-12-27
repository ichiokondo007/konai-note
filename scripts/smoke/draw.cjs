// The step draw: a drawing is written from outside, and konai-draw (fakeDraw.cjs) makes its picture. The runner uses
// leftOfDraw, too. See main.cjs.
const { app } = require('electron');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** The starts of the fake that are in its log. */
const startsOf = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);

function runs(pid) {
  try {
    process.kill(pid, 0);
    // One that has ended, and that no one has asked how.
    return process.platform !== 'linux' || !/^State:\tZ/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
}

/** The programs that still run, and the temporary folders that are still there, of all starts of the fake in log. */
const leftOfDraw = (log) => startsOf(log).flatMap(({ pid, child, env }) => [
  ...[pid, child].filter((one) => one !== undefined && runs(one)).map((one) => `process ${one}`),
  ...(fs.existsSync(env.TMPDIR) ? [env.TMPDIR] : []),
]);
exports.leftOfDraw = leftOfDraw;

/** A drawing of this many elements, written as its hash is taken: the hash is that of the text. */
const drawing = (elements) => JSON.stringify({ type: 'konai-draw', version: 2, elements: Array.from({ length: elements }, (_, id) => ({ id })), files: {} });
exports.drawing = drawing;

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.draw = ({ check, dialog, expectSoon, menuItem, until, windowGone }) => async (_debug, js, wc) => {
  /** The fake is started twice for the first picture, and Windows takes its time. */
  const TRIES = 300;
  const log = process.env.FAKE_DRAW_LOG;
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'draw');
  const put = (rel, text) => fs.writeFileSync(path.join(dir, rel), text);
  /** The width of a picture, and whether its mark is that of a drawing of this many elements. */
  const picture = (rel, elements) => {
    const png = fs.readFileSync(path.join(dir, rel));
    const mark = `konai-note\x001:${createHash('sha256').update(drawing(elements)).digest('hex')}`;
    return [png.readUInt32BE(16), png.includes(Buffer.from(mark, 'latin1'))];
  };
  const drawings = () => js('window.konaiNote.drawings()');
  const about = (name, state = 'drawn', making = false) => ({ drawing: `asset/konai/${name}.konai`, picture: `asset/${name}.png`, state, making });
  await js(`(() => {
    window.__told = [];
    window.__failed = [];
    window.konaiNote.onDrawings((all) => window.__told.push(all));
    window.konaiNote.onDrawFailed((why) => window.__failed.push(why));
  })()`);

  // What was there at the start.
  await expectSoon('draw:first', drawings, [about('there', 'empty')], TRIES);

  // --- Written from outside ---
  await js('window.__told = []; 0');
  put('asset/konai/a.konai', drawing(1));
  await expectSoon('draw:made', () => picture('asset/a.png', 1), [10, true], TRIES);
  await expectSoon('draw:made:list', drawings, [about('a'), about('there', 'empty')], TRIES);
  await expectSoon('draw:made:told', () => js('window.__told'), [[about('a', 'drawn', true), about('there', 'empty')], [about('a'), about('there', 'empty')]]);
  put('asset/konai/a.konai', drawing(3));
  await expectSoon('draw:again', () => picture('asset/a.png', 3), [30, true], TRIES);
  check('draw:redraw', await js(`window.konaiNote.redraw('asset/konai/a.konai')`) === 'same', 'the same bytes were written again');

  // --- It cannot be drawn ---
  process.env.FAKE_DRAW = 'renderFails';
  put('asset/konai/b.konai', drawing(2));
  await expectSoon('draw:failed', async () => [await js('window.__failed'), await drawings()], [['failed'], [about('a'), about('b'), about('there', 'empty')]], TRIES);

  // --- Another folder while it is drawn: nothing of the old one is made or listed any more ---
  process.env.FAKE_DRAW = 'renderHangs';
  const drawn = (folder) => startsOf(log).filter(({ what, args, child }) => what === 'render' && child !== undefined && args.some((arg) => arg.includes(`${path.sep}${folder}${path.sep}`)));
  put('asset/konai/c.konai', drawing(4));
  await until(() => drawn('draw').length, Boolean, TRIES);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, '..', 'draw-other')] });
  await js('window.__told = []; 0');
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await expectSoon('draw:other-folder', () => js('window.__told'), [[], [about('o', 'drawn', true)]], TRIES);
  await until(() => drawn('draw-other').length, Boolean, TRIES);
  await expectSoon('draw:other-folder:pictures', () => ['b.png', 'c.png'].filter((name) => fs.existsSync(path.join(dir, 'asset', name))), []);

  // --- Quit while it is drawn: the app ends when nothing of konai-draw is left, and has no window until then ---
  check('draw:quit:runs', leftOfDraw(log).length > 0, 'nothing was being drawn');
  app.quit();
  await windowGone('draw:quit', TRIES);
  await expectSoon('draw:quit:nothing-left', () => leftOfDraw(log), []);
};
