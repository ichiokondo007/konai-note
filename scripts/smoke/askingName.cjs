// The step draw, its start `naming`: what may come between while konai-draw is asked, while the box for the name of a drawing
// stands, or while the drawing is made. insertingDraw.cjs has the ordinary ways. See main.cjs.
const fs = require('node:fs');
const path = require('node:path');
const { drawing, png, TRIES } = require('./draw.cjs');
const { insertingTools, OTHER_NAME, USE_IT } = require('./insertingDraw.cjs');

const LONG = `${Array.from({ length: 60 }, (_, i) => `${i + 1} 行目`).join('\n\n')}\n`;
exports.askingNameFiles = () => ({
  'README.md': '# R\n', 'typing.md': '# T\n', 'one.md': 'one\n\ntwo words\n\nthree\n', 'two.md': 'one\n\ntwo words\n\nthree\n', 'within.md': 'one\n\ntwo words\n\nthree\n',
  'late-taken.md': '# L\n', 'late-failed.md': '# L\n', 'undo.md': '# U\n', 'view.md': '# V\n', 'follow.md': '# F\n', 'long.md': LONG, 'long-too.md': LONG,
  'asset/konai/Hoge.konai': drawing(0),
});

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.askingName = (tools) => async (debug, js, wc) => {
  const { answers, check, click, dialog, expectSoon, menuItem, noteTools, press, shot, sleep, typingTools, until } = tools;
  const { dir, disk, put, text, status } = noteTools('draw-name', debug, js);
  const { select, typeKeys } = typingTools(js, wc);
  const { convert, insert, enter, inNote, said, box, EMPTY, choose, atTheEnd, boxIn, name, pressed } = insertingTools(tools, dir, debug, js, wc);
  const real = { ...answers };
  const answering = [];
  /** The main process does not answer this call before `answer`. */
  const wait = (call) => { answers[call] = (...args) => new Promise((resolve) => { answering.push((given) => resolve(given ?? real[call](...args))); }); };
  const answer = async (given) => {
    await until(() => answering.length, Boolean, TRIES);
    answering.shift()?.(given);
  };
  const line = () => js(`(() => { const e = document.querySelector('.waiting'); return e.checkVisibility() ? e.querySelector('span').textContent : null; })()`);
  const language = async () => {
    const before = await js(`document.documentElement.lang`);
    await js(`document.querySelector('.content .pane').id = 'before'; 0`);
    await click(wc, '.settings-bar .lang [aria-pressed="false"]');
    await until(() => js(`document.documentElement.lang !== '${before}' && !document.querySelector('#before') && !!document.querySelector('.content .pane')`), Boolean, TRIES);
  };
  // When the box comes, and when something was typed last (ms of the page).
  await js(`(() => {
    window.__came = 0;
    window.__typed = 0;
    for (const type of ['keydown', 'paste', 'compositionupdate', 'compositionend']) window.addEventListener(type, (e) => { if (e.target.closest?.('.ProseMirror')) window.__typed = e.timeStamp; }, { capture: true });
    let isThere = false;
    new MutationObserver(() => {
      const now = !!document.querySelector('.name-box');
      if (now && !isThere) window.__came = performance.now();
      isThere = now;
    }).observe(document.body, { childList: true, subtree: true });
  })()`);
  await debug('open', 'README.md');
  await debug('setView', 'preview');

  // --- Nothing was typed since: it comes at once. The Enter that has chosen the item does not count ---
  let soonest = Infinity;
  for (let i = 0; i < 3; i++) {
    await boxIn('README.md');
    soonest = Math.min(soonest, await js('window.__came - window.__typed'));
    press(wc, 'Escape');
    await until(box, (now) => now === null);
  }
  check('draw:name:at-once', soonest < 1000, `${soonest} ms`);

  // --- The answer comes in the middle of a text: that goes on in the note ---
  wait('konaiDraw');
  const files = () => fs.readdirSync(dir, { recursive: true }).sort().join();
  const before = files();
  await debug('open', 'typing.md');
  await atTheEnd();
  await choose();
  await typeKeys('hello worl');
  await answer();
  await typeKeys('d of text');
  enter();
  await typeKeys('next');
  check('draw:name:typing:no-box', await box() === null, JSON.stringify(await box()));
  await expectSoon('draw:name:typing', async () => [disk('typing.md'), fs.readdirSync(path.join(dir, 'asset', 'konai'))], ['# T\n\nhello world of text\n\nnext\n', ['Hoge.konai']]);
  await expectSoon('draw:name:typing:box', box, EMPTY, TRIES);
  const pause = await js('window.__came - window.__typed');
  check('draw:name:typing:pause', pause >= 1000, `${pause} ms`);
  press(wc, 'Escape');
  await expectSoon('draw:name:typing:esc', async () => [await box(), await inNote()], [null, true]);
  // So does what is pasted, or converted.
  for (const [how, type] of [
    ['paste', () => js(`(() => { const data = new DataTransfer(); data.setData('text/plain', 'pasted'); document.querySelector('.content .ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`)],
    ['conversion', async () => { await convert('へん'); await insert('変'); }],
  ]) {
    await atTheEnd();
    await choose();
    await until(() => answering.length, Boolean, TRIES);
    await sleep(1100);
    await type();
    await answer();
    await until(box, Boolean, TRIES);
    const after = await js('window.__came - window.__typed');
    check(`draw:name:typing:${how}`, after >= 1000, `${after} ms`);
    press(wc, 'Escape');
    await until(box, (now) => now === null);
  }
  check('draw:name:typing:nothing-made', files() === before, 'something was made');
  Object.assign(answers, real);

  // --- Another language while the box stands: the place stays, whatever empty lines there are in the note ---
  answers.openDrawing = async () => 'opened';
  for (const [file, lines] of [['one.md', 1], ['two.md', 2]]) {
    await debug('open', file);
    await select('p', 3);
    for (let i = 0; i < lines; i++) {
      enter();
      await sleep(100);
    }
    await choose();
    await until(box, Boolean, TRIES);
    await language();
    await expectSoon(`draw:name:language:${lines}:stays`, box, EMPTY);
    await name(`図${lines}`);
    enter();
    await expectSoon(`draw:name:language:${lines}`, () => disk(file), `one\n\n![図${lines}](asset/図${lines}.png)\n\ntwo words\n\nthree\n`, TRIES);
    await expectSoon(`draw:name:language:${lines}:cursor`, () => js(`(() => { const at = getSelection().anchorNode; const p = (at instanceof Element ? at : at?.parentElement)?.closest('p'); return [p?.textContent, p?.nextElementSibling?.textContent]; })()`), ['', 'two words']);
    await language();
  }
  // In the middle of a text it was in, it stays there.
  answers.konaiDraw = async () => 'noAnswer';
  await debug('open', 'within.md');
  await select('p', 3);
  enter();
  await sleep(100);
  await choose();
  await until(said, Boolean);
  answers.konaiDraw = real.konaiDraw;
  await js(`(() => { const p = [...document.querySelectorAll('.content .ProseMirror > p')].find((one) => one.textContent === 'two words'); document.querySelector('.content .ProseMirror').focus(); getSelection().collapse(p.firstChild, 4); })()`);
  await sleep(300);
  await js(`document.querySelector('.message button')?.click()`);
  await until(box, Boolean, TRIES);
  await language();
  await name('中');
  enter();
  await expectSoon('draw:name:language:within', () => disk('within.md'), 'one\n\ntwo\n\n![中](asset/中.png)\n\nwords\n\nthree\n', TRIES);
  await language();

  // --- What is said late does not take the keyboard from the note ---
  wait('newDrawing');
  for (const [how, given, wanted] of [['taken', undefined, { asks: '「Hoge」という図がもうあります', buttons: [OTHER_NAME, USE_IT], isIn: false }], ['failed', 'diskFull', { name: 'hoge', reason: '図を作れませんでした（ディスクに空きがありません）', isIn: false }]]) {
    const file = `late-${how}.md`;
    await boxIn(file);
    await name('hoge');
    enter();
    await until(() => answering.length, Boolean, TRIES);
    await click(wc, '.content .ProseMirror h1');
    press(wc, 'End', ['control']);
    await until(inNote, Boolean);
    await typeKeys('ab');
    await answer(given);
    await expectSoon(`draw:name:late:${how}`, box, wanted);
    await typeKeys('cd');
    enter();
    await typeKeys('e');
    await expectSoon(`draw:name:late:${how}:typed`, async () => [disk(file), await box()], ['# L\n\nabcd\n\ne\n', wanted]);
    press(wc, 'Escape');
    await expectSoon(`draw:name:late:${how}:esc`, async () => [await box(), await inNote()], [null, true]);
  }
  Object.assign(answers, real);
  answers.openDrawing = async () => 'opened';

  // --- Undo while the question stands is not that of the note under it ---
  await debug('open', 'undo.md');
  await atTheEnd();
  await typeKeys('/konai-draw');
  // Then taking the line away is an undo of its own.
  await sleep(800);
  enter();
  await until(box, Boolean, TRIES);
  // Nor in the input, in which nothing was typed yet.
  const undoes = async (step) => {
    for (const [way, undo] of [['Z', () => press(wc, 'Z', ['control'])], ['Y', () => press(wc, 'Y', ['control'])], ['menu:Z', () => menuItem(wc, '編集', '元に戻す')], ['menu:Y', () => menuItem(wc, '編集', 'やり直す')]]) {
      undo();
      await sleep(300);
      check(`draw:name:undo:${step}:${way}`, await text() === '# U\n' && (await box())?.isIn === true, JSON.stringify([await text(), await box()]));
    }
  };
  await undoes('input');
  // What was typed there is undone as ever.
  await typeKeys('hoge');
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('draw:name:undo:own', box, EMPTY);
  menuItem(wc, '編集', 'やり直す');
  await expectSoon('draw:name:undo:own:redo', async () => (await box())?.name, 'hoge');
  enter();
  await until(box, (now) => now?.buttons !== undefined, TRIES);
  await undoes('question');
  press(wc, 'Escape');
  await expectSoon('draw:name:undo:over', async () => [await inNote(), await status(), disk('undo.md')], [true, '保存済み', '# U\n']);

  // --- The pane goes while konai-draw is asked: that is over as well, and nothing is said of it ---
  const CHECKING = 'konai-draw を確かめています…';
  wait('konaiDraw');
  let stops = 0;
  answers.stopWaiting = (...args) => { stops++; return real.stopWaiting(...args); };
  for (const [how, go] of [['view', () => debug('setView', 'source')], ['outside', () => put('view.md', '# V\n\nnew\n')]]) {
    await debug('open', 'view.md');
    await atTheEnd();
    await choose();
    await expectSoon(`draw:name:gone:${how}:asked`, line, CHECKING, TRIES);
    stops = 0;
    await go();
    await expectSoon(`draw:name:gone:${how}`, async () => [await line(), stops], [null, 1], TRIES);
    await answer('none');
    await sleep(300);
    check(`draw:name:gone:${how}:silent`, await said() === '' && await box() === null, String(await said()));
    await debug('setView', 'preview');
  }
  // It has not answered, and the button would lead nowhere.
  answers.konaiDraw = async () => 'noAnswer';
  await atTheEnd();
  await choose();
  await expectSoon('draw:name:gone:no-answer:said', async () => (await said()).startsWith('konai-draw が応答しません'), true);
  await debug('setView', 'source');
  await expectSoon('draw:name:gone:no-answer', said, '');
  await debug('setView', 'preview');
  Object.assign(answers, real);
  // A drawing that is being opened is another matter: its link is there.
  wait('openDrawing');
  await boxIn('view.md');
  await name('開く');
  enter();
  await expectSoon('draw:name:gone:opening', line, 'konai-draw を開いています…', TRIES);
  await debug('setView', 'source');
  await sleep(300);
  check('draw:name:gone:opening:goes-on', await line() === 'konai-draw を開いています…', String(await line()));
  await answer('opened');
  await expectSoon('draw:name:gone:opened', line, null);
  await debug('setView', 'preview');
  Object.assign(answers, real);
  answers.openDrawing = async () => 'opened';

  // --- Another language while konai-draw is asked: the box comes, and moves with what is there ---
  wait('konaiDraw');
  await debug('open', 'follow.md');
  await atTheEnd();
  await typeKeys('a');
  await atTheEnd();
  await choose();
  await until(() => answering.length, Boolean, TRIES);
  await language();
  await answer();
  await until(box, Boolean, TRIES);
  const under = () => js(`(() => { const [box, line] = [document.querySelector('.name-box'), [...document.querySelectorAll('.content .ProseMirror > p')].at(-1)].map((e) => e?.getBoundingClientRect()); return Boolean(box) && Math.abs(box.top - line.bottom) < 10; })()`);
  await expectSoon('draw:name:follow', under, true);
  for (let i = 0; i < 6; i++) await click(wc, '.settings-bar .larger');
  await expectSoon('draw:name:follow:larger', under, true);
  await click(wc, '.settings-bar .text-size');
  press(wc, 'Escape');
  await language();
  Object.assign(answers, real);
  answers.openDrawing = async () => 'opened';

  // --- At the end of a long note, the drawing and the cursor are seen ---
  // The cursor, not its line: that is higher, by how much is a matter of the font, and nothing is in what sticks out. When
  // they are not seen, the numbers, so that a run on another computer tells what was where.
  const seen = () => js(`(() => {
    const p = [...document.querySelectorAll('.content .ProseMirror > p')].at(-1);
    const parts = { area: document.querySelector('.note-scroll'), img: [...document.querySelectorAll('.content .ProseMirror img')].at(-1), p, cursor: p?.querySelector('br') };
    const [area, img, line, cursor] = Object.values(parts).map((e) => e?.getBoundingClientRect());
    if (img && img.height > 20 && img.top >= area.top && img.bottom <= area.bottom && cursor && cursor.height > 0 && cursor.top >= img.bottom && cursor.bottom <= area.bottom) return true;
    const { scrollTop, scrollHeight, clientHeight } = parts.area;
    const at = (rect) => rect ? [rect.top, rect.bottom].map((y) => y.toFixed(1)).join('–') : 'none';
    return ['area ' + at(area), 'img ' + at(img), 'p ' + at(line), 'cursor ' + at(cursor), 'scroll ' + [scrollTop, clientHeight, scrollHeight].join('/')].join(', ');
  })()`);
  await boxIn('long.md');
  await name('下');
  enter();
  await expectSoon('draw:name:seen', async () => [await box(), await inNote(), await seen()], [null, true, true], TRIES);
  await shot(wc, 'light-drawing-at-the-end');
  await debug('open', 'long-too.md');
  await atTheEnd();
  await js(`window.__konaiNoteDebug.paste(new Uint8Array(${JSON.stringify([...png(200, 150)])}), 'pasted.png').then(() => 0)`);
  await expectSoon('draw:name:seen:pasted', seen, true, TRIES);

  // --- Why a name will not do, and why nothing can be made ---
  await boxIn('README.md');
  for (const [typed, reason] of [['CON', 'Windows が自分で使う名前なので、使えません（CON、NUL、COM1 など）'], ['図'.repeat(90), '名前が長すぎます']]) {
    await name(typed);
    await expectSoon(`draw:name:reason:${typed.slice(0, 3)}`, async () => (await box())?.reason, reason);
    check(`draw:name:reason:list:${typed.slice(0, 3)}`, await debug('treeAction', 'newNote', '', typed === 'CON' ? typed : 'x'.repeat(254)) === reason, 'another reason');
    await boxIn('README.md');
  }
  press(wc, 'Escape');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, '..', 'draw-no-folder')] });
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await until(async () => (await debug('state')).tree.includes('asset'), Boolean, TRIES);
  await until(async () => (await debug('state')).tree, (tree) => tree.length === 2, TRIES);
  await boxIn('README.md');
  await name('図');
  enter();
  await expectSoon('draw:name:asset-is-file', box, { name: '図', reason: '「asset」という名前のファイルがあるので、画像を置くフォルダを作れません', isIn: true }, TRIES);
  press(wc, 'Escape');
};
