// The step draw: a drawing is written from outside, and konai-draw (fakeDraw.cjs) makes its picture; then what an open note
// shows of that, and what it does where there is no konai-draw. The runner uses leftOfDraw, too. See main.cjs.
const { app, Menu, nativeImage, nativeTheme } = require('electron');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** The starts of the fake that are in its log. */
const startsOf = (log) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []);
exports.startsOf = startsOf;

function runs(pid) {
  try {
    process.kill(pid, 0);
    // One that has ended, and that no one has asked how.
    return process.platform !== 'linux' || !/^State:\tZ/m.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * The programs that still run, and the temporary folders that are still there, of all starts of the fake in log. One that is
 * to open a drawing has the temporary folder of the computer.
 */
const leftOfDraw = (log) => startsOf(log).flatMap(({ what, pid, child, env }) => [
  ...[pid, child].filter((one) => one !== undefined && runs(one)).map((one) => `process ${one}`),
  ...(what !== 'open' && fs.existsSync(env.TMPDIR) ? [env.TMPDIR] : []),
]);
exports.leftOfDraw = leftOfDraw;

/** A drawing of this many elements, written as its hash is taken: the hash is that of the text. */
const drawing = (elements) => JSON.stringify({ type: 'konai-draw', version: 2, elements: Array.from({ length: elements }, (_, id) => ({ id })), files: {} });
exports.drawing = drawing;

/** The fake is started twice for the first picture, and Windows takes its time. */
const TRIES = 300;
exports.TRIES = TRIES;

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.draw = ({ check, dialog, expectSoon, menuItem, until, windowGone }) => async (_debug, js, wc) => {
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
  // What was said of the pictures of the old one is over.
  await expectSoon('draw:other-folder:failure-over', () => js('window.__failed'), ['failed', null]);
  await until(() => drawn('draw-other').length, Boolean, TRIES);
  await expectSoon('draw:other-folder:pictures', () => ['b.png', 'c.png'].filter((name) => fs.existsSync(path.join(dir, 'asset', name))), []);

  // --- Quit while it is drawn: the app ends when nothing of konai-draw is left, and has no window until then ---
  check('draw:quit:runs', leftOfDraw(log).length > 0, 'nothing was being drawn');
  app.quit();
  await windowGone('draw:quit', TRIES);
  await expectSoon('draw:quit:nothing-left', () => leftOfDraw(log), []);
};

/** A picture that konai-draw has not made. */
const png = (width, height) => nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 0x99), { width, height }).toPNG();
exports.png = png;

/** What both starts with a note use. tools is what is used of main.cjs. */
function pictureTools({ click, expectSoon, sleep }, js, wc) {
  const IMG = '.content .ProseMirror img:not(.ProseMirror-separator)';
  /** Of each picture in the note: its width; or what stands there instead, and the name it has. */
  const shown = () => js(`[...document.querySelectorAll('${IMG}')].map((img) => (img.getAttribute('src').startsWith('data:')
    ? [[...new DOMParser().parseFromString(decodeURIComponent(img.src.replace(/^[^,]*,|#.*$/g, '')), 'image/svg+xml').querySelectorAll('text')].map((e) => e.textContent).join(''), img.getAttribute('aria-label')]
    : img.complete && img.naturalWidth))`);
  const instead = (alt, said) => [said, `${alt} — ${said}`];
  const srcs = () => js(`[...document.querySelectorAll('${IMG}')].map((img) => img.getAttribute('src'))`);
  /** Presses the right button on a picture. */
  const menuOn = async (i) => {
    await js(`(() => { document.querySelector('#pressed')?.removeAttribute('id'); const img = document.querySelectorAll('${IMG}')[${i}]; img.id = 'pressed'; img.scrollIntoView({ block: 'center' }); })()`);
    await sleep(100);
    await click(wc, '#pressed', 'right');
  };
  const menu = () => js(`[...document.querySelectorAll('.context-menu .label')].map((e) => e.textContent)`);
  const redraw = async (name, i) => {
    await menuOn(i);
    await expectSoon(`${name}:menu`, menu, ['絵を作り直す']);
    await click(wc, '.context-menu button');
  };
  return { IMG, shown, instead, srcs, menuOn, menu, redraw };
}

