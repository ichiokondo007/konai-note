// The step draw, its last two starts: a folder with pictures is shown as cards, and one of them by itself. See main.cjs.
const { nativeTheme } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { drawing, png, TRIES } = require('./draw.cjs');

const FAILED = '図の絵を作れませんでした';
const GONE = 'ここにはもう画像がありません';
/** Enter as a keyboard gives it: a button of the page waits for the letter. */
function enter(wc) {
  for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
}

/** What of the page both starts look at. tools is what is used of main.cjs. */
function cardTools({ click, until }, debug, js, wc) {
  const row = (p) => `.tree [data-path="${p}"]`;
  const card = (p) => `.card[data-path="${p}"]`;
  /** Of each card: its name, and what is to be seen on it: the width of its picture, a text, or nothing yet. */
  const cards = () => js(`[...document.querySelectorAll('.card')].map((e) => {
    const img = e.querySelector('img');
    return [e.querySelector('.card-name').textContent, img ? img.complete && img.naturalWidth : e.querySelector('.card-said')?.textContent ?? null];
  })`);
  const names = () => js(`[...document.querySelectorAll('.card')].map((e) => e.querySelector('.card-name').textContent)`);
  /** What is on the right. */
  const right = async () => { const { file, kind } = await debug('state'); return [file, kind]; };
  /** The card with the focus, or what else has it. */
  const focused = () => js(`(() => { const e = document.activeElement; return e.closest('.card')?.dataset.path ?? (e.closest('.content .ProseMirror') ? 'note' : e.className || e.tagName); })()`);
  const isListed = async (p) => (await debug('state')).tree.includes(p);
  /** Presses the name of a folder in the list. */
  const press = async (p) => {
    await until(() => isListed(p), Boolean);
    await js(`document.querySelector('${row(p)}').scrollIntoView({ block: 'nearest' })`);
    await click(wc, `${row(p)} span:last-child`);
  };
  const notice = () => js(`document.querySelector('.content .notice p')?.textContent ?? null`);
  return { row, card, cards, names, right, focused, isListed, press, notice };
}

