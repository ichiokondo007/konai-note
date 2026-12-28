// The step daily, the last start: find in a file that is no note, outside pictures by key, and the block menu from
// Japanese input. See main.cjs.
const { BrowserWindow } = require('electron');
const fs = require('node:fs');

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.daily = ({ answers, check, click, expectSoon, language, menuItem, noteTools, press, shot, sleep, typingTools, until }) => async (debug, js, wc) => {
  const win = BrowserWindow.fromWebContents(wc);
  const tools = { ...noteTools('daily', debug, js), ...typingTools(js, wc) };
  const keys = async (...names) => { for (const name of names) { press(wc, name); await sleep(100); } };

  // --- Find in a file that is only shown ---
  const find = () => js(`(() => { const b = document.querySelector('.find-bar'); return b && [b.querySelector('input').value, b.querySelector('.count').textContent, CSS.highlights.size, document.activeElement === b.querySelector('input')]; })()`);
  await debug('open', 'long.ts');
  await js(`document.querySelector('.content pre').focus()`);
  press(wc, 'F', ['control']);
  await expectSoon('daily:find:open', find, ['', '', 0, true]);
  await wc.insertText('value');
  await expectSoon('daily:find:typed', find, ['value', '1 / 201', 2, true]);
  await shot(wc, 'light-text-find');
  /** The text of the current match, and whether it is on the screen, not under the bar. */
  const current = () => js(`(() => {
    const [range] = CSS.highlights.get('find-current') ?? [];
    if (!range) return null;
    const [r, box, bar] = ['', '.text-scroll', '.find-bar'].map((of) => (of ? document.querySelector(of) : range).getBoundingClientRect());
    return [range.toString(), r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right && (r.top >= bar.bottom || r.right <= bar.left)];
  })()`);
  press(wc, 'Enter');
  await expectSoon('daily:find:next', find, ['value', '2 / 201', 2, true]);
  press(wc, 'Enter', ['shift']);
  press(wc, 'Enter', ['shift']);
  await expectSoon('daily:find:before', async () => [...await find(), await current()], ['value', '201 / 201', 2, true, ['Value', true]]);
  // The first line, in a window where the bar is as wide as the text.
  const size = win.getSize();
  win.setSize(640, size[1]);
  await until(() => js('innerWidth'), (width) => width === 640);
  press(wc, 'Enter');
  await expectSoon('daily:find:narrow', async () => [(await find())[1], await current()], ['1 / 201', ['value', true]]);
  win.setSize(...size);
  await until(() => js('innerWidth'), (width) => width !== 640);
  // At the far end of a long line.
  await js(`(() => { const i = document.querySelector('.find-bar input'); i.select(); })()`);
  await wc.insertText('farthest');
  await expectSoon('daily:find:far-right', async () => [(await find())[1], await current()], ['1 / 1', ['farthest', true]]);
  await wc.insertText('x');
  await expectSoon('daily:find:none', find, ['farthestx', '0 / 0', 0, true]);
  await keys('Escape');
  await expectSoon('daily:find:closed', async () => [await find(), await js(`[CSS.highlights.size, document.activeElement.className]`)], [null, [0, 'text']]);
  menuItem(wc, language.edit, language.find);
  await expectSoon('daily:find:menu', async () => (await find())?.[3], true);
  // Another language, and another file.
  await click(wc, '.settings-bar .lang [aria-pressed="false"]');
  await expectSoon('daily:find:english', () => js(`document.querySelector('.find-bar input').placeholder`), 'Find');
  await click(wc, '.settings-bar .lang [aria-pressed="false"]');
  await expectSoon('daily:find:japanese', () => js(`document.querySelector('.find-bar input').placeholder`), '検索');
  await wc.insertText('value');
  await until(find, (now) => now?.[2] === 2);
  await debug('open', 'note.md');
  await expectSoon('daily:find:gone', async () => [await find(), await js(`CSS.highlights.size`)], [null, 0]);
  check('daily:find:not-written', fs.readFileSync(`${tools.dir}/long.ts`, 'utf8').startsWith('const value0'), 'the file is another one');
  await blockMenu({ debug, js, wc, tools, keys, ...{ check, expectSoon, press, shot, sleep, until } });
  await pictures({ answers, debug, js, wc, tools, keys, ...{ check, expectSoon, press, shot, sleep, until } });
  // One as large as is opened, with a letter that is everywhere in it.
  await debug('open', 'large.txt');
  press(wc, 'F', ['control']);
  await until(find, Boolean);
  await wc.insertText('a');
  await expectSoon('daily:find:large', find, ['a', '1 / 600000', 2, true], 200);
  press(wc, 'Enter', ['shift']);
  await expectSoon('daily:find:large:before', async () => [(await find())[1], await current()], ['600000 / 600000', ['a', true]], 200);
  await keys('Escape');
  if (process.env.KONAI_NOTE_SHOTS) await looks({ debug, js, wc, win, tools, keys, ...{ click, press, shot, sleep, until } });
};

