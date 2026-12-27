// The step images, the start `drags`: things on the page that are dragged by the real mouse. See main.cjs.
const fs = require('node:fs');
const path = require('node:path');

/**
 * Drags with the mouse of the browser itself. What a drag carries, which would go to the OS, comes back here, and is
 * dropped: so all events are those of a real drag, but no other app sees it.
 */
async function dragger(wc, js, until) {
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  const send = (method, params) => wc.debugger.sendCommand(method, params);
  await send('Input.setInterceptDrags', { enabled: true });
  // On what a drag has just come to, nothing can be dropped yet: that is asked by the next dragover. What the page shows
  // of the drag may come under the mouse, and is another such place. So two in a row are waited for.
  await js(`(() => { for (const type of ['dragenter', 'dragover']) window.addEventListener(type, () => { window.__lastOfDrag = type; }, { capture: true }); })()`);
  const mouse = (type, { x, y }, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
  /**
   * Gives what the drag carries, or null when none has begun. ready: whether the page shows where it would go, if it
   * does; the page is told of the place again and again, as by a real one. files: comes with it as well.
   */
  return async (from, to, { ready = async () => true, files = [] } = {}) => {
    const carried = new Promise((resolve) => {
      const hear = (_e, method, params) => {
        if (method !== 'Input.dragIntercepted') return;
        wc.debugger.removeListener('message', hear);
        resolve(params.data);
      };
      wc.debugger.on('message', hear);
    });
    await mouse('mouseMoved', from, 0);
    await mouse('mousePressed', from, 1);
    // A few pixels make it a drag.
    for (const by of [2, 5, 9, 14]) await mouse('mouseMoved', { x: from.x + by, y: from.y + by }, 1);
    const data = await Promise.race([carried, new Promise((resolve) => { setTimeout(resolve, 5000, null); })]);
    if (data) {
      const tell = (type) => send('Input.dispatchDragEvent', { type, ...to, data: { ...data, files } });
      await tell('dragEnter');
      let still = 0;
      await until(async () => {
        await tell('dragOver');
        still = await js('__lastOfDrag') === 'dragover' && await ready() ? still + 1 : 0;
        return still === 2;
      }, Boolean);
      await tell('drop');
    }
    await mouse('mouseReleased', to, 0);
    return data;
  };
}

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.drags = ({ check, expectSoon, noteTools, press, until }) => async (debug, js, wc) => {
  const { dir, disk, put } = noteTools('drags', debug, js);
  const drag = await dragger(wc, js, until);
  /** The middle of an element, and near its lower end. */
  const place = (selector, part = 0.5) => js(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height * ${part}) }; })()`);
  const pictures = () => js(`[...document.querySelectorAll('.content .ProseMirror img:not(.ProseMirror-separator)')].map((img) => img.complete && img.naturalWidth > 0)`);
  const IMG = '.content .ProseMirror img:not(.ProseMirror-separator)';
  const asset = () => fs.readdirSync(path.join(dir, 'asset'));

  // --- A picture, to another place in the preview: it moves, and no other file comes of it ---
  // A browser may put a file of the picture into the drag. It is not meant: here it is another one, to be seen if it is taken.
  const files = [path.join(process.env.KONAI_NOTE_TEMP, 'elsewhere', 'x.png')];
  const picture = disk('picture.md');
  await debug('open', 'picture.md');
  await expectSoon('images:drag:shown', pictures, [true]);
  check('images:drag', await drag(await place(IMG), await place('.content .ProseMirror > p:last-of-type', 0.9), { files }) !== null, 'it did not begin');
  await expectSoon('images:drag:moved', async () => [disk('picture.md'), await pictures(), asset()], ['one\n\ntwo\n\nthree\n\n![p](asset/plan.svg)\n', [true], ['plan.svg']]);
  press(wc, 'Z', ['control']);
  await expectSoon('images:drag:undone', () => disk('picture.md'), picture);

  // --- From the right side into the source beside it: the same Markdown, once more ---
  await debug('setView', 'split');
  await expectSoon('images:drag:split:shown', pictures, [true]);
  check('images:drag:split', await drag(await place(IMG), await place('.source .cm-line:last-child'), { files }) !== null, 'it did not begin');
  await expectSoon('images:drag:split:written', () => [disk('picture.md').split('![p](asset/plan.svg)').length - 1, disk('picture.md').replaceAll(/!\[p\]\(asset\/plan\.svg\)\s*/g, ''), asset()], [2, picture.replace('![p](asset/plan.svg)\n\n', ''), ['plan.svg']]);
  await debug('setView', 'preview');

  // --- A row and a column of a table, by its handle ---
  const table = disk('table.md');
  const seen = (role) => js(`!!document.querySelector('.content [data-role="${role}"][data-show="true"]')`);
  const cell = (row, column) => `.content .ProseMirror tr:nth-child(${row}) > :nth-child(${column})`;
  for (const [role, from, to, wanted] of [
    ['row', cell(2, 1), cell(3, 1), '| a | b |\n| - | - |\n| v | w |\n| x | y |\n'],
    ['col', cell(2, 1), cell(2, 2), '| b | a |\n| - | - |\n| y | x |\n| w | v |\n'],
  ]) {
    put('table.md', table);
    await debug('open', 'picture.md');
    await debug('open', 'table.md');
    const { x, y } = await place(from);
    wc.sendInputEvent({ type: 'mouseMove', x, y });
    await expectSoon(`images:drag:${role}:handle`, () => seen(`${role}-drag-handle`), true);
    const line = role === 'row' ? 'x-line-drag-handle' : 'y-line-drag-handle';
    check(`images:drag:${role}`, await drag(await place(`.content [data-role="${role}-drag-handle"]`), await place(to), { ready: () => seen(line) }) !== null, 'it did not begin');
    await expectSoon(`images:drag:${role}:moved`, () => disk('table.md').replace(/-+/g, '-'), wanted);
    press(wc, 'Z', ['control']);
    await expectSoon(`images:drag:${role}:undone`, () => disk('table.md'), table);
  }
};
