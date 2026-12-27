// The step save, the two starts before the last: a picture is pasted while the save that lets the note go is being written.
// The note goes when the picture is in it, or the person has been told why it is not. See main.cjs.
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const PNG = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')];
/** Written in another way than the editor would: it must stay so. */
const BODY = '# P\n\n*   a\\-b\n*   c\n\none';
const FAILED = '画像を入れられませんでした';

/** What both starts use: goes, and the tools of the note. tools is what is used of main.cjs, which holds the state of the run. */
function late({ answers, check, expectSoon, noteTools, until }, debug, js, logged) {
  const tools = noteTools('pasting', debug, js);
  const { dir, disk, put, type, file, status, message } = tools;
  const real = { ...answers };
  const pictures = (name) => fs.readdirSync(path.join(dir, 'asset')).filter((one) => one.startsWith(name));

  /**
   * Types in the note, has it go, and pastes a picture while the save before that is held. The picture is held as well
   * until the save is over, and the note is gone if it does not wait. go gives when it is over; then, where its text is;
   * meanwhile is waited for before the picture is let go.
   */
  async function goes(name, { view = 'preview', made = true, from = `docs/${name}.md`, go, then, meanwhile = async () => {} }) {
    const id = `save:late-picture:${name}`;
    put(from, `${BODY}\n`);
    await debug('open', from);
    await debug('setView', view);
    await expectSoon(`${id}:opened`, async () => [await file(), await status(), await js(`document.querySelector('.note-views').dataset.view`)], [from, '保存済み', view]);
    let [letWrite, letMake] = [null, null];
    answers.write = async (e, rel, ...rest) => {
      if (rel === from && !letWrite) await new Promise((resolve) => { letWrite = resolve; });
      return real.write(e, rel, ...rest);
    };
    answers.createFile = async (...args) => {
      await new Promise((resolve) => { letMake = resolve; });
      if (!made) throw new Error('picture on purpose');
      return real.createFile(...args);
    };
    await type('打');
    let gone = false;
    const over = go().then(() => { gone = true; });
    await until(() => letWrite, Boolean);
    await debug('paste', PNG, `${name}.png`);
    await until(() => letMake, Boolean);
    await type('続');
    letWrite();
    await until(() => gone, Boolean, 5);
    check(`${id}:waits`, !gone, 'the note went without its picture');
    if (!gone) await type('終');
    await meanwhile();
    letMake();
    await over;
    // What was typed last is saved after the message, and the picture may come after that.
    const whole = (text) => !!text?.includes('終') && (!made || text.includes('!['));
    const now = await until(then, whole, 100);
    check(`${id}:saved`, whole(now), `waited for 終${made ? ' and the picture' : ''} in the file, got ${JSON.stringify(now)}`);
    const links = now?.match(/!\[.*?\]\(.*?\)/g) ?? [];
    check(id, now?.startsWith(BODY) && [...'打続終'].every((letter) => now.split(letter).length === 2) && links.join() === (made ? `![${name}.png](../asset/${name}.png)` : ''), JSON.stringify(now));
    check(`${id}:file`, pictures(name).join() === (made ? `${name}.png` : ''), pictures(name).join());
    if (BrowserWindow.getAllWindows().length > 0) {
      await expectSoon(`${id}:told`, message, made ? '' : FAILED);
      if (!made) await logged(`${id}:logged`, /picture on purpose/);
    }
    Object.assign(answers, real);
  }
  return { ...tools, real, goes };
}

/**
 * The person waits as long as the save before the window closes takes: any run may be so slow that they are asked. Gives
 * how often they were (waits), how often the question went by itself (over), and the other questions: there is nothing to ask.
 */
function keepWaiting(dialog) {
  const asked = { waits: 0, over: 0, others: [] };
  delete process.env.KONAI_NOTE_CONFIRM;
  dialog.showMessageBox = async (_win, { message, signal }) => {
    if (!signal) {
      asked.others.push(message);
      return { response: 1 };
    }
    asked.waits++;
    if (!signal.aborted) await new Promise((resolve) => { signal.addEventListener('abort', resolve); });
    asked.over++;
    return { response: 0 };
  };
  return asked;
}

