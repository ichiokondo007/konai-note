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