/** What an open note shows of all that. tools: as for draw. */
exports.drawInNote = (tools) => async (debug, js, wc, logged) => {
  const { answers, check, expectSoon, menuItem, noteTools, pictures, press, shot, sleep, typingTools, until, windowGone } = tools;
  const { dir, disk, put, stamp, text, dirty, status, message } = noteTools('draw-note', debug, js);
  const { IMG, shown, instead, srcs, menuOn, menu, redraw } = pictureTools(tools, js, wc);
  const { select } = typingTools(js, wc);
  const log = process.env.FAKE_DRAW_LOG;
  /** Until no picture on the page is changed any more: one change may be told in several notices. */
  const quiet = async () => {
    for (let [before, now] = [null, String(await srcs())]; before !== now;) {
      await sleep(1000);
      [before, now] = [now, String(await srcs())];
    }
  };
  /** Notes each frame in which a picture is not there. */
  const watchGaps = () => js(`(() => {
    const mine = window.__gaps = [];
    const look = () => {
      if (window.__gaps !== mine) return;
      for (const img of document.querySelectorAll('${IMG}')) if (!img.complete || img.naturalWidth === 0 || img.getBoundingClientRect().height === 0) mine.push(img.alt);
      requestAnimationFrame(look);
    };
    look();
  })()`);
  const gaps = () => js('(() => { const all = window.__gaps; window.__gaps = null; return all; })()');
  const caret = () => js(`(() => { const { anchorNode, anchorOffset, isCollapsed } = getSelection(); return [anchorNode?.data ?? null, anchorOffset, isCollapsed, !!document.activeElement.closest('.content .ProseMirror')]; })()`);

  // --- A new picture, wherever it is in the note and however it is linked ---
  await debug('open', 'docs/plan.md');
  await expectSoon('draw:note:first', shown, [10, 10, 10, 1], TRIES);
  await select('p', 4);
  await quiet();
  const [file, content, photo] = [stamp('docs/plan.md'), disk('docs/plan.md'), (await srcs())[3]];
  const untouched = async (name) => expectSoon(`${name}:note`, async () => [await caret(), await status(), await dirty(), await text() === content, disk('docs/plan.md') === content, stamp('docs/plan.md') === file],
    [['one two three', 4, true, true], '保存済み', false, true, true, true]);
  await watchGaps();
  put('asset/konai/図 1.konai', drawing(3));
  await expectSoon('draw:note:again', shown, [30, 30, 30, 1], TRIES);
  await quiet();
  check('draw:note:again:others', (await srcs())[3] === photo, 'another picture was loaded again');
  await untouched('draw:note:again');

  // --- An ordinary one ---
  const drawn = (await srcs()).slice(0, 3).join();
  put('pics/photo.png', png(40, 20));
  await expectSoon('draw:note:ordinary', shown, [30, 30, 30, 40]);
  await quiet();
  check('draw:note:ordinary:others', (await srcs()).slice(0, 3).join() === drawn, 'another picture was loaded again');
  put('pics/photo.png', png(50, 20));
  await sleep(160);
  put('pics/photo.png', png(60, 20));
  await expectSoon('draw:note:ordinary:twice', shown, [30, 30, 30, 60]);
  await quiet();
  await expectSoon('draw:note:ordinary:last-wins', shown, [30, 30, 30, 60]);
  // The first of two takes longer: it is not shown any more when it comes.
  const real = pictures.answer;
  const held = [];
  pictures.answer = async (request, give) => {
    const response = await give(request);
    const body = Buffer.from(await response.arrayBuffer());
    if (request.url.includes('photo.png') && body.length > 24 && body.readUInt32BE(16) === 80) await new Promise((resolve) => { held.push(resolve); });
    return new Response(body, { status: response.status, headers: response.headers });
  };
  put('pics/photo.png', png(80, 20));
  await until(() => held.length, Boolean);
  put('pics/photo.png', png(60, 21));
  const height = () => js(`document.querySelectorAll('${IMG}')[3].naturalHeight`);
  await expectSoon('draw:note:late-load:second', height, 21);
  for (const go of held) go();
  await sleep(500);
  check('draw:note:late-load:first', held.length > 0 && await height() === 21, `${held.length} held, ${await height()} high`);
  pictures.answer = real;
  // Windows may tell only the folder; and a notice may not say what it is about.
  for (const paths of [['pics'], [''], []]) {
    const before = await srcs();
    wc.send('changed', paths);
    await expectSoon(`draw:note:notice:${JSON.stringify(paths)}`, async () => (await srcs()).map((src, i) => src !== before[i]), before.map((_, i) => i === 3 || paths[0] !== 'pics'));
  }
  const without = await gaps();
  check('draw:note:no-gap', without.length === 0, `not there for a moment: ${without}`);
  await untouched('draw:note:ordinary');

  // --- The menu of a drawing ---
  const popups = [];
  const { popup } = Menu.prototype;
  Menu.prototype.popup = function () { popups.push(this.items.length); };
  // A person's own in the place of the drawn one.
  put('asset/図 1.png', png(33, 10));
  await expectSoon('draw:note:own-picture', shown, [33, 33, 33, 60]);
  for (const i of [0, 1]) {
    await menuOn(i);
    await expectSoon(`draw:note:menu:${i}`, menu, ['絵を作り直す']);
    if (i === 0) await shot(wc, 'draw-menu');
    press(wc, 'Escape');
    await expectSoon(`draw:note:menu:${i}:closed`, async () => [await menu(), await js(`!!document.activeElement.closest('.content .ProseMirror')`)], [[], true]);
  }
  check('draw:note:menu:only-one', popups.length === 0, 'the menu of the text opened as well');
  await redraw('draw:note:redraw', 0);
  await expectSoon('draw:note:redraw', shown, [30, 30, 30, 60], TRIES);
  await expectSoon('draw:note:redraw:said', message, '');
  // Where the text is selected as well, a picture has the menu of the text; not so a drawing.
  const selectAll = async () => {
    await js(`(() => { document.querySelector('.content .ProseMirror').focus(); getSelection().selectAllChildren(document.querySelector('.content .ProseMirror')); })()`);
    await sleep(200);
  };
  await selectAll();
  await menuOn(3);
  await expectSoon('draw:note:menu:ordinary', async () => [popups.length, await menu()], [1, []]);
  await selectAll();
  await menuOn(1);
  await expectSoon('draw:note:menu:in-selection', async () => [popups.length, await menu()], [1, ['絵を作り直す']]);
  press(wc, 'Escape');
  Menu.prototype.popup = popup;
  // With the keys, on the one that is selected.
  await js(`document.querySelectorAll('${IMG}')[0].scrollIntoView({ block: 'center' })`);
  await select('p', 0);
  press(wc, 'Left');
  await expectSoon('draw:note:selected', () => js(`document.querySelectorAll('.content .milkdown-image-block.selected').length`), 1);
  press(wc, 'F10', ['shift']);
  await expectSoon('draw:note:menu:keys', menu, ['絵を作り直す']);
  press(wc, 'Escape');
  await expectSoon('draw:note:menu:keys:closed', async () => [await menu(), await js(`!!document.querySelector('.content .milkdown-image-block.selected') && !!document.activeElement.closest('.content .ProseMirror')`)], [[], true]);

  // --- How it went, when it did not ---
  const { redraw: realRedraw } = answers;
  const NONE = 'konai-draw が見つからないので、図の絵を作れません';
  const FAILED = '図の絵を作れませんでした';
  for (const [how, said] of [['none', NONE], ['failed', FAILED], ['same', '']]) {
    answers.redraw = async () => how;
    await redraw(`draw:note:redraw:${how}`, 0);
    await expectSoon(`draw:note:redraw:${how}`, message, said);
  }
  answers.redraw = async () => { throw new Error('redraw on purpose'); };
  await redraw('draw:note:redraw:rejects', 0);
  await expectSoon('draw:note:redraw:rejects', message, FAILED);
  await logged('draw:note:redraw:rejects:logged', /redraw on purpose/);
  // Late, when the person is at another note.
  let answer = null;
  answers.redraw = () => new Promise((resolve) => { answer = resolve; });
  await redraw('draw:note:redraw:late', 0);
  await until(() => answer, Boolean);
  await debug('open', 'long.md');
  answer('failed');
  await sleep(500);
  check('draw:note:redraw:late', await message() === '', await message());
  answers.redraw = realRedraw;

  // --- One above what is seen gets higher ---
  await until(shown, ([width]) => width === 60);
  await js(`document.querySelectorAll('.content .ProseMirror > p')[40].scrollIntoView({ block: 'center' })`);
  await sleep(300);
  const place = () => js(`Math.round(document.querySelectorAll('.content .ProseMirror > p')[40].getBoundingClientRect().top)`);
  const before = await place();
  put('pics/photo.png', png(70, 400));
  await expectSoon('draw:note:higher', () => js(`(() => { const img = document.querySelector('${IMG}'); return [img.naturalWidth, Math.round(img.getBoundingClientRect().height)]; })()`), [70, 400]);
  await sleep(300);
  check('draw:note:does-not-jump', Math.abs(await place() - before) <= 1, `${before} to ${await place()}`);

  // --- What stands where there is no picture ---
  const NOT_DRAWN = instead('空', 'まだ描かれていません');
  const NOT_DRAWING = instead('壊', '図を読めません');
  const LOST = instead('無', '画像が見つかりません');
  await debug('open', 'states.md');
  await expectSoon('draw:note:instead', shown, [NOT_DRAWN, NOT_DRAWING, LOST, instead('新', '画像が見つかりません')], TRIES);
  process.env.FAKE_DRAW = 'renderFails';
  put('asset/konai/late.konai', drawing(4));
  const NOT_YET = instead('新', '絵がまだありません');
  await expectSoon('draw:note:not-yet', async () => [await shown(), await message()], [[NOT_DRAWN, NOT_DRAWING, LOST, NOT_YET], FAILED], TRIES);
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme;
    await shot(wc, `draw-instead-${theme}`);
  }
  nativeTheme.themeSource = 'system';
  process.env.FAKE_DRAW = 'new';
  await redraw('draw:note:not-yet:redraw', 3);
  await expectSoon('draw:note:not-yet:redraw', async () => [await shown(), await message()], [[NOT_DRAWN, NOT_DRAWING, LOST, 40], ''], TRIES);
  // It fails again, and is saved again: what is said of it is over by itself.
  process.env.FAKE_DRAW = 'renderFails';
  put('asset/konai/late.konai', drawing(5));
  await expectSoon('draw:note:fails', message, FAILED, TRIES);
  process.env.FAKE_DRAW = 'new';
  put('asset/konai/late.konai', drawing(6));
  await expectSoon('draw:note:made-after-all', async () => [await shown(), await message()], [[NOT_DRAWN, NOT_DRAWING, LOST, 60], ''], TRIES);
  await redraw('draw:note:not-a-drawing', 1);
  await expectSoon('draw:note:not-a-drawing', message, '図を読めません', TRIES);
  await redraw('draw:note:nothing-drawn', 0);
  await expectSoon('draw:note:nothing-drawn', message, 'まだ描かれていません', TRIES);
  put('asset/konai/empty.konai', drawing(2));
  await expectSoon('draw:note:drawn-now', shown, [20, NOT_DRAWING, LOST, 60], TRIES);
  put('asset/konai/empty.konai', drawing(0));
  await expectSoon('draw:note:empty-again', shown, [NOT_DRAWN, NOT_DRAWING, LOST, 60], TRIES);
  check('draw:note:empty-again:kept', fs.existsSync(path.join(dir, 'asset', 'empty.png')), 'its picture was deleted');
  put('asset/none.png', png(5, 5));
  await expectSoon('draw:note:appears', shown, [NOT_DRAWN, NOT_DRAWING, 5, 60]);
  fs.rmSync(path.join(dir, 'asset', 'none.png'));
  await expectSoon('draw:note:goes', shown, [NOT_DRAWN, NOT_DRAWING, LOST, 60]);
  await expectSoon('draw:note:instead:not-changed', async () => [await dirty(), await text() === disk('states.md'), await status()], [false, true, '保存済み']);

  // --- The same link several times: each place follows, however the note came to be shown ---
  await debug('open', 'same.md');
  const OUT = ['四', '五'].map((alt) => instead(alt, '画像が見つかりません'));
  const SAME = [...['一', '二', '三'].map((alt) => instead(alt, 'まだ描かれていません')), ...OUT];
  const drawnSame = (width) => [width, width, width, ...OUT];
  const sameText = disk('same.md');
  let elements = 1;
  /** All places have the text, and each has the menu; it is drawn, and drawn again; and is empty for the next one. */
  const follows = async (name) => {
    await expectSoon(`draw:note:same:${name}`, shown, SAME, TRIES);
    for (const i of [0, 1, 2]) {
      await menuOn(i);
      await expectSoon(`draw:note:same:${name}:menu:${i}`, menu, ['絵を作り直す']);
      press(wc, 'Escape');
      await expectSoon(`draw:note:same:${name}:menu:${i}:closed`, menu, []);
    }
    for (const again of ['drawn', 'again']) {
      put('asset/konai/same.konai', drawing(++elements));
      await expectSoon(`draw:note:same:${name}:${again}`, shown, drawnSame(10 * elements), TRIES);
    }
    put('asset/konai/same.konai', drawing(0));
    await expectSoon(`draw:note:same:${name}:empty`, shown, SAME, TRIES);
  };
  await follows('opened');
  await debug('setView', 'source');
  await debug('setView', 'preview');
  await follows('back');
  await debug('setView', 'split');
  await follows('split');
  await debug('setView', 'preview');
  await select('p', 0);
  press(wc, 'A', ['control']);
  press(wc, 'Delete');
  await expectSoon('draw:note:same:deleted', async () => [await shown(), disk('same.md').includes('same.png')], [[], false]);
  menuItem(wc, '編集', '元に戻す');
  await follows('undone');
  await expectSoon('draw:note:same:not-changed', async () => [disk('same.md') === sameText, await dirty()], [true, false]);

  // --- The other views ---
  await debug('open', 'docs/plan.md');
  await debug('setView', 'split');
  await until(shown, (all) => all.length === 4);
  await js(`document.querySelector('.source .cm-content').focus()`);
  put('asset/konai/図 1.konai', drawing(5));
  await expectSoon('draw:note:split', shown, [50, 50, 50, 70], TRIES);
  await menuOn(0);
  await expectSoon('draw:note:split:menu', menu, ['絵を作り直す']);
  press(wc, 'Escape');
  await expectSoon('draw:note:split:keyboard', () => js(`!!document.activeElement.closest('.source .cm-content')`), true);
  // Changed while no picture is on the page.
  await debug('setView', 'source');
  put('asset/konai/図 1.konai', drawing(6));
  await until(() => fs.readFileSync(path.join(dir, 'asset', '図 1.png')).readUInt32BE(16), (width) => width === 60, TRIES);
  await sleep(500);
  // Nothing is loaded for a view that shows none.
  const asked = [];
  pictures.answer = (request, give) => {
    asked.push(request.url);
    return give(request);
  };
  for (const paths of [['asset'], ['']]) wc.send('changed', paths);
  await sleep(500);
  check('draw:note:source:nothing-loaded', asked.length === 0, asked.join(' '));
  await debug('setView', 'preview');
  await expectSoon('draw:note:back', shown, [60, 60, 60, 70]);
  await expectSoon('draw:note:end:not-changed', async () => [await dirty(), disk('docs/plan.md') === content, stamp('docs/plan.md') === file], [false, true, true]);

  // --- While it is made; then the app is quit ---
  process.env.FAKE_DRAW = 'renderHangs';
  await debug('open', 'slow.md');
  put('asset/konai/slow.konai', drawing(1));
  await expectSoon('draw:note:making', shown, [instead('遅', '絵を作っています…')], TRIES);
  await shot(wc, 'draw-making');
  app.quit();
  await windowGone('draw:note:quit', TRIES);
  await expectSoon('draw:note:quit:nothing-left', () => leftOfDraw(log), []);
};