/** How the cards come, and what is left for them. */
exports.cardsShown = (tools) => async (debug, js, wc, logged) => {
  const { answers, check, click, dialog, expectSoon, menuItem, noteTools, press, shot, sleep, until } = tools;
  const { dir, disk, put, type, text, status, message, bar } = noteTools('cards', debug, js);
  const { row, card, cards, names, right, focused, isListed, press: pressFolder, notice } = cardTools(tools, debug, js, wc);
  const title = () => tools.windows()[0].getTitle();
  await debug('open', 'README.md');
  await debug('setView', 'preview');

  // --- The mark opens and closes, and no more; so do the arrow keys ---
  await click(wc, `${row('pics')} .mark`);
  await expectSoon('cards:mark:opens', async () => [await isListed('pics/b.png'), await right()], [true, ['README.md', 'markdown']]);
  await sleep(300);
  await click(wc, `${row('pics')} .mark`);
  await expectSoon('cards:mark:closes', async () => [await isListed('pics/b.png'), await right()], [false, ['README.md', 'markdown']]);
  await js(`document.querySelector('.tree').focus()`);
  press(wc, 'Right');
  await expectSoon('cards:keys:right', () => isListed('pics/b.png'), true);
  press(wc, 'Left');
  await expectSoon('cards:keys:left', () => isListed('pics/b.png'), false);
  await sleep(300);
  check('cards:keys:only-the-list', String(await right()) === 'README.md,markdown', String(await right()));

  // --- A folder with no picture right in it: the note is not touched ---
  await js(`document.querySelector('.content .milkdown').id = 'same'; 0`);
  await pressFolder('docs');
  await expectSoon('cards:none:opens', () => isListed('docs/shots'), true);
  await click(wc, `${row('asset')} .mark`);
  await pressFolder('asset/konai');
  await expectSoon('cards:none:drawings-folder', () => isListed('asset/konai/図.konai'), true);
  await sleep(500);
  await expectSoon('cards:none:stays', async () => [await right(), await js(`!!document.querySelector('#same')`)], [['README.md', 'markdown'], true]);
  await pressFolder('asset/konai');
  await click(wc, `${row('asset')} .mark`);

  // --- The name opens or closes as before, and shows the cards. The note is saved before ---
  await type('一');
  await pressFolder('pics');
  await expectSoon('cards:shown', async () => [await right(), await isListed('pics/b.png'), disk('README.md') === '# C\n\none一\n'], [['pics', 'pictures'], true, true]);
  // Not what is in a folder below, nor what is no picture. In the order of the list.
  const PICS = [['2.svg', 10], ['10.svg', 10], ['b.png', 1], ['broken.png', '表示できません'], ['c.JPG', 1]];
  await expectSoon('cards:which', cards, PICS);
  await expectSoon('cards:said', async () => [await title(), await js(`['.file-name', '.path', '.save-state', '.message'].map((s) => document.querySelector(s).textContent)`), await js(`[...document.querySelectorAll('.tree [aria-selected="true"]')].map((e) => e.dataset.path)`)],
    ['pics - cards', ['pics', 'pics', '', ''], ['pics']]);
  const over = () => js(`['.views', '.back'].map((s) => document.querySelector(s).checkVisibility())`);
  await expectSoon('cards:over', over, [false, false]);
  check('cards:keyboard:stays-in-the-list', await focused() === 'tree', await focused());
  // Nothing of a note is there to be saved, undone or searched; and pressed again, the cards stay as they are.
  await js(`document.querySelector('.card').id = 'same'; 0`);
  for (const key of ['S', 'F', '/', 'Z']) press(wc, key, ['control']);
  for (const [menu, label] of [['ファイル', '保存'], ['編集', '元に戻す'], ['編集', 'やり直す'], ['編集', '検索'], ['表示', 'ソース'], ['表示', '並べる']]) menuItem(wc, menu, label);
  await pressFolder('pics');
  await expectSoon('cards:again', async () => [await isListed('pics/b.png'), await right(), await js(`!!document.querySelector('.card#same')`), await message(), await status()], [false, ['pics', 'pictures'], true, '', '']);
  check('cards:nothing-written', disk('README.md') === '# C\n\none一\n', disk('README.md'));

  // --- By keyboard ---
  const at = async (name, wanted) => expectSoon(`cards:keys:${name}`, focused, wanted);
  await js(`document.querySelector('.tree').focus()`);
  /** Presses key until what get gives is wanted: only when the last press has been taken. */
  const pressTo = async (key, get, wanted) => {
    for (let [i, now] = [0, await get()]; i < 20 && now !== wanted; i++) {
      const before = now;
      press(wc, key);
      now = await until(get, (value) => value !== before);
    }
  };
  await pressTo('Tab', focused, 'pics/2.svg');
  await at('tab', 'pics/2.svg');
  check('cards:keys:one-stop', await js(`document.querySelectorAll('.card[tabindex="0"]').length`) === 1, 'Tab goes to several cards');
  for (const [key, to] of [['Left', '2.svg'], ['Right', '10.svg'], ['End', 'c.JPG'], ['Right', 'c.JPG'], ['Left', 'broken.png'], ['Home', '2.svg']]) {
    press(wc, key);
    await at(`${key}:${to}`, `pics/${to}`);
  }
  // A row down and up again.
  const columns = await js(`(() => { const tops = [...document.querySelectorAll('.card')].map((e) => e.offsetTop); return tops.filter((top) => top === tops[0]).length; })()`);
  press(wc, 'Down');
  await at('Down', `pics/${PICS[columns < PICS.length ? columns : 0][0]}`);
  press(wc, 'Up');
  await at('Up', 'pics/2.svg');
  press(wc, 'Home');
  press(wc, 'Right');
  await at('to-10', 'pics/10.svg');

  // --- One by itself, and back ---
  enter(wc);
  const alone = () => js(`[...document.querySelectorAll('.content .picture img')].map((img) => img.naturalWidth)`);
  await expectSoon('cards:one', async () => [await right(), await alone(), await over(), await focused(), await title()], [['pics/10.svg', 'image'], [10], [false, true], 'back', '10.svg - cards']);
  check('cards:one:name', await js(`document.querySelector('.main-top').textContent`).then((said) => said.startsWith('← 一覧へ10.svg')), await js(`document.querySelector('.main-top').textContent`));
  await shot(wc, 'cards-one-light');
  enter(wc);
  await expectSoon('cards:back', async () => [await right(), await focused(), await over()], [['pics', 'pictures'], 'pics/10.svg', [false, false]]);
  await expectSoon('cards:back:which', cards, PICS);
  await click(wc, card('pics/b.png'));
  await expectSoon('cards:press', async () => [await right(), await alone()], [['pics/b.png', 'image'], [1]]);
  await click(wc, '.back');
  await expectSoon('cards:press:back', async () => [await right(), await focused()], [['pics', 'pictures'], 'pics/b.png']);
  // The keys held down do it once.
  const hold = (modifiers) => { for (const type of ['keyDown', 'char']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter', modifiers }); };
  for (const modifiers of [[], ['isautorepeat'], ['isautorepeat']]) hold(modifiers);
  await expectSoon('cards:held', async () => [await right(), await focused()], [['pics/b.png', 'image'], 'back']);
  for (let i = 0; i < 3; i++) hold(['isautorepeat']);
  await sleep(300);
  check('cards:held:once', String(await right()) === 'pics/b.png,image', String(await right()));
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  // The same with Space, which a button takes when it is let go.
  await click(wc, '.back');
  await expectSoon('cards:held:space:from', focused, 'pics/b.png');
  const space = (type, ...modifiers) => wc.sendInputEvent({ type, keyCode: 'Space', modifiers });
  space('keyDown');
  await expectSoon('cards:held:space', async () => [await right(), await focused()], [['pics/b.png', 'image'], 'back']);
  for (let i = 0; i < 3; i++) space('keyDown', 'isautorepeat');
  space('keyUp');
  await sleep(300);
  check('cards:held:space:once', String(await right()) === 'pics/b.png,image', String(await right()));
  space('keyDown');
  space('keyUp');
  await expectSoon('cards:space:back', async () => [await right(), await focused()], [['pics', 'pictures'], 'pics/b.png']);
  await click(wc, card('pics/b.png'));
  await until(right, ([, kind]) => kind === 'image');
  // One that cannot be shown says so, and leads back too.
  await click(wc, '.back');
  await until(names, (all) => all.length === PICS.length);
  await click(wc, card('pics/broken.png'));
  await expectSoon('cards:broken', async () => [await right(), await notice(), await over()], [['pics/broken.png', 'binary'], '表示できません', [false, true]]);
  // Pressed while the picture is still being loaded, the way back is taken when it is there.
  await click(wc, '.back');
  await until(names, (all) => all.length === PICS.length);
  let load = null;
  tools.pictures.answer = async (request, real) => { if (request.url.includes('/b.png')) await new Promise((resolve) => { load = resolve; }); return real(request); };
  await click(wc, card('pics/b.png'));
  await until(over, (seen) => seen[1]);
  await click(wc, '.back');
  await until(() => load, Boolean);
  tools.pictures.answer = (request, real) => real(request);
  load();
  await expectSoon('cards:back:while-loading', async () => [await right(), await focused()], [['pics', 'pictures'], 'pics/b.png']);
  // From the list, a picture is the same page. One beside the notes has no folder in the list to go back to.
  await debug('open', 'pics/b.png');
  await expectSoon('cards:from-the-list', async () => [await alone(), await over()], [[1], [false, true]]);
  await debug('open', 'top.png');
  await expectSoon('cards:top', async () => [await alone(), await over()], [[1], [false, false]]);
  await debug('open', 'other.md');
  await expectSoon('cards:note:over', over, [true, false]);

  // --- From the list by Enter; the note cannot be saved: it stays, and goes on when it can ---
  const { write } = answers;
  answers.write = async () => { throw new Error('write on purpose'); };
  await type('二');
  await until(() => js(`document.querySelector('.tree .cursor')?.dataset.path`), (now) => now === 'other.md');
  await pressFolder('few');
  await expectSoon('cards:not-saved', async () => [await right(), await text(), await bar(), await message(), (await names()).length], [['other.md', 'markdown'], '# O\n\n二\n', 'failed', 'いまのノートを保存できません。ノートの上の帯で、どうするかを選んでください', 0]);
  await logged('cards:not-saved:logged', /write on purpose/);
  answers.write = write;
  await click(wc, '.bar button');
  await expectSoon('cards:not-saved:goes-on', async () => [await right(), await names(), disk('other.md')], [['few', 'pictures'], ['one.png'], '# O\n\n二\n']);
  await shot(wc, 'cards-few');
  await js(`document.querySelector('.tree').focus()`);
  await pressTo('Down', () => js(`document.querySelector('.tree .cursor')?.dataset.path`), 'pics');
  press(wc, 'Enter');
  await expectSoon('cards:enter', async () => [await right(), await focused()], [['pics', 'pictures'], 'tree']);

  // --- What comes close together: the last thing that was opened stays ---
  const { list } = answers;
  let held = [];
  /** The answers about dir wait until go. */
  const holdList = (dir) => { answers.list = async (e, asked) => { const entries = await list(e, asked); if (asked === dir) await new Promise((resolve) => { held.push(resolve); }); return entries; }; };
  const go = async () => { answers.list = list; for (const one of held) one(); held = []; await sleep(500); };
  await debug('open', 'README.md');
  holdList('few');
  await pressFolder('few');
  await until(() => held.length, Boolean);
  // Typed while the cards are coming.
  await type('三');
  await go();
  await expectSoon('cards:late:typed', async () => [await right(), disk('README.md') === '# C\n\none一三\n'], [['few', 'pictures'], true]);
  await debug('open', 'README.md');
  holdList('few');
  await pressFolder('few');
  await until(() => held.length, Boolean);
  await debug('open', 'other.md');
  await go();
  check('cards:late:file', String(await right()) === 'other.md,markdown', String(await right()));
  holdList('few');
  await pressFolder('few');
  await until(() => held.length, Boolean);
  await pressFolder('pics');
  await until(right, ([file]) => file === 'pics');
  await go();
  check('cards:late:folder', String(await right()) === 'pics,pictures', String(await right()));
  // A folder with no picture is not a thing that was opened.
  await debug('open', 'README.md');
  holdList('few');
  await pressFolder('few');
  await until(() => held.length, Boolean);
  await pressFolder('docs');
  await go();
  await expectSoon('cards:late:none', right, ['few', 'pictures']);
  // Deleted or renamed in the list while its cards are on their way: they do not come any more.
  for (const [folder, action] of [['going', 'delete'], ['moving', 'rename']]) {
    await debug('open', 'README.md');
    holdList(folder);
    await pressFolder(folder);
    await until(() => held.length, (count) => count === 2);
    // Only these two, the list's own and that for the cards: the list reads it again for its new name.
    answers.list = list;
    check(`cards:late:${action}:done`, await debug('treeAction', action, folder, 'moved') === null, 'it was not done');
    await go();
    check(`cards:late:${action}`, String(await right()) === 'README.md,markdown', String(await right()));
  }
  // Each kind that is a picture.
  await pressFolder('formats');
  await expectSoon('cards:formats', cards, [['x.avif', 16], ['x.bmp', 3], ['x.gif', 3], ['x.jpeg', 3], ['x.jpg', 3], ['x.png', 1], ['x.svg', 10], ['x.webp', 3]]);

  holdList('pics');
  await pressFolder('pics');
  await until(() => held.length, Boolean);
  const pick = (name) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, '..', name)] }); menuItem(wc, 'ファイル', 'フォルダを開く…'); };
  pick('cards-other');
  await expectSoon('cards:late:other-folder:opened', async () => (await debug('state')).tree, ['asset', 'other.md']);
  await go();
  await expectSoon('cards:late:other-folder', async () => [await right(), await names()], [[null, 'none'], []]);
  // From the cards of one folder to another: the same name leads to the picture there.
  await pressFolder('asset');
  await expectSoon('cards:other-folder:shown', cards, [['photo.png', 1]]);
  pick('cards');
  await expectSoon('cards:other-folder:left', async () => [await right(), await isListed('pics')], [[null, 'none'], true]);
  await pressFolder('asset');
  await until(names, (all) => all.length > 1);
  await expectSoon('cards:other-folder:own-picture', async () => (await cards()).find(([name]) => name === 'photo.png')[1], 64);

  // --- Renamed or deleted in the list, while its cards are there ---
  await pressFolder('few');
  await until(right, ([file]) => file === 'few');
  check('cards:rename', await debug('treeAction', 'rename', 'few', 'less') === null, 'it was not renamed');
  await expectSoon('cards:renamed', async () => [await right(), await cards()], [['less', 'pictures'], [['one.png', 1]]]);
  check('cards:delete', await debug('treeAction', 'delete', 'less') === null, 'it was not deleted');
  await expectSoon('cards:deleted', async () => [await right(), await names()], [[null, 'none'], []]);

  // --- To look at ---
  const [win] = tools.windows();
  const size = win.getContentSize();
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme;
    await pressFolder('looks');
    await until(cards, (all) => all.length > 5 && all.every(([, seen]) => seen !== null && seen !== false));
    await shot(wc, `cards-${theme}`);
    await js(`document.querySelector('.card').focus()`);
    press(wc, 'Right');
    await shot(wc, `cards-focus-${theme}`);
    await pressFolder('asset');
    await until(names, (all) => all.includes('図.png'));
    await shot(wc, `cards-drawings-${theme}`);
  }
  // Narrow: no card is cut off, and nothing scrolls sideways.
  win.setContentSize(480, size[1]);
  await until(() => js('innerWidth'), (width) => width === 480);
  await pressFolder('looks');
  await until(names, (all) => all.length > 5);
  await expectSoon('cards:narrow', () => js(`(() => { const e = document.querySelector('.pictures'); return [e.scrollWidth <= e.clientWidth, [...document.querySelectorAll('.card')].every((card) => card.scrollWidth <= card.clientWidth)]; })()`), [true, true]);
  await shot(wc, 'cards-narrow');
  win.setContentSize(...size);
  nativeTheme.themeSource = 'system';
};

