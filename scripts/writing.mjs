// Writes Japanese in a built app as a person does, and looks at the bytes on the disk, and at the page after another
// start. The keys, the presses and the conversions are input of the browser itself (DevTools protocol), not events made
// in the page; what an input method of the OS does before that is not in it. For check-package.mjs and check-installer.mjs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const FILE = 'docs/会議.md';
/** Written in other ways than the app's own, with the line ends of Windows: what is not touched stays, to the byte. */
const NOTE = `---
title:   会議のメモ
---

議事録
======

最初の段落。

* 牛乳
* 卵

|名前|数|
|:--|--:|
|りんご|3|

手を付けない段落。  
強制の改行と *強調* と __太字__。

1) 番号
2) つぎ

<!-- そのまま -->

    字下げのコード

最後の行`.replaceAll('\n', '\r\n');
/** The note, with each `from` in it replaced. */
const edited = (note, changes) => Object.entries(changes).reduce((text, [from, to]) => text.replace(from, to), note);
const FIRST = edited(NOTE, {
  '最初の段落。': '最初の段落。今日',
  '* 牛乳': '* 牛乳二本',
  // The one block that is typed in is written anew.
  '|名前|数|\r\n|:--|--:|\r\n|りんご|3|': '| 名前   |  数 |\r\n| :--- | -: |\r\n| りんご青 |  3 |',
});
/** What another program makes of it, while the app has it open. */
const OUTSIDE = edited(FIRST, { '* 卵': '* 卵と豆腐' });
const SECOND = `${OUTSIDE}閉じる`;
const THIRD = `${SECOND}並べる途中`;
/** Longer than the longest pause after which the app saves (core/saving.ts). */
const PAUSE_MS = 3000;

/** The elements that are seen, those that can be typed in (or cannot), whose text is `text`: the middle of the last one, or null. */
const PLACE = (selector, text, typed) => `(() => {
  const at = [...document.querySelectorAll('.content ' + ${JSON.stringify(selector)})]
    .findLast((e) => e.textContent.trim() === ${JSON.stringify(text)} && e.getClientRects().length > 0 && e.isContentEditable === ${typed});
  if (!at) return null;
  at.scrollIntoView({ block: 'center' });
  const r = at.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
})()`;

/** What a person does with their hands in app (outside.mjs). */
function hands(app) {
  const find = (selector, text, typed = true) => app.wait(`${text} on the page`, async () => {
    const place = await app.evaluate(PLACE(selector, text, typed));
    if (!place) throw new Error(`the page: ${await app.evaluate(`document.querySelector('.content')?.innerText.slice(0, 500)`)}`);
    return place;
  });
  const key = async (name, code, windowsVirtualKeyCode, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) await app.send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode, modifiers });
  };
  return {
    find,
    /** Presses in the element with this text, and goes to the end of the line. */
    goTo: async (selector, text) => {
      const place = await find(selector, text);
      for (const type of ['mousePressed', 'mouseReleased']) await app.send('Input.dispatchMouseEvent', { type, ...place, button: 'left', clickCount: 1 });
      await key('End', 'End', 35);
    },
    /** A conversion that goes on: what stands there at each step. */
    convert: async (...steps) => {
      for (const text of steps) await app.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    },
    /** What the conversion is confirmed as. */
    confirm: (text) => app.send('Input.insertText', { text }),
    /** Ctrl+/ */
    nextView: () => key('/', 'Slash', 191, 2),
  };
}

/**
 * dir: a folder for a project of its own. start: starts the app there with the file it is given, each time with the
 * same profile, and gives what startOutside does.
 */
export async function checkWriting({ check, start, dir }) {
  const file = join(dir, ...FILE.split('/'));
  for (const [path, text] of [[file, NOTE], [join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n']]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  const disk = () => readFileSync(file, 'utf8');
  const checkDisk = (name, wanted) => check(`writing: ${name}`, disk() === wanted, `on the disk: ${JSON.stringify(disk())}`);

  /** One start of the app: does work in it, and ends it with what work gives. */
  async function once(name, work) {
    const app = start(FILE);
    let press = null;
    let failure = null;
    try {
      await app.until(({ file: shown, content }) => shown === FILE && content === 'note');
      // As in a window that is in front, whatever else is on the screen.
      await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      press = await work(app, hands(app));
    } catch (error) {
      failure = error.message;
    }
    const { status, why } = await app.end(press);
    check(`writing: ${name}`, failure === null && status === 0, `${failure ?? ''} ${why}`);
  }

  await once('in a paragraph, a list and a table, saved after a pause; what another program writes then is shown', async (app, { goTo, find, convert, confirm }) => {
    await goTo('p', '最初の段落。');
    await convert('k', 'きょ', 'きょう', '今日');
    await find('p', '最初の段落。今日');
    await sleep(PAUSE_MS);
    checkDisk('nothing is saved in the middle of a conversion', NOTE);
    await confirm('今日');
    await goTo('li p', '牛乳');
    await convert('に', 'にほん', '二本');
    await confirm('二本');
    await goTo('td p', 'りんご');
    await convert('あ', '青');
    await confirm('青');
    await app.wait('the note on the disk', async () => {
      if (disk() === FIRST) return true;
      throw new Error(`on the disk: ${JSON.stringify(disk())}`);
    });
    await app.wait('the word for it', async () => {
      const said = await app.evaluate(`document.querySelector('.save-state').textContent`);
      if (['保存済み', 'Saved'].includes(said)) return true;
      throw new Error(said);
    });
    checkDisk('all of it is on the disk, and nothing else has changed', FIRST);
    writeFileSync(file, OUTSIDE);
    await find('li p', '卵と豆腐');
  });
  await once('there after another start; in the source, closed at once', async (app, { goTo, find, convert, confirm, nextView }) => {
    for (const [selector, text] of [['p', '最初の段落。今日'], ['li p', '牛乳二本'], ['li p', '卵と豆腐'], ['td p', 'りんご青']]) await find(selector, text);
    const press = await app.closeButton();
    await nextView();
    await goTo('.cm-line', '最後の行');
    await convert('とじる', '閉じる');
    await confirm('閉じる');
    return press;
  });
  checkDisk('what was written right before the end is on the disk', SECOND);

  await once('there after another start; side by side, ended in the middle of a conversion', async (app, { goTo, find, convert, confirm, nextView }) => {
    // The view is still the source.
    await find('.cm-line', '最後の行閉じる');
    await nextView();
    await find('p', '最後の行閉じる', false);
    await goTo('.cm-line', '最後の行閉じる');
    await convert('ならべる', '並べる');
    await confirm('並べる');
    await find('p', '最後の行閉じる並べる', false);
    await convert('とちゅう', '途中');
  });
  checkDisk('what stood there in the conversion is on the disk', THIRD);
}