exports.latePicture = (main) => async (debug, js, wc, logged) => {
  const { answers, check, dialog, expectSoon, menuItem, until, windowGone } = main;
  const { dir, disk, file, status, text, real, goes } = late(main, debug, js, logged);

  // --- Another name ---
  for (const view of ['preview', 'source']) for (const made of [true, false]) {
    const name = `${view}-${made ? 'made' : 'failed'}`;
    const to = `docs/${name}-2.md`;
    await goes(name, { view, made, go: () => debug('treeAction', 'rename', `docs/${name}.md`, `${name}-2.md`), then: () => disk(to) });
    await expectSoon(`save:late-picture:${name}:shown`, async () => [await file(), await text() === disk(to), await status()], [to, true, '保存済み']);
  }
  await goes('folder', { from: 'old/folder.md', go: () => debug('treeAction', 'rename', 'old', 'new'), then: () => disk('new/folder.md') });
  await expectSoon('save:late-picture:folder:shown', async () => [await file(), disk('old/folder.md'), await js(`document.querySelector('.content img')?.naturalWidth`)], ['new/folder.md', null, 1]);

  // --- Another note ---
  for (const made of [true, false]) {
    const name = `next-${made ? 'made' : 'failed'}`;
    await goes(name, { made, go: () => debug('open', 'README.md'), then: () => disk(`docs/${name}.md`) });
    await expectSoon(`save:late-picture:${name}:shown`, async () => [await file(), await status()], ['README.md', '保存済み']);
  }

  // --- Into the trash: with what it had ---
  for (const made of [true, false]) {
    const name = `trash-${made ? 'made' : 'failed'}`;
    let trashed = null;
    await goes(name, {
      made,
      go: () => {
        answers.trash = async (e, rel) => {
          trashed = disk(rel);
          return real.trash(e, rel);
        };
        return debug('treeAction', 'delete', `docs/${name}.md`);
      },
      then: () => trashed,
    });
    check(`save:late-picture:${name}:gone`, disk(`docs/${name}.md`) === null && await file() === null, String(await file()));
  }

  // --- Another folder ---
  const other = path.join(dir, '..', 'pasting-other');
  /** Goes to a folder, and gives when its list is there: by then it has seen. */
  async function toFolder(id, folder, seen) {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    menuItem(wc, 'ファイル', 'フォルダを開く…');
    const { tree } = await until(() => debug('state'), (state) => state.tree.includes(seen), 100);
    check(`${id}:folder`, tree.includes(seen), `waited for ${seen} in the list, got ${tree.join()}`);
  }
  for (const made of [true, false]) {
    const name = `project-${made ? 'made' : 'failed'}`;
    const id = `save:late-picture:${name}`;
    await goes(name, { made, go: () => toFolder(id, other, 'other.md'), then: () => disk(`docs/${name}.md`) });
    check(`${id}:nothing-new`, fs.readdirSync(other).join() === 'other.md', fs.readdirSync(other).join());
    await toFolder(`${id}:back`, dir, 'docs');
  }

  // --- The window ---
  const asked = keepWaiting(dialog);
  await goes('window', {
    go: () => new Promise((resolve) => {
      const win = BrowserWindow.fromWebContents(wc);
      win.once('closed', resolve);
      win.close();
    }),
    then: () => disk('docs/window.md'),
  });
  await windowGone('save:late-picture:window:gone');
  check('save:late-picture:window:asked', asked.others.length === 0, asked.others.join());
};

/** The picture fails: the window stays, and says so. The next time it closes as ever. */
exports.latePictureAtTheEnd = (main) => async (debug, js, wc, logged) => {
  const { check, dialog, expectSoon, until, windowGone } = main;
  const { disk, message, goes } = late(main, debug, js, logged);
  const win = BrowserWindow.fromWebContents(wc);
  const asked = keepWaiting(dialog);
  /** What the page has answered so far, when it was asked to save before the window closes. */
  let answered = 0;
  ipcMain.on('flushed', () => { answered++; });
  /** Over when the person can have seen it, or the window is gone. What was typed last may not be saved yet. */
  const leave = (how) => async () => {
    how();
    await until(async () => win.isDestroyed() || await message() === FAILED, Boolean, 300);
  };
  const stays = async (name, answers) => {
    await expectSoon(`save:late-picture:${name}:answered`, () => answered, answers, 100);
    // It is gone within a moment after that, if it goes.
    await until(() => win.isDestroyed(), Boolean, 10);
    check(`save:late-picture:${name}:stays`, !win.isDestroyed(), 'the window closed, and no one could see the message');
    await expectSoon(`save:late-picture:${name}:asked`, () => [asked.over === asked.waits, asked.others], [true, []]);
    return !win.isDestroyed();
  };

  await goes('quit-failed', { made: false, go: leave(() => app.quit()), then: () => disk('docs/quit-failed.md') });
  if (!await stays('quit-failed', 1)) return;
  // So slow that the person is asked whether to wait: the question goes when the page has answered.
  const before = asked.waits;
  await goes('window-failed', { made: false, go: leave(() => win.close()), then: () => disk('docs/window-failed.md'), meanwhile: () => until(() => asked.waits > before, Boolean, 100) });
  check('save:late-picture:window-failed:asked-to-wait', asked.waits > before, 'no question whether to wait');
  if (!await stays('window-failed', 2)) return;
  await expectSoon('save:late-picture:window-failed:still-told', message, FAILED);
  win.close();
  await windowGone('save:late-picture:window-failed:gone');
  check('save:late-picture:window-failed:asked-no-more', asked.others.length === 0, asked.others.join());
};
