// The step draw, its start `inserting`: `/konai-draw` in a note, the box that asks for the name of the drawing, and the link
// that is written. See main.cjs, and askingName.cjs for what comes between.
const { BrowserWindow, nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { drawing, startsOf, TRIES } = require('./draw.cjs');

const ITEM = '図（konai-draw）';
const LABEL = '新しい図の名前';
const OTHER_NAME = '別の名前にする';
const USE_IT = 'その図を使う';
const BAD_NAME = 'ファイルの名前にできません（空の名前、/ \\ : * ? " < > | の入った名前、最後が . の名前など）';
const SAVED = '保存済み';

/** The files of the start; `esc.md` is written as no editor would write it anew. */
exports.insertingFiles = () => ({
  'README.md': '# R\n', 'other.md': '# O\n', 'docs/api.md': '# API\n',
  'esc.md': 'API\n===\n\n\nWritten\\-so\n* * *\n\nend\n',
  'taken.md': '# T\n', 'again.md': 'one\n\ntwo\n', 'waiting.md': '# W\n', 'gate.md': '# G\n',
  'table.md': '| a | b |\n| - | - |\n| x | y |\n', 'list.md': '- one\n\n  more\n\n- two\n\nend\n', 'item.md': '- one\n- two\n\nend\n', 'failing.md': '# F\n', 'language.md': 'one\n\ntwo\n',
  'long.md': `${Array.from({ length: 60 }, (_, i) => `${i + 1} 行目`).join('\n\n')}\n`,
  'asset/konai/Hoge.konai': drawing(0),
});

/** What both starts use of the note, the menu and the box. tools is what is used of main.cjs. */
function insertingTools({ press, sleep, typingTools, until }, dir, debug, js, wc) {
  const { typeKeys } = typingTools(js, wc);
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  const convert = (word) => wc.debugger.sendCommand('Input.imeSetComposition', { text: word, selectionStart: word.length, selectionEnd: word.length });
  const insert = (word) => wc.debugger.sendCommand('Input.insertText', { text: word });
  const enter = () => { for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' }); };
  const items = () => js(`[...document.querySelectorAll('.milkdown-slash-menu[data-show="true"] .menu-group li')].map((li) => li.textContent.trim())`);
  const inNote = () => js(`!!document.activeElement.closest('.content .ProseMirror')`);
  const said = () => js(`document.querySelector('.message').textContent`);
  const all = () => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => {
    const abs = path.join(e.parentPath, e.name);
    return `${path.relative(dir, abs)} ${fs.readFileSync(abs, 'base64')}`;
  }).sort().join('\n');
  /** The drawings that konai-draw was started with, by their whole paths. */
  const opened = () => startsOf(process.env.FAKE_DRAW_LOG).filter(({ what }) => what === 'open').map(({ args }) => args.at(-1));
  const drawingAt = (name) => path.join(dir, 'asset', 'konai', `${name}.konai`);
  /** What stands in the box: the input with its reason, or the question with its buttons. */
  const box = () => js(`(() => {
    const e = document.querySelector('.name-box');
    if (!e) return null;
    const input = e.querySelector('input');
    const isIn = e.contains(document.activeElement);
    if (input) return { name: input.value, reason: e.querySelector('.reason').textContent, isIn };
    return { asks: e.querySelector('[role="alert"]')?.textContent ?? null, buttons: [...e.querySelectorAll('button')].map((b) => b.textContent), isIn };
  })()`);
  const EMPTY = { name: '', reason: '', isIn: true };

  /** The item, chosen by keys in a new paragraph at the end of the note. */
  const choose = async (typed = '/konai-draw') => {
    await typeKeys(typed);
    await until(items, (found) => found.length === 1 && found[0] === ITEM, TRIES);
    enter();
  };
  const atTheEnd = async () => {
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    await sleep(100);
    press(wc, 'End', ['control']);
    enter();
    await sleep(100);
  };
  /** A box over the note `name`, and the keyboard in it. */
  const boxIn = async (name) => {
    await debug('open', name);
    await atTheEnd();
    await choose();
    return until(box, Boolean, TRIES);
  };
  /** Types a name into the box, in the place of what is in it. */
  const name = async (word) => {
    await js(`document.querySelector('.name-box input')?.select()`);
    await insert(word);
  };
  const pressed = (label) => js(`[...document.querySelectorAll('.name-box button')].find((b) => b.textContent === ${JSON.stringify(label)})?.click()`);
  return { convert, insert, enter, items, inNote, said, all, opened, drawingAt, box, EMPTY, choose, atTheEnd, boxIn, name, pressed };
}
Object.assign(exports, { BAD_NAME, OTHER_NAME, USE_IT, insertingTools });

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.insertingDraw = (tools) => async (debug, js, wc, logged) => {
  const { answers, check, click, expectSoon, noteTools, press, shot, sleep, typingTools, until } = tools;
  const { dir, disk, put, file, status, text } = noteTools('draw-inserting', debug, js);
  const { select, typeKeys } = typingTools(js, wc);
  const { convert, insert, enter, items, inNote, said, all, opened, drawingAt, box, EMPTY, choose, atTheEnd, boxIn, name, pressed } = insertingTools(tools, dir, debug, js, wc);
  const real = { ...answers };

  await debug('open', 'docs/api.md');
  await debug('setView', 'preview');

  // --- The item is found by the three words ---
  for (const [i, word] of ['/konai-draw', '/図', '／図'].entries()) {
    await debug('open', 'other.md');
    await atTheEnd();
    if (i === 0) await typeKeys(word);
    else {
      await convert(word);
      await insert(word);
    }
    await expectSoon(`draw:insert:item:${word}`, items, [ITEM]);
    press(wc, 'Escape');
    for (let left = word.length; left > 0; left--) press(wc, 'Backspace');
    await expectSoon(`draw:insert:item:${word}:gone`, async () => [await text(), await status()], ['# O\n', SAVED]);
  }

  // Chosen with the mouse.
  await atTheEnd();
  await typeKeys('/konai');
  await until(items, (found) => found.length === 1);
  await click(wc, '.milkdown-slash-menu[data-show="true"] .menu-group li');
  await expectSoon('draw:insert:item:mouse', box, EMPTY);
  press(wc, 'Escape');
  await expectSoon('draw:insert:item:mouse:esc', async () => [await box(), await inNote(), await text()], [null, true, '# O\n']);

  // --- A new drawing: the name in a conversion, the link, the file, and konai-draw ---
  check('draw:insert:box', JSON.stringify(await boxIn('docs/api.md')) === JSON.stringify(EMPTY), JSON.stringify(await box()));
  check('draw:insert:box:names', JSON.stringify(await js(`(() => { const e = document.querySelector('.name-box'); return [e?.getAttribute('role'), e?.getAttribute('aria-label'), e?.querySelector('input')?.getAttribute('aria-label'), e?.querySelector('.reason')?.getAttribute('role')]; })()`))
    === JSON.stringify(['dialog', LABEL, LABEL, 'alert']), 'it has no name');
  // Near the cursor, which is in the empty paragraph.
  check('draw:insert:box:place', await js(`(() => { const e = document.querySelector('.name-box'); if (!e) return false; const [box, line] = [e, [...document.querySelectorAll('.content .ProseMirror > p')].at(-1)].map((one) => one.getBoundingClientRect()); return box.top >= line.top && box.top - line.bottom < 30 && Math.abs(box.left - line.left) < 60; })()`), 'it is not under the cursor');
  await expectSoon('draw:insert:box:line-gone', async () => [await text(), disk('docs/api.md')], ['# API\n', '# API\n']);
  await convert('こうせいず');
  await convert('構成図');
  await js(`document.querySelector('.name-box input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }))`);
  await sleep(200);
  check('draw:insert:converting', (await box())?.name === '構成図' && !fs.existsSync(drawingAt('構成図')), JSON.stringify(await box()));
  await insert('構成図');
  await expectSoon('draw:insert:converted', box, { name: '構成図', reason: '', isIn: true });
  await shot(wc, 'light-name-box');
  nativeTheme.themeSource = 'dark';
  await shot(wc, 'dark-name-box');
  nativeTheme.themeSource = 'light';
  enter();
  await expectSoon('draw:insert:written', () => disk('docs/api.md'), '# API\n\n![構成図](../asset/構成図.png)\n', TRIES);
  check('draw:insert:empty-drawing', JSON.parse(disk('asset/konai/構成図.konai') ?? '{}').elements?.length === 0 && !fs.existsSync(path.join(dir, 'asset', '構成図.png')), String(disk('asset/konai/構成図.konai')));
  await expectSoon('draw:insert:opened', opened, [drawingAt('構成図')], TRIES);
  await expectSoon('draw:insert:keyboard', async () => [await box(), await inNote(), await said()], [null, true, '']);
  // The drawing is known by then: no picture is missing.
  await expectSoon('draw:insert:shown', () => js(`[...document.querySelectorAll('.content .ProseMirror img')].map((img) => decodeURIComponent(img.src)).map((src) => src.includes('まだ描かれていません'))`), [true]);
  await typeKeys('t');
  await expectSoon('draw:insert:behind', () => disk('docs/api.md'), '# API\n\n![構成図](../asset/構成図.png)\n\nt\n');
  press(wc, 'Z', ['control']);
  await expectSoon('draw:insert:undo:typed', text, '# API\n\n![構成図](../asset/構成図.png)\n');
  press(wc, 'Z', ['control']);
  await expectSoon('draw:insert:undo', () => disk('docs/api.md'), '# API\n');
  check('draw:insert:undo:file', fs.existsSync(drawingAt('構成図')), 'the drawing is gone');
  press(wc, 'Y', ['control']);
  await expectSoon('draw:insert:redo', () => disk('docs/api.md'), '# API\n\n![構成図](../asset/構成図.png)\n');
  // What it has written is read and written the same.
  await debug('open', 'other.md');
  await debug('open', 'docs/api.md');
  await expectSoon('draw:insert:read-again', text, '# API\n\n![構成図](../asset/構成図.png)\n');
  await boxIn('README.md');
  await name('  top 1.konai ');
  enter();
  await expectSoon('draw:insert:top', async () => [disk('README.md'), opened().at(-1)], ['# R\n\n![top 1](asset/top%201.png)\n', drawingAt('top 1')], TRIES);

  // --- Esc: nothing of it stays, to the byte. Neither for a name that cannot be used ---
  await boxIn('esc.md');
  const before = all();
  await name('a/b');
  await expectSoon('draw:insert:bad-name', box, { name: 'a/b', reason: BAD_NAME, isIn: true });
  check('draw:insert:bad-name:invalid', await js(`document.querySelector('.name-box input')?.getAttribute('aria-invalid')`) === 'true', 'it is not said');
  await shot(wc, 'light-name-box-reason');
  enter();
  await sleep(200);
  await expectSoon('draw:insert:bad-name:stays', box, { name: 'a/b', reason: BAD_NAME, isIn: true });
  press(wc, 'Escape');
  await expectSoon('draw:insert:esc', async () => [await box(), await inNote(), await text()], [null, true, disk('esc.md')]);
  press(wc, 'S', ['control']);
  await expectSoon('draw:insert:esc:saved', async () => [await status(), all() === before], [SAVED, true]);
  check('draw:insert:esc:text', disk('esc.md') === exports.insertingFiles()['esc.md'], JSON.stringify(disk('esc.md')));
  // The find bar is another small window: Esc in the box is not for that.
  press(wc, 'F', ['control']);
  await until(() => js(`!!document.querySelector('.find-bar')`), Boolean);
  await boxIn('esc.md');
  press(wc, 'Escape');
  await expectSoon('draw:insert:esc:find-bar', async () => [await box(), await js(`!!document.querySelector('.find-bar')`)], [null, true]);
  press(wc, 'Escape');

  // --- Names that are taken ---
  const starts = opened().length;
  await boxIn('taken.md');
  await name('hoge');
  enter();
  await expectSoon('draw:insert:taken', box, { asks: '「Hoge」という図がもうあります', buttons: [OTHER_NAME, USE_IT], isIn: true });
  await shot(wc, 'light-name-box-taken');
  nativeTheme.themeSource = 'dark';
  await shot(wc, 'dark-name-box-taken');
  nativeTheme.themeSource = 'light';
  await expectSoon('draw:insert:taken:unwritten', () => disk('taken.md'), '# T\n');
  await pressed(OTHER_NAME);
  await expectSoon('draw:insert:taken:back', box, { name: 'hoge', reason: '', isIn: true });
  enter();
  await until(box, (now) => now?.buttons !== undefined);
  // By the keys alone.
  press(wc, 'Tab');
  await expectSoon('draw:insert:taken:tab', () => js(`document.activeElement.textContent`), USE_IT);
  enter();
  await expectSoon('draw:insert:taken:used', async () => [disk('taken.md'), await box(), await inNote()], ['# T\n\n![Hoge](asset/Hoge.png)\n', null, true]);
  await sleep(300);
  check('draw:insert:taken:not-opened', opened().length === starts, String(opened()));
  put('asset/only.png', fs.readFileSync(path.join(__dirname, '..', '..', 'tests', 'fixtures', 'drawing.png')));
  await boxIn('taken.md');
  await name('only');
  enter();
  await expectSoon('draw:insert:taken:picture', box, { asks: '「only」という名前はもう使われています', buttons: [OTHER_NAME], isIn: true });
  press(wc, 'Escape');
  await expectSoon('draw:insert:taken:esc', async () => [await box(), await inNote(), disk('taken.md')], [null, true, '# T\n\n![Hoge](asset/Hoge.png)\n']);

  // --- No konai-draw: nothing is made or written, and the line is gone ---
  await sleep(300);
  const untouched = all();
  for (const how of ['none', 'old', 'noAnswer']) {
    answers.konaiDraw = async () => how;
    await debug('open', 'again.md');
    await atTheEnd();
    await choose();
    await expectSoon(`draw:insert:${how}`, async () => [(await said()).length > 0, await box(), await text(), await inNote(), await status()], [true, null, 'one\n\ntwo\n', true, SAVED]);
    check(`draw:insert:${how}:nothing`, all() === untouched, 'something was made');
  }
  // Helped, it begins anew where the cursor is then.
  Object.assign(answers, real);
  await select('p', 1);
  await js(`document.querySelector('.message button')?.click()`);
  await expectSoon('draw:insert:goes-on', box, EMPTY, TRIES);
  await name('続き');
  enter();
  await expectSoon('draw:insert:goes-on:written', () => disk('again.md'), 'o\n\n![続き](asset/続き.png)\n\nne\n\ntwo\n', TRIES);

  // --- konai-draw takes its time: one types on, and that is saved ---
  const answering = [];
  const wait = (call) => { answers[call] = (...args) => new Promise((resolve) => { answering.push(() => resolve(real[call](...args))); }); };
  wait('konaiDraw');
  await debug('open', 'waiting.md');
  await atTheEnd();
  await choose();
  await until(() => answering.length, Boolean);
  await typeKeys('typed');
  await expectSoon('draw:insert:waiting', async () => [disk('waiting.md'), await status(), await box()], ['# W\n\ntyped\n', SAVED, null]);
  // In a conversion, the box does not take the keyboard.
  await convert('へん');
  answering.shift()?.();
  await sleep(400);
  check('draw:insert:waiting:converting', await box() === null && await inNote(), JSON.stringify(await box()));
  await insert('変');
  await expectSoon('draw:insert:waiting:box', box, EMPTY);
  await name('あと');
  enter();
  await expectSoon('draw:insert:waiting:written', () => disk('waiting.md'), '# W\n\n![あと](asset/あと.png)\n\ntyped変\n', TRIES);
  // Stopped.
  await atTheEnd();
  await choose();
  await until(() => answering.length, Boolean);
  await until(() => js(`document.querySelector('.waiting').checkVisibility()`), Boolean);
  const stopped = all();
  await click(wc, '.waiting button');
  answering.shift()?.();
  await sleep(400);
  await expectSoon('draw:insert:stopped', async () => [await box(), await said(), await text(), await inNote(), all() === stopped], [null, '', '# W\n\n![あと](asset/あと.png)\n\ntyped変\n', true, true]);
  // The note is left meanwhile.
  await atTheEnd();
  await choose();
  await until(() => answering.length, Boolean);
  await debug('open', 'other.md');
  answering.shift()?.();
  await sleep(400);
  check('draw:insert:waiting:left', await box() === null && all() === stopped, JSON.stringify(await box()));
  Object.assign(answers, real);

  // --- The box stands, and the note is left, changed outside, or shown in another view ---
  const quiet = all();
  await boxIn('other.md');
  await name('捨て');
  await click(wc, '.tree [data-path="again.md"]');
  await expectSoon('draw:insert:left', async () => [await file(), await box(), all() === quiet], ['again.md', null, true]);
  await boxIn('other.md');
  await name('捨て');
  put('other.md', '# O\n\nnew\n');
  await expectSoon('draw:insert:outside', async () => [await text(), await box(), await inNote()], ['# O\n\nnew\n', null, true], TRIES);
  put('other.md', '# O\n');
  await until(text, (now) => now === '# O\n', TRIES);
  for (const view of ['source', 'split']) {
    await boxIn('other.md');
    await name('捨て');
    await debug('setView', view);
    await expectSoon(`draw:insert:view:${view}`, async () => [await box(), await js(`!!document.activeElement.closest('.content .cm-content')`), all() === quiet], [null, true, true]);
    await debug('setView', 'preview');
  }
  // The page beside it is pressed: that gives up as well.
  await boxIn('other.md');
  await click(wc, '.content .ProseMirror h1');
  await expectSoon('draw:insert:pressed-beside', async () => [await box(), await inNote(), all() === quiet], [null, true, true]);

  // --- The answer to the name is late: the note is left when the link is in it ---
  wait('newDrawing');
  // Another one is not begun before that: the first would have no link.
  await boxIn('gate.md');
  await name('一つ目');
  enter();
  await until(() => answering.length, Boolean);
  await click(wc, '.content .ProseMirror h1');
  await atTheEnd();
  await choose();
  await sleep(400);
  answering.shift()?.();
  await expectSoon('draw:insert:late:again', async () => [disk('gate.md'), await box(), answering.length], ['# G\n\n![一つ目](asset/一つ目.png)\n', null, 0], TRIES);
  for (const [how, leave] of [['note', () => debug('open', 'other.md')], ['view', () => debug('setView', 'source')]]) {
    await boxIn('gate.md');
    await name(`門 ${how}`);
    enter();
    await until(() => answering.length, Boolean);
    const leaving = leave();
    await sleep(400);
    check(`draw:insert:late:${how}:waits`, await file() === 'gate.md' && (await debug('state')).view === 'preview' && !(disk('gate.md').includes(how)), JSON.stringify(await debug('state')));
    answering.shift()?.();
    await leaving;
    await expectSoon(`draw:insert:late:${how}`, async () => [await file(), disk('gate.md').includes(`![門 ${how}](asset/門%20${how}.png)`), await box()], [how === 'note' ? 'other.md' : 'gate.md', true, null], TRIES);
    await debug('setView', 'preview');
  }
  Object.assign(answers, real);
  check('draw:insert:late:other-note', disk('other.md') === '# O\n', disk('other.md'));

  // --- It cannot be made, or not be opened ---
  await boxIn('failing.md');
  await name('無理');
  answers.newDrawing = async () => 'noPermission';
  enter();
  await expectSoon('draw:insert:refused', box, { name: '無理', reason: '図を作れませんでした（フォルダに書き込む権限がありません）', isIn: true });
  answers.newDrawing = async () => { throw new Error('no drawing today'); };
  enter();
  await expectSoon('draw:insert:failed', box, { name: '無理', reason: '図を作れませんでした（理由は分かりません）', isIn: true });
  await logged('draw:insert:failed:logged', /no drawing today/);
  check('draw:insert:failed:unwritten', disk('failing.md') === '# F\n', disk('failing.md'));
  Object.assign(answers, real);
  answers.openDrawing = async () => 'failed';
  enter();
  await expectSoon('draw:insert:not-opened', async () => [disk('failing.md'), (await said()).startsWith('konai-draw で図を開けませんでした'), fs.existsSync(drawingAt('無理'))], ['# F\n\n![無理](asset/無理.png)\n', true, true], TRIES);
  Object.assign(answers, real);

  // --- In a text, in a table and in a list; one undo takes each back ---
  answers.openDrawing = async () => 'opened';
  const undone = async (what, rel, was) => {
    press(wc, 'Z', ['control']);
    await expectSoon(`draw:insert:${what}:undo`, () => disk(rel), was);
  };
  const table = disk('table.md');
  await debug('open', 'table.md');
  await select('tbody td, tr:last-child td');
  press(wc, 'Tab');
  await sleep(100);
  press(wc, 'Backspace');
  await until(() => disk('table.md'), (now) => !now.includes('y'));
  const emptied = disk('table.md');
  await choose();
  await expectSoon('draw:insert:table:box', box, EMPTY, TRIES);
  await name('表の図');
  enter();
  await expectSoon('draw:insert:table', () => /^\| x +\| !\[表の図\]\(asset\/表の図\.png\) \|$/m.test(disk('table.md')), true, TRIES);
  await undone('table', 'table.md', emptied);
  check('draw:insert:table:others', table.includes('| a | b |'), table);
  // A typed slash opens no menu in a list: the button beside a block does. It is there when the page has room for it.
  const win = BrowserWindow.fromWebContents(wc);
  const size = win.getSize();
  win.setSize(1100, 700);
  await until(() => js('innerWidth'), (width) => width > 1000);
  const list = disk('list.md');
  await debug('open', 'list.md');
  const item = await js(`(() => { const r = document.querySelector('.content .ProseMirror li p + p').getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + r.height / 2) }; })()`);
  await until(async () => {
    wc.sendInputEvent({ type: 'mouseMove', x: item.x + 1, y: item.y });
    wc.sendInputEvent({ type: 'mouseMove', ...item });
    return js(`document.querySelector('.milkdown-block-handle')?.dataset.show === 'true' && document.querySelector('.milkdown-block-handle .add').getBoundingClientRect().width > 0`);
  }, Boolean);
  await click(wc, '.milkdown-block-handle .add');
  await until(async () => (await items()).length, Boolean);
  await typeKeys('konai');
  await until(items, (found) => found.length === 1 && found[0] === ITEM);
  enter();
  await expectSoon('draw:insert:list:box', box, EMPTY, TRIES);
  await name('項目');
  enter();
  await expectSoon('draw:insert:list', () => disk('list.md'), '- one\n\n  more\n\n  ![項目](asset/項目.png)\n\n- two\n\nend\n', TRIES);
  await undone('list', 'list.md', list);
  win.setSize(...size);
  // Behind the text of an item, where the cursor was put while konai-draw was not there.
  answers.konaiDraw = async () => 'noAnswer';
  await debug('open', 'item.md');
  await atTheEnd();
  await choose();
  await until(said, (words) => words !== '');
  answers.konaiDraw = real.konaiDraw;
  await select('li p');
  await js(`document.querySelector('.message button')?.click()`);
  await until(box, Boolean, TRIES);
  await name('項目 2');
  enter();
  await expectSoon('draw:insert:item', () => disk('item.md'), '- one\n\n  ![項目 2](asset/項目%202.png)\n- two\n\nend\n', TRIES);
  await undone('item', 'item.md', '- one\n- two\n\nend\n');

  // --- Another language while it stands: it stays, in that, with what was typed ---
  await debug('open', 'language.md');
  await select('p', 3);
  enter();
  await sleep(100);
  await choose();
  await until(box, Boolean, TRIES);
  await name('language/');
  const language = () => click(wc, '.settings-bar .lang [aria-pressed="false"]');
  await js(`document.querySelector('.content .pane').id = 'japanese'; 0`);
  await language();
  await until(() => js(`document.documentElement.lang`), (lang) => lang === 'en');
  await expectSoon('draw:insert:english', async () => [(await box())?.reason.startsWith('This cannot be a file name'), (await box())?.isIn, await js(`/[\\u3040-\\u30ff\\u4e00-\\u9fff]/.test(document.querySelector('.name-box')?.outerHTML ?? '図')`)], [true, true, false]);
  await expectSoon('draw:insert:english:note', () => js(`!!document.querySelector('.content .pane') && !document.querySelector('#japanese')`), true);
  await name('hoge');
  enter();
  await expectSoon('draw:insert:english:taken', box, { asks: 'There is already a drawing named “Hoge”', buttons: ['Use Another Name', 'Use That Drawing'], isIn: true });
  await language();
  await expectSoon('draw:insert:japanese:taken', box, { asks: '「Hoge」という図がもうあります', buttons: [OTHER_NAME, USE_IT], isIn: true });
  await sleep(500);
  await pressed(USE_IT);
  await expectSoon('draw:insert:japanese:used', async () => [disk('language.md'), await inNote()], ['one\n\n![Hoge](asset/Hoge.png)\n\ntwo\n', true]);

  // --- At the edge, and in a small window: all of it is seen ---
  const inWindow = () => js(`(() => { const r = document.querySelector('.name-box')?.getBoundingClientRect(); return Boolean(r) && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`);
  await boxIn('long.md');
  await expectSoon('draw:insert:edge', inWindow, true);
  await shot(wc, 'light-name-box-edge');
  win.setSize(380, 300);
  await until(() => js('innerWidth'), (width) => width < 700);
  await expectSoon('draw:insert:edge:small', inWindow, true);
  await name('x/'.repeat(60));
  await expectSoon('draw:insert:edge:small:reason', async () => [await inWindow(), (await box())?.reason], [true, BAD_NAME]);
  await shot(wc, 'light-name-box-small');
  await name('hoge');
  enter();
  await until(box, (now) => now?.buttons !== undefined);
  await expectSoon('draw:insert:edge:small:taken', inWindow, true);
  press(wc, 'Escape');
  await expectSoon('draw:insert:edge:over', async () => [await box(), await inNote()], [null, true]);
  win.setSize(...size);
  Object.assign(answers, real);
};
