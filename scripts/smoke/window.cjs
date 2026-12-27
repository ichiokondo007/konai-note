// The step daily, the first starts: the window's place and title, and the width of the file list. See main.cjs.
const { BrowserWindow, screen } = require('electron');
const fsPromises = require('node:fs/promises');
const fs = require('node:fs');
const path = require('node:path');

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.windowChecks = ({ check, click, dialog, expectSoon, kept, menuItem, press, settingsWritten, shot, sleep, until, windowGone }) => {
  const dir = path.join(process.env.KONAI_NOTE_TEMP, 'daily');
  /** As it is kept. */
  const placeOf = (win) => ({ ...win.getNormalBounds(), maximized: win.isMaximized() });
  /** A place on the screen that is used last: the second one, where there is one. */
  const wanted = () => {
    const { x, y } = screen.getAllDisplays().at(-1).workArea;
    return { x: x + 40, y: y + 30, width: 760, height: 540 };
  };

  async function first(debug, js, wc) {
    const win = BrowserWindow.fromWebContents(wc);
    const { workArea } = screen.getPrimaryDisplay();
    const [width, height] = win.getSize();
    check('daily:window:first', width === Math.min(1280, workArea.width) && height === Math.min(800, workArea.height), JSON.stringify([width, height, workArea]));

    // --- The title ---
    const title = () => win.getTitle();
    await expectSoon('daily:title:folder', title, 'daily');
    await debug('open', 'docs/api.md');
    await expectSoon('daily:title:note', title, 'api.md - daily');
    await debug('treeAction', 'rename', 'docs/api.md', 'web.md');
    await expectSoon('daily:title:renamed', title, 'web.md - daily');
    await debug('treeAction', 'rename', 'docs', 'docs2');
    await debug('open', 'x.ts');
    await expectSoon('daily:title:file', title, 'x.ts - daily');
    await debug('treeAction', 'delete', 'x.ts');
    await expectSoon('daily:title:deleted', title, 'daily');
    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(dir, 'one\ntwo\u202E.md'), '');
      await debug('open', 'one\ntwo\u202E.md');
      await expectSoon('daily:title:unseen', title, 'one<U+000A>two<U+202E>.md - daily');
    }
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, '..', 'daily-other')] });
    menuItem(wc, 'ファイル', 'フォルダを開く…');
    await expectSoon('daily:title:other-folder', title, 'daily-other');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    menuItem(wc, 'ファイル', 'フォルダを開く…');
    await expectSoon('daily:title:back', title, 'daily');
    await js(`document.title = 'from the page'; 0`);
    await sleep(300);
    check('daily:title:not-the-page', title() === 'daily', title());

    await edge(debug, js, wc, win);

    // --- The place: written when a drag is over, and at closing ---
    // All that was changed until now is written.
    await expectSoon('daily:window:settled', () => [kept().window, kept().sidebar], [placeOf(win), true]);
    const { rename } = fsPromises;
    let writes = 0;
    fsPromises.rename = (from, to) => { if (path.basename(to) === 'settings.json') writes++; return rename(from, to); };
    const at = wanted();
    for (let i = 30; i >= 0; i--) {
      win.setBounds({ ...at, x: at.x + i });
      await sleep(20);
    }
    await expectSoon('daily:window:moved', () => kept().window, { ...at, maximized: false });
    check('daily:window:moved:once', writes <= 2, `${writes} writes`);
    // What the page sends does not count.
    await js(`konaiNote.settings().then((all) => konaiNote.saveSettings({ ...all, window: { x: 1, y: 1, width: 999, height: 999, maximized: true } }))`);
    check('daily:window:not-the-page', JSON.stringify(kept().window) === JSON.stringify({ ...at, maximized: false }), JSON.stringify(kept().window));
    win.setBounds({ ...at, width: at.width + 20 });
    win.close();
    await windowGone('daily:window:close');
    check('daily:window:close:kept', kept().window.width === at.width + 20, JSON.stringify(kept().window));
  }

  /** The edge between the list and the note. */
  async function edge(debug, js, wc, win) {
    await debug('open', 'note.md');
    const EDGE = '.side-edge';
    /** What the edge says, and the width there is. */
    const now = () => js(`(() => { const e = document.querySelector('${EDGE}'); return [document.querySelector('.side').getBoundingClientRect().width, Number(e.getAttribute('aria-valuenow'))]; })()`);
    const is = (name, width) => expectSoon(`daily:edge:${name}`, now, [width, width]);
    await is('first', 250);
    check('daily:edge:named', await js(`(() => { const e = document.querySelector('${EDGE}'); return e.getAttribute('role') === 'separator' && e.getAttribute('aria-orientation') === 'vertical' && !!document.getElementById(e.getAttribute('aria-controls')) && e.getAttribute('aria-label') === '左の一覧の幅' && e.getAttribute('aria-valuemin') === '160' && e.tabIndex === 0; })()`), 'it is no separator with a name and values');
    // Dragged: at once, kept only when it is over, and the note is the same one, with the keyboard in it.
    await js(`document.querySelector('.content .ProseMirror').focus(); document.querySelector('.content .ProseMirror').id = 'same-note'; 0`);
    const { x, y } = await js(`(() => { const r = document.querySelector('${EDGE}').getBoundingClientRect(); return { x: Math.round(r.x + 2), y: 200 }; })()`);
    const mouse = (type, by, more = {}) => wc.sendInputEvent({ type, x: x + by, y, button: 'left', clickCount: 1, ...more });
    mouse('mouseMove', 0);
    mouse('mouseDown', 0);
    for (const by of [20, 60, 100]) {
      mouse('mouseMove', by, { modifiers: ['leftButtonDown'] });
      await is(`drag:${by}`, 250 + by);
    }
    check('daily:edge:drag:not-kept-yet', kept().sideWidth === 250, String(kept().sideWidth));
    check('daily:edge:drag:quiet', await js(`!document.querySelector('.milkdown-block-handle[data-show="true"]')`), 'the handle of a block is shown');
    await shot(wc, 'light-edge');
    mouse('mouseUp', 100);
    await expectSoon('daily:edge:drag:kept', () => kept().sideWidth, 350);
    check('daily:edge:drag:note', await js(`document.activeElement.id === 'same-note'`), 'the note has lost the keyboard, or is another one');
    mouse('mouseMove', -100);
    await is('drag:over', 350);
    // Two presses: the usual width.
    for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) mouse(type, 100, { clickCount });
    await is('double', 250);
    await expectSoon('daily:edge:double:kept', () => kept().sideWidth, 250);

    // By key.
    await js(`document.querySelector('${EDGE}').focus()`);
    press(wc, 'Right');
    await is('key:right', 266);
    press(wc, 'Left');
    press(wc, 'Left');
    await is('key:left', 234);
    press(wc, 'Home');
    await is('key:home', 160);
    press(wc, 'Left');
    await is('key:least', 160);
    press(wc, 'End');
    await is('key:end', Math.min(600, await js('innerWidth') - 380));
    await expectSoon('daily:edge:key:kept', async () => kept().sideWidth === (await now())[0], true);
    press(wc, 'Enter');
    await is('key:usual', 250);

    // A narrow window: the text keeps its room, and what was chosen comes back with the room for it.
    press(wc, 'End');
    await until(now, ([width]) => width !== 250);
    const [wide] = await now();
    const size = win.getSize();
    win.setSize(640, 480);
    await expectSoon('daily:edge:narrow', async () => [...await now(), await js(`document.querySelector('${EDGE}').getAttribute('aria-valuemax')`), await js(`document.querySelector('.main').getBoundingClientRect().width >= 380 && document.querySelector('.main-top').scrollWidth <= document.querySelector('.main-top').clientWidth`)],
      [await js('innerWidth') - 380, await js('innerWidth') - 380, String(await js('innerWidth') - 380), true]);
    await shot(wc, 'light-narrow');
    press(wc, 'Right');
    await sleep(200);
    await settingsWritten();
    check('daily:edge:narrow:not-chosen', kept().sideWidth === wide, String(kept().sideWidth));
    win.setSize(...size);
    await is('wide-again', wide);
    // Hidden with the list.
    press(wc, 'L', ['control', 'shift']);
    await expectSoon('daily:edge:hidden', () => js(`[document.querySelector('.side').getBoundingClientRect().width, document.querySelector('${EDGE}').checkVisibility()]`), [0, false]);
    press(wc, 'L', ['control', 'shift']);
    await is('shown-again', wide);
  }

  /** As it was left, on the same screen; and maximized, which keeps the place it goes back to. */
  async function again(debug, js, wc) {
    const win = BrowserWindow.fromWebContents(wc);
    const at = wanted();
    await expectSoon('daily:window:again', () => placeOf(win), { ...at, width: at.width + 20, maximized: false });
    await expectSoon('daily:edge:again', () => js(`document.querySelector('.side').getBoundingClientRect().width`), Math.min(kept().sideWidth, await js('innerWidth') - 380));
    win.maximize();
    await expectSoon('daily:window:maximized', () => kept().window, { ...at, width: at.width + 20, maximized: true });
    win.close();
    await windowGone('daily:window:maximized:close');
    check('daily:window:maximized:kept', kept().window.maximized && kept().window.width === at.width + 20, JSON.stringify(kept().window));
  }

  /** Its screen is gone, and the one that is left is smaller. */
  async function unplugged(debug, js, wc) {
    const win = BrowserWindow.fromWebContents(wc);
    const { workArea: area } = screen.getPrimaryDisplay();
    await expectSoon('daily:window:unplugged:maximized', () => win.isMaximized(), true);
    win.unmaximize();
    const inside = ({ x, y, width, height }) => x >= area.x && y >= area.y && x + width <= area.x + area.width && y + height <= area.y + area.height;
    await expectSoon('daily:window:unplugged', () => [win.isMaximized(), inside(win.getBounds()) || win.getBounds()], [false, true]);
    await expectSoon('daily:window:unplugged:kept', () => [kept().window.maximized, inside(kept().window)], [false, true]);
  }

  return [first, again, unplugged];
};