/** Pictures of what is checked above, in both themes and languages, in a window of the usual width and a narrow one. */
async function looks({ debug, js, wc, win, tools, keys, click, press, shot, sleep, until }) {
  const size = win.getSize();
  tools.put('looks.md', 'before\n\n![one](https://one.test/e.png)\n\n文の![two](https://two.test/f.png)中\n');
  for (const [name, theme, lang] of [['light-en', 'light', 'en'], ['dark-en', 'dark', 'en'], ['dark-ja', 'dark', 'ja']]) {
    await until(async () => { await click(wc, '.settings-bar .theme'); await sleep(200); return js(`document.querySelector('.settings-bar .theme').textContent`); }, (now) => ({ light: ['Light', '明るい'], dark: ['Dark', '暗い'] })[theme].includes(now), 6);
    if (await js('document.documentElement.lang') !== lang) await click(wc, '.settings-bar .lang [aria-pressed="false"]');
    for (const [width, wide] of [[size[0], ''], [640, '-narrow']]) {
      win.setSize(width, size[1]);
      await debug('open', 'long.ts');
      press(wc, 'F', ['control']);
      await until(() => js(`!!document.querySelector('.find-bar input')`), Boolean);
      await wc.insertText('value');
      await sleep(300);
      await shot(wc, `${name}-text-find${wide}`);
      await keys('Escape');
      await debug('open', 'looks.md');
      await tools.select('p');
      await keys('Down');
      await sleep(300);
      await shot(wc, `${name}-picture${wide}`);
      await debug('setView', 'split');
      await js(`document.querySelector('.source .cm-content').focus()`);
      await sleep(800);
      await keys('Escape', 'Tab');
      await shot(wc, `${name}-picture-split${wide}`);
      await js(`document.querySelector('.side-edge').focus()`);
      await keys('Right', 'Left');
      await shot(wc, `${name}-edge${wide}`);
      await debug('setView', 'preview');
    }
  }
  win.setSize(...size);
}