/** What is changed outside while the cards are there, and how much is loaded. */
exports.cardsFollow = (tools) => async (debug, js, wc, logged) => {
  const { answers, check, click, expectSoon, noteTools, pictures, press, shot, sleep, until } = tools;
  const { dir, put, message } = noteTools('cards-outside', debug, js);
  const { card, cards, names, right, focused, press: pressFolder, notice } = cardTools(tools, debug, js, wc);
  const remove = (rel) => fs.rmSync(path.join(dir, rel), { recursive: true, maxRetries: 10, retryDelay: 200 });
  /** The names of the pictures that were asked for. */
  let asked = [];
  const answer = (request, real) => {
    asked.push(decodeURIComponent(new URL(request.url).pathname).split('/').at(-1));
    return real(request);
  };
  pictures.answer = answer;
  // A notice may come late, and name only the folder: Windows does so. Then all that is near is loaded again, rightly.
  await js('window.__notices = []; window.konaiNote.onChanged((paths) => window.__notices.push(...paths)); 0');
  /** Whether only these were asked for since start, or a notice of the folder came. */
  const onlyAsked = async (wanted, folder) => asked.every((name) => wanted.includes(name)) || (await js('window.__notices')).some((one) => one === '' || one === folder);
  const start = async () => { asked = []; await js('window.__notices = []; 0'); };
  const quiet = async () => { for (let before = -1; before !== asked.length;) { before = asked.length; await sleep(1000); } };
  const focus = (p) => js(`document.querySelector('${card(p)}').focus()`);

  // --- Of many, only those near what is seen are loaded ---
  await pressFolder('many');
  await until(names, (all) => all.length === 200);
  const seen = () => js(`(() => { const box = document.querySelector('.pictures').getBoundingClientRect(); return [...document.querySelectorAll('.card')].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; }).map((e) => [e.querySelector('.card-name').textContent, e.querySelector('img')?.naturalWidth ?? null]); })()`);
  const loaded = () => js(`document.querySelectorAll('.card img').length`);
  await expectSoon('cards:many:seen', async () => (await seen()).every(([, width]) => width === 1), true);
  // As Windows may tell it, late: those near are loaded once more, and no others.
  wc.send('changed', ['many']);
  await quiet();
  await shot(wc, 'cards-many');
  const first = await seen();
  check('cards:many:few-asked', asked.length >= first.length && new Set(asked).size <= 3 * first.length + 10 && new Set(asked).size < 150, `${first.length} seen, asked for: ${asked}`);
  // Through all of them: what is far again is let go.
  for (let i = 1; i <= 10; i++) { await js(`(() => { const e = document.querySelector('.pictures'); e.scrollTop = e.scrollHeight * ${i / 10}; })()`); await sleep(50); }
  await expectSoon('cards:many:end', async () => { const now = await seen(); return [now.at(-1)[0], now.every(([, width]) => width === 1)]; }, ['199.png', true]);
  await quiet();
  check('cards:many:let-go', await loaded() <= 3 * first.length + 10, `${await loaded()} loaded, ${first.length} seen`);

  // --- The place stays when cards come and go above it ---
  await focus('many/120.png');
  await js(`document.querySelector('${card('many/120.png')}').scrollIntoView({ block: 'center' })`);
  await quiet();
  const place = () => js(`Math.round(document.querySelector('${card('many/120.png')}').getBoundingClientRect().top)`);
  const before = await place();
  const height = await js(`document.querySelector('.card').offsetHeight`);
  asked = [];
  put('many/005.gif', fs.readFileSync(path.join(dir, 'many', '005.png')));
  await until(names, (all) => all.length === 201);
  await sleep(300);
  check('cards:many:added-above', Math.abs(await place() - before) <= height + 20 && await focused() === 'many/120.png', `${before} to ${await place()}, ${await focused()}`);
  check('cards:many:added-above:not-loaded', !asked.includes('005.gif'), 'it is far');
  remove('many/005.gif');
  await until(names, (all) => all.length === 200);
  await sleep(300);
  check('cards:many:removed-above', Math.abs(await place() - before) <= height + 20 && await focused() === 'many/120.png', `${before} to ${await place()}, ${await focused()}`);
  // Back from one that is gone meanwhile: to the one that comes after it, or the last one.
  for (const [gone, next] of [['120', '121'], ['199', '198']]) {
    await debug('open', `many/${gone}.png`);
    remove(`many/${gone}.png`);
    await until(notice, Boolean);
    await click(wc, '.back');
    await expectSoon(`cards:many:back-from-gone:${gone}`, async () => [await focused(), (await seen()).some(([name]) => name === `${next}.png`)], [`many/${next}.png`, true]);
  }
  // Leaving them lets all go.
  await debug('open', 'README.md');
  await expectSoon('cards:many:left', () => js(`document.querySelectorAll('.card, .content img').length`), 0);

  // --- A few: added, changed, deleted. Only the one it is about is loaded, and no other is gone for a moment ---
  await pressFolder('pics');
  await expectSoon('cards:first', cards, [['a.png', 1], ['b.png', 1], ['c.png', 1]]);
  await js(`(() => {
    window.__gaps = [];
    const look = () => {
      for (const e of document.querySelectorAll('.card')) {
        const img = e.querySelector('img');
        if (img?.complete && img.naturalWidth > 0) e.dataset.seen = 'yes';
        else if (e.dataset.seen) window.__gaps.push(e.dataset.path);
      }
      requestAnimationFrame(look);
    };
    look();
  })()`);
  await focus('pics/b.png');
  await quiet();
  await start();
  put('pics/b.png', png(20, 10));
  await expectSoon('cards:changed', cards, [['a.png', 1], ['b.png', 20], ['c.png', 1]]);
  await quiet();
  check('cards:only-the-changed', asked.includes('b.png') && await onlyAsked(['b.png'], 'pics'), asked.join());
  put('pics/aa.png', png(12, 10));
  await expectSoon('cards:added', cards, [['a.png', 1], ['aa.png', 12], ['b.png', 20], ['c.png', 1]]);
  await expectSoon('cards:focus:stays', focused, 'pics/b.png');
  // The later of two counts, also when the first is still being loaded.
  const waiting = [];
  pictures.answer = async (request, real) => {
    const response = await real(request);
    const body = Buffer.from(await response.arrayBuffer());
    if (request.url.includes('/b.png') && body.length > 24 && body.readUInt32BE(16) === 81) await new Promise((resolve) => { waiting.push(resolve); });
    return new Response(body, { status: response.status, headers: response.headers });
  };
  put('pics/b.png', png(81, 10));
  await until(() => waiting.length, Boolean);
  put('pics/b.png', png(82, 10));
  await sleep(500);
  check('cards:late-load:stays', (await cards())[2][1] === 20, String(await cards()));
  pictures.answer = answer;
  for (const one of waiting) one();
  await expectSoon('cards:late-load', async () => (await cards())[2], ['b.png', 82]);
  // Windows may tell only the folder, or nothing: all that is seen is looked at again, and nothing flickers.
  await quiet();
  for (const paths of [['pics'], [''], []]) {
    asked = [];
    await js(`document.querySelectorAll('.card').forEach((e, i) => { e.id = 'card-' + i; })`);
    wc.send('changed', paths);
    await expectSoon(`cards:notice:${JSON.stringify(paths)}`, () => [...new Set(asked)].sort(), ['a.png', 'aa.png', 'b.png', 'c.png']);
    check(`cards:notice:${JSON.stringify(paths)}:same`, await js(`document.querySelectorAll('.card[id]').length`) === 4, 'the cards are others');
  }
  // One beside or below it does not concern it.
  await quiet();
  await start();
  wc.send('changed', ['README.md', 'picsnot/a.png', 'pics/sub/a.png']);
  await sleep(500);
  check('cards:notice:others', await onlyAsked([], 'pics'), asked.join());
  // The one with the focus goes: the next one has it, or the one before.
  remove('pics/b.png');
  await expectSoon('cards:focused-goes', async () => [await names(), await focused()], [['a.png', 'aa.png', 'c.png'], 'pics/c.png']);
  remove('pics/c.png');
  await expectSoon('cards:focused-last-goes', async () => [await names(), await focused()], [['a.png', 'aa.png'], 'pics/aa.png']);
  // It breaks, and is whole again.
  put('pics/a.png', 'half');
  await expectSoon('cards:breaks', async () => (await cards())[0], ['a.png', '表示できません']);
  await js(`delete document.querySelector('.card').dataset.seen`);
  put('pics/a.png', png(14, 10));
  await expectSoon('cards:whole-again', async () => (await cards())[0], ['a.png', 14]);
  const gaps = (await js('window.__gaps')).filter((p) => p !== 'pics/a.png');
  check('cards:no-gap', gaps.length === 0, `not there for a moment: ${gaps}`);

  // --- Much changes, and loading takes longer than from one notice to the next: the cards are there all the same ---
  const slow = async (request, real) => { const response = await real(request); await sleep(400); return response; };
  /** Does work again and again until stopped. */
  const keepOn = (work) => {
    let isOn = true;
    const over = (async () => { while (isOn) { work(); await sleep(200); } })();
    return async () => { isOn = false; await over; };
  };
  await debug('open', 'README.md');
  pictures.answer = slow;
  let stop = keepOn(() => wc.send('changed', ['pics']));
  await pressFolder('pics');
  await expectSoon('cards:busy:folder', cards, [['a.png', 14], ['aa.png', 12]]);
  await stop();
  let width = 30;
  stop = keepOn(() => put('pics/a.png', png(++width, 10)));
  await until(async () => (await cards())[0][1], (now) => now > 30);
  await expectSoon('cards:busy:one', async () => (await cards())[0][1] > 30, true);
  await stop();
  await expectSoon('cards:busy:last', async () => (await cards())[0][1] === width, true);
  pictures.answer = answer;

  // --- The folder cannot be read for a while: that is not told as empty, and it is read again by itself ---
  const { list } = answers;
  const unreadable = (dir) => { answers.list = async (e, asked) => { if (asked === dir) throw new Error('list on purpose'); return list(e, asked); }; };
  await focus('pics/aa.png');
  unreadable('pics');
  put('pics/z.png', png(9, 9));
  wc.send('changed', ['pics']);
  await sleep(1500);
  await expectSoon('cards:unreadable:stay', async () => [await cards(), await notice(), await focused()], [[['a.png', width], ['aa.png', 12]], null, 'pics/aa.png']);
  await logged('cards:unreadable:logged', /list on purpose/);
  answers.list = list;
  await expectSoon('cards:unreadable:again', cards, [['a.png', width], ['aa.png', 12], ['z.png', 9]], 100);
  // Before anything was read.
  await debug('open', 'pics/aa.png');
  unreadable('pics');
  await click(wc, '.back');
  await expectSoon('cards:unreadable:none-yet', async () => [await right(), await notice(), await focused()], [['pics', 'pictures'], '読めませんでした', 'pictures']);
  await logged('cards:unreadable:none-yet:logged', /list on purpose/);
  answers.list = list;
  await expectSoon('cards:unreadable:none-yet:again', async () => [await names(), await notice(), await focused()], [['a.png', 'aa.png', 'z.png'], null, 'pics/aa.png'], 100);
  remove('pics/z.png');
  await until(names, (all) => all.length === 2);

  // --- The last one goes, and one comes again; then the whole folder ---
  for (const name of ['a.png', 'aa.png']) remove(`pics/${name}`);
  await expectSoon('cards:all-gone', async () => [await names(), await notice(), await right()], [[], GONE, ['pics', 'pictures']]);
  check('cards:all-gone:focus', await focused() === 'pictures', await focused());
  await shot(wc, 'cards-gone');
  put('pics/d.png', png(16, 10));
  await expectSoon('cards:one-again', async () => [await cards(), await notice(), await focused()], [[['d.png', 16]], null, 'pics/d.png']);
  remove('pics');
  await expectSoon('cards:folder-gone', async () => [await names(), await notice(), await message()], [[], GONE, '']);
  fs.mkdirSync(path.join(dir, 'pics'));
  put('pics/d.png', png(17, 10));
  await expectSoon('cards:folder-again', cards, [['d.png', 17]]);

  // --- One by itself follows its file, too ---
  await click(wc, card('pics/d.png'));
  const alone = () => js(`document.querySelector('.content .picture img')?.naturalWidth ?? document.querySelector('.content .notice p')?.textContent ?? null`);
  await expectSoon('cards:one', alone, 17);
  put('pics/d.png', png(18, 10));
  await expectSoon('cards:one:changed', alone, 18);
  remove('pics/d.png');
  await expectSoon('cards:one:gone', alone, 'ファイルが見つかりません');
  // The way back leads somewhere, also when nothing is left there.
  await click(wc, '.back');
  await expectSoon('cards:one:back', async () => [await right(), await notice(), await focused()], [['pics', 'pictures'], GONE, 'pictures']);

  // --- Drawings: marked, read out, and there before they have a picture ---
  const label = (p) => js(`document.querySelector('${card(p)}')?.getAttribute('aria-label') ?? null`);
  await pressFolder('asset');
  await expectSoon('cards:drawings', cards, [['bad.png', '図を読めません'], ['empty.png', 'まだ描かれていません'], ['photo.png', 1], ['図.png', 20]], TRIES);
  await expectSoon('cards:drawings:marked', () => js(`[...document.querySelectorAll('.card')].filter((e) => e.querySelector('.card-mark')).map((e) => e.dataset.path)`), ['asset/bad.png', 'asset/empty.png', 'asset/図.png']);
  await expectSoon('cards:drawings:names', async () => Promise.all(['empty', 'photo', '図'].map((name) => label(`asset/${name}.png`))), ['empty.png — 図 — まだ描かれていません', 'photo.png', '図.png — 図']);
  await click(wc, card('asset/empty.png'));
  await expectSoon('cards:drawing:one', async () => [await right(), await alone()], [['asset/empty.png', 'image'], 'まだ描かれていません']);
  put('asset/konai/empty.konai', drawing(3));
  await expectSoon('cards:drawing:one:drawn', alone, 30, TRIES);
  await click(wc, '.back');
  await expectSoon('cards:drawing:back', async () => [(await cards())[1], await focused()], [['empty.png', 30], 'asset/empty.png']);
  // From the text that it is being made straight to the picture, on its card and by itself.
  const saidOf = (selector) => js(`(() => {
    window.__said = [];
    const look = () => { const text = document.querySelector('${selector}')?.textContent ?? null; if (window.__said.at(-1) !== text) window.__said.push(text); };
    window.__saying?.disconnect();
    window.__saying = new MutationObserver(look);
    window.__saying.observe(document.querySelector('.content'), { childList: true, subtree: true });
  })()`);
  await saidOf(`${card('asset/made.png')} .card-said`);
  put('asset/konai/made.konai', drawing(4));
  await expectSoon('cards:drawing:made', async () => (await cards()).find(([name]) => name === 'made.png'), ['made.png', 40], TRIES);
  const said = () => js('window.__said.filter((text) => text !== null)');
  check('cards:drawing:made:said', String(await said()) === '絵を作っています…', String(await said()));
  await debug('open', 'asset/soon.png');
  await expectSoon('cards:drawing:alone:not-there', alone, 'ファイルが見つかりません');
  await saidOf('.content .notice p');
  put('asset/konai/soon.konai', drawing(5));
  await expectSoon('cards:drawing:alone:made', alone, 50, TRIES);
  check('cards:drawing:alone:made:said', !(await said()).includes('絵がまだありません'), String(await said()));
  await js('window.__saying.disconnect()');
  for (const name of ['made', 'soon']) for (const rel of [`asset/konai/${name}.konai`, `asset/${name}.png`]) remove(rel);
  await click(wc, '.back');
  await until(names, (all) => all.length === 4, TRIES);
  process.env.FAKE_DRAW = 'renderFails';
  put('asset/konai/new.konai', drawing(1));
  await expectSoon('cards:drawing:new', async () => [(await cards())[2], await message()], [['new.png', '絵がまだありません'], FAILED], TRIES);
  process.env.FAKE_DRAW = 'new';

  // --- Its menu ---
  const menu = () => js(`[...document.querySelectorAll('.context-menu .label')].map((e) => e.textContent)`);
  const redraw = async (name, p) => {
    await click(wc, card(p), 'right');
    await expectSoon(`cards:${name}:menu`, menu, ['絵を作り直す']);
    await click(wc, '.context-menu button');
  };
  await redraw('redraw', 'asset/new.png');
  await expectSoon('cards:redraw', async () => [(await cards())[2], await message(), await focused()], [['new.png', 10], '', 'asset/new.png'], TRIES);
  await click(wc, card('asset/photo.png'), 'right');
  await sleep(300);
  check('cards:menu:ordinary', (await menu()).length === 0, String(await menu()));
  press(wc, 'F10', ['shift']);
  await sleep(300);
  check('cards:menu:ordinary:keys', (await menu()).length === 0, String(await menu()));
  await focus('asset/図.png');
  press(wc, 'F10', ['shift']);
  await expectSoon('cards:menu:keys', menu, ['絵を作り直す']);
  press(wc, 'Escape');
  await expectSoon('cards:menu:closed', async () => [await menu(), await focused()], [[], 'asset/図.png']);
  // How it went is told; but not when the cards are gone by then, or the drawing is.
  const { redraw: real } = answers;
  let end = null;
  answers.redraw = () => new Promise((resolve) => { end = resolve; });
  for (const [name, leave, said] of [
    ['stays', () => {}, FAILED],
    ['drawing-gone', async () => { remove('asset/konai/new.konai'); remove('asset/new.png'); await until(names, (all) => !all.includes('new.png'), TRIES); }, ''],
    ['one', async () => { await click(wc, card('asset/photo.png')); await until(right, ([file]) => file === 'asset/photo.png'); }, ''],
  ]) {
    end = null;
    await redraw(`redraw:${name}`, name === 'one' ? 'asset/図.png' : 'asset/new.png');
    await until(() => end, Boolean);
    await leave();
    end('failed');
    await sleep(300);
    await expectSoon(`cards:redraw:${name}`, message, said);
  }
  answers.redraw = real;
};