/** There is no konai-draw from the start on: main.cjs says so to the fake. */
exports.drawWithout = (tools) => async (debug, js, wc) => {
  const { check, expectSoon, noteTools, until } = tools;
  const { disk, put, type, dirty, status, message } = noteTools('draw-without', debug, js);
  const { shown, instead, redraw } = pictureTools(tools, js, wc);
  const NONE = 'konai-draw が見つからないので、図の絵を作れません';
  await debug('open', 'README.md');
  // The start before this one may have left another view, when it was cut off.
  await debug('setView', 'preview');
  await js('window.__told = []; window.konaiNote.onDrawings((all) => window.__told.push(all)); 0');
  put('asset/konai/a.konai', drawing(1));
  await expectSoon('draw:without', async () => [await message(), await shown()], [NONE, [instead('図', '絵がまだありません')]], TRIES);
  // Not again for the next one. What is said goes when something else is done.
  await debug('open', 'other.md');
  await js('window.__told = []; 0');
  put('asset/konai/b.konai', drawing(2));
  await until(() => js('window.__told.at(-1) ?? []'), (all) => all.length === 3 && !all.some(({ making }) => making), TRIES);
  check('draw:without:once', await message() === '', await message());
  await debug('open', 'README.md');
  await type('書ける');
  await expectSoon('draw:without:saved', async () => [disk('README.md').endsWith('\n書ける\n'), await dirty(), await status()], [true, false, '保存済み']);
  // But when it is asked for.
  await redraw('draw:without:redraw', 0);
  await expectSoon('draw:without:redraw', message, NONE, TRIES);
};
