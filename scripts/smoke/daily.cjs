// The step daily, the last start: find in a file that is no note, outside pictures by key, and the block menu from
// Japanese input. See main.cjs.
const { BrowserWindow } = require('electron');
const fs = require('node:fs');

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.daily = ({ check, click, expectSoon, language, menuItem, noteTools, press, shot, sleep, typingTools, until }) => async (debug, js, wc) => {
  const win = BrowserWindow.fromWebContents(wc);
  const tools = { ...noteTools('daily', debug, js), ...typingTools(js, wc) };
  const keys = async (...names) => { for (const name of names) { press(wc, name); await sleep(100); } };
  const theme = (wanted) => until(async () => { await click(wc, '.settings-bar .theme'); await sleep(200); return js(`document.documentElement.dataset.theme + document.querySelector('.settings-bar .theme').textContent`); }, (now) => now === wanted, 4);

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
    const [r, box] = [range.getBoundingClientRect(), document.querySelector('.text-scroll').getBoundingClientRect()];
    return [range.toString(), r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right];
  })()`);
  press(wc, 'Enter');
  await expectSoon('daily:find:next', find, ['value', '2 / 201', 2, true]);
  press(wc, 'Enter', ['shift']);
  press(wc, 'Enter', ['shift']);
  await expectSoon('daily:find:before', async () => [...await find(), await current()], ['value', '201 / 201', 2, true, ['Value', true]]);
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
  // One as large as is opened, with a letter that is everywhere in it.
  await debug('open', 'large.txt');
  press(wc, 'F', ['control']);
  await until(find, Boolean);
  await wc.insertText('a');
  await expectSoon('daily:find:large', find, ['a', '1 / 600000', 2, true], 200);
  press(wc, 'Enter', ['shift']);
  await expectSoon('daily:find:large:before', async () => [(await find())[1], await current()], ['600000 / 600000', ['a', true]], 200);
  await keys('Escape');
};

/** The block menu from Japanese input, with real conversions. */
async function blockMenu({ debug, js, wc, tools, keys, check, expectSoon, press, shot, sleep, until }) {
  const { disk, put, text, dirty, typeKeys, paragraphs } = tools;
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  const convert = (text) => wc.debugger.sendCommand('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  const confirm = (text) => wc.debugger.sendCommand('Input.insertText', { text });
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
  const HEADINGS = [1, 2, 3, 4, 5, 6].map((n) => `見出し ${n}`);

  await empty('menu.md');
  await convert('／');
  await noMenu('in-the-conversion');
  await confirm('／');
  await expectSoon('daily:menu:opens', async () => (await items()).length, 15);
  // The word for it, in a conversion of its own. The keys of that are not the menu's.
  await convert('みだし');
  await expectSoon('daily:menu:word:converting', line, '／みだし');
  const press229 = (key) => js(`document.querySelector('.content .ProseMirror').dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', keyCode: 229, isComposing: true, bubbles: true, cancelable: true }))`);
  for (const key of ['ArrowDown', 'Enter', 'Escape']) await press229(key);
  await sleep(200);
  check('daily:menu:word:keys', await line() === '／みだし' && (await items()).length === 15, JSON.stringify([await line(), await items()]));
  await convert('見出し');
  await confirm('見出し');
  await expectSoon('daily:menu:filtered', items, HEADINGS);
  await shot(wc, 'light-menu');
  // What is written meanwhile is what was typed.
  await expectSoon('daily:menu:written', () => disk('menu.md'), '／見出し\n');
  press(wc, 'Down');
  await until(() => js(`document.querySelector('.milkdown-slash-menu li.hover')?.textContent.trim()`), (one) => one === HEADINGS[1]);
  for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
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
  await until(items, (all) => all.length === 15);
  await convert('表');
  await confirm('表');
  await expectSoon('daily:menu:table', items, ['表']);
  await keys('Escape');
  await expectSoon('daily:menu:esc', async () => [(await items()).length, await paragraphs(), disk('menu-esc.md')], [0, ['／表'], '／表\n']);
  // A word that no item has.
  await empty('menu-word.md');
  await convert('／');
  await confirm('／');
  await until(items, (all) => all.length === 15);
  await convert('または');
  await confirm('または');
  await expectSoon('daily:menu:no-item', async () => [(await items()).length, disk('menu-word.md')], [0, '／または\n']);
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