/** The block menu from Japanese input, with real conversions. */
async function blockMenu({ debug, js, wc, tools, keys, check, expectSoon, press, shot, sleep, until }) {
  const { disk, put, text, dirty, select, typeKeys, paragraphs } = tools;
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  const convert = (text) => wc.debugger.sendCommand('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  /** As a person does: the word stands there for a while, and is confirmed as it is. */
  const confirm = async (text) => { await sleep(700); await wc.debugger.sendCommand('Input.insertText', { text }); };
  const enter = () => { for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' }); };
  const items = () => js(`[...document.querySelectorAll('.milkdown-slash-menu[data-show="true"] .menu-group li')].map((li) => li.textContent.trim())`);
  const line = () => js(`getSelection().anchorNode?.parentElement?.closest('p, h1, h2, h3, pre, .cm-line')?.textContent ?? ''`);
  const empty = async (name, body = '') => {
    put(name, body);
    await debug('open', name);
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    await sleep(200);
  };
  /** The menu does not come: it would within 20 ms. */
  const noMenu = async (name) => {
    await sleep(400);
    check(`daily:menu:${name}`, (await items()).length === 0, String(await items()));
  };
  /** How many there are in all. */
  const ITEMS = 16;
  const HEADINGS = [1, 2, 3, 4, 5, 6].map((n) => `見出し ${n}`);

  await empty('menu.md');
  await convert('／');
  await noMenu('in-the-conversion');
  await confirm('／');
  await expectSoon('daily:menu:opens', async () => (await items()).length, ITEMS);
  // The word for it, in a conversion of its own. The keys of that are not the menu's.
  await convert('みだし');
  await expectSoon('daily:menu:word:converting', line, '／みだし');
  const press229 = (key) => js(`document.querySelector('.content .ProseMirror').dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }))`);
  for (const key of ['ArrowDown', 'Enter', 'Escape']) await press229(key);
  await sleep(200);
  check('daily:menu:word:keys', await line() === '／みだし' && (await items()).length === ITEMS, JSON.stringify([await line(), await items()]));
  await convert('見出し');
  await confirm('見出し');
  await expectSoon('daily:menu:filtered', items, HEADINGS);
  await shot(wc, 'light-menu');
  // What is written meanwhile is what was typed.
  await expectSoon('daily:menu:written', () => disk('menu.md'), '／見出し\n');
  press(wc, 'Down');
  await until(() => js(`document.querySelector('.milkdown-slash-menu li.hover')?.textContent.trim()`), (one) => one === HEADINGS[1]);
  enter();
  await expectSoon('daily:menu:chosen', async () => [(await items()).length, await js(`document.querySelector('.content .ProseMirror h2')?.textContent`)], [0, '']);
  await typeKeys('t');
  await expectSoon('daily:menu:chosen:written', () => disk('menu.md'), '## t\n');
  // Back, step by step: the letter, the heading, the word, and there is what was there.
  const steps = [];
  for (let i = 0; i < 6 && await text() !== ''; i++) {
    press(wc, 'Z', ['control']);
    await sleep(200);
    steps.push(await text());
  }
  check('daily:menu:undo', steps.at(-1) === '' && steps.every((step) => ['##\n', '## \n', '', '／見出し\n', '／\n', '見出し\n'].includes(step)), JSON.stringify(steps));
  await expectSoon('daily:menu:undo:written', async () => [disk('menu.md'), await dirty()], ['', false]);
  await keys('Escape');

  // Esc leaves what was typed, and the menu does not come again for it.
  await empty('menu-esc.md');
  await convert('／');
  await confirm('／');
  await until(items, (all) => all.length === ITEMS);
  await convert('表');
  await confirm('表');
  await expectSoon('daily:menu:table', items, ['表']);
  await keys('Escape');
  await expectSoon('daily:menu:esc', async () => [(await items()).length, await paragraphs(), disk('menu-esc.md')], [0, ['／表'], '／表\n']);
  // A word that no item has.
  await empty('menu-word.md');
  await convert('／');
  await confirm('／');
  await until(items, (all) => all.length === ITEMS);
  await convert('または');
  await confirm('または');
  await expectSoon('daily:menu:no-item', async () => [(await items()).length, disk('menu-word.md')], [0, '／または\n']);
  // Enter is for the note then, however soon it comes after the word is confirmed.
  for (const slash of ['/', '／']) {
    for (const pause of [0, 30, 700]) {
      const name = `menu-name-${slash === '/' ? 'half' : 'full'}-${pause}`;
      await empty(`${name}.md`);
      if (slash === '/') await typeKeys('/');
      else { await convert('／'); await confirm('／'); }
      await until(items, (all) => all.length === ITEMS);
      await convert('たなかさん');
      await sleep(300);
      await convert('田中さん');
      await confirm('田中さん');
      if (pause > 0) await sleep(pause);
      enter();
      await typeKeys('x');
      await expectSoon(`daily:${name.replace('-', ':')}`, async () => [disk(`${name}.md`), (await items()).length], [`${slash}田中さん\n\nx\n`, 0]);
    }
  }
  // A number of either width, and no space before it. The menu is at the cursor, which is not where the space would put it.
  await empty('menu-number.md');
  await convert('／');
  await confirm('／');
  await until(items, (all) => all.length === ITEMS);
  await convert('見出し１');
  await confirm('見出し１');
  await expectSoon('daily:menu:number', items, ['見出し 1']);
  await expectSoon('daily:menu:number:place', () => js(`(() => { const [menu, line] = ['.milkdown-slash-menu', '.content .ProseMirror p'].map((of) => document.querySelector(of).getBoundingClientRect()); const range = document.createRange(); range.selectNodeContents(document.querySelector('.content .ProseMirror p')); return Math.abs(menu.left - range.getBoundingClientRect().right) < 4 && menu.top > line.top; })()`), true);
  enter();
  await expectSoon('daily:menu:number:chosen', () => js(`document.querySelector('.content .ProseMirror h1')?.textContent`), '');
  // The cursor only comes to such a line: the menu is for what is typed.
  for (const [i, line] of ['／表', '/表'].entries()) {
    await empty(`menu-there-${i}.md`, `${line}\n\nend\n`);
    await select('p');
    await keys('End');
    await noMenu(`cursor:${i}`);
    await keys('Backspace');
    await expectSoon(`daily:menu:cursor:${i}:typed`, async () => (await items()).length, ITEMS);
    await keys('Escape');
  }
  // Not after other text, not in code, and with the ordinary one as before.
  await empty('menu-middle.md');
  await convert('語／');
  await confirm('語／');
  await noMenu('after-text');
  await empty('menu-code.md', '```\n\n```\n');
  await until(() => js(`!!document.querySelector('.content .cm-content')`), Boolean);
  await js(`document.querySelector('.content .cm-content').focus()`);
  await convert('／');
  await confirm('／');
  await expectSoon('daily:menu:code:typed', () => disk('menu-code.md'), '```\n／\n```\n');
  await noMenu('code');
  await empty('menu-half.md');
  await typeKeys('/');
  await convert('引用');
  await confirm('引用');
  await expectSoon('daily:menu:half', items, ['引用']);
  await keys('Escape');
}

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** Outside pictures by key: selected in the text and loaded by Enter, and in the read-only side by Tab. */
async function pictures({ answers, debug, js, wc, tools, keys, check, expectSoon, press, shot, sleep, until }) {
  const { disk, put, text, dirty, select, typeKeys } = tools;
  const { fetchImage } = answers;
  const asked = [];
  let letGo = () => {};
  let answer = async () => ({ bytes: new Uint8Array(PIXEL), type: 'image/png' });
  answers.fetchImage = async (_e, url) => { asked.push(url); return answer(); };
  const written = 'before\n\n![one](https://one.test/e.png)\n\n文の![two](https://two.test/f.png)中\n\nend\n';
  put('pictures.md', written);
  await debug('open', 'pictures.md');
  /** For each picture: what it is called, whether Tab goes to it, and whether it is there. */
  const IMG = '.content .ProseMirror img[data-type="image-block"], .content .ProseMirror img.image-inline';
  const all = () => js(`[...document.querySelectorAll('${IMG}')].map((img) => [img.getAttribute('role'), img.getAttribute('aria-label'), img.getAttribute('tabindex'), img.src.startsWith('blob:')])`);
  const OUTSIDE = (alt, tab = null) => ['button', `${alt} — 外部の画像（押すか Enter で読み込む） — ${alt}.test`, tab, false];
  const THERE = (tab = null) => [null, null, tab, true];
  await expectSoon('daily:pictures:named', all, [OUTSIDE('one'), OUTSIDE('two')]);
  const selected = () => js(`[...document.querySelectorAll('.content .ProseMirror .selected')].map((e) => e.className.split(' ')[0])`);
  await select('p');
  press(wc, 'Down');
  await expectSoon('daily:pictures:selected', selected, ['milkdown-image-block']);
  await shot(wc, 'light-picture-selected');
  // The key is held until the picture is there: nothing else comes of it.
  answer = () => new Promise((resolve) => { letGo = () => resolve({ bytes: new Uint8Array(PIXEL), type: 'image/png' }); });
  const down = (isAutoRepeat) => { wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter', modifiers: isAutoRepeat ? ['isautorepeat'] : [] }); wc.sendInputEvent({ type: 'char', keyCode: '\r' }); };
  down(false);
  down(true);
  await until(() => asked.length, Boolean);
  letGo();
  await expectSoon('daily:pictures:loaded', all, [THERE(), OUTSIDE('two')]);
  down(true);
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  await sleep(200);
  check('daily:pictures:held', asked.join() === 'https://one.test/e.png' && await text() === written && !await dirty() && (await selected()).length === 1, JSON.stringify([asked, await text()]));
  // On with the arrow keys, over the one in the line, which does not come at first.
  answer = async () => null;
  await keys('Down', 'Home', 'Right', 'Right', 'Right');
  await expectSoon('daily:pictures:inline', selected, ['milkdown-image-inline']);
  await shot(wc, 'light-picture-inline');
  await keys('Enter');
  await expectSoon('daily:pictures:failed', async () => (await all())[1], ['button', 'two — 読み込めませんでした（押すか Enter でもう一度） — two.test', null, false]);
  answer = async () => ({ bytes: new Uint8Array(PIXEL), type: 'image/png' });
  await keys('Enter');
  await expectSoon('daily:pictures:again', async () => [await all(), await selected()], [[THERE(), THERE()], []]);
  check('daily:pictures:not-changed', await text() === written && !await dirty(), await text());
  // What is typed next comes behind the picture, not in its place.
  await typeKeys('x');
  await expectSoon('daily:pictures:typed', () => disk('pictures.md'), written.replace('中', 'x中'));
  // On one that is there, Enter is the key it was.
  await select('p');
  press(wc, 'Down');
  await expectSoon('daily:pictures:there:selected', selected, ['milkdown-image-block']);
  const paragraphs = () => js(`document.querySelectorAll('.content .ProseMirror > p').length`);
  const before = await paragraphs();
  down(false);
  wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
  await expectSoon('daily:pictures:there:enter', paragraphs, before + 1);
  // Bold ends before a picture: → goes out of it first, and what is typed there is not bold.
  put('pictures-bold.md', '**太**![two](https://two.test/f.png)中\n');
  await debug('open', 'pictures-bold.md');
  await select('p');
  await keys('Home', 'Right', 'Right');
  await expectSoon('daily:pictures:bold', selected, []);
  await typeKeys('y');
  await expectSoon('daily:pictures:bold:typed', () => disk('pictures-bold.md'), '**太**y![two](https://two.test/f.png)中\n');
  await keys('Right');
  await expectSoon('daily:pictures:bold:next', selected, ['milkdown-image-inline']);

  // --- Side by side: the right side takes no text, and Tab goes to its pictures ---
  put('pictures.md', written);
  await debug('open', 'note.md');
  await debug('open', 'pictures.md');
  await debug('setView', 'split');
  await expectSoon('daily:pictures:split', all, [OUTSIDE('one', '0'), OUTSIDE('two', '0')]);
  await js(`document.querySelector('.source .cm-content').focus()`);
  const on = () => js(`document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName`);
  await keys('Escape', 'Tab');
  await expectSoon('daily:pictures:split:tab', on, OUTSIDE('one')[1]);
  await shot(wc, 'light-picture-split');
  await keys('Enter');
  await expectSoon('daily:pictures:split:enter', async () => [await all(), await on()], [[THERE('-1'), OUTSIDE('two', '0')], 'IMG']);
  await keys('Tab');
  await expectSoon('daily:pictures:split:tab:next', on, OUTSIDE('two')[1]);
  await keys('Space');
  await expectSoon('daily:pictures:split:space', async () => (await all())[1], THERE('-1'));
  check('daily:pictures:split:not-changed', await text() === written && !await dirty(), await text());
  await debug('setView', 'preview');
  answers.fetchImage = fetchImage;
}
