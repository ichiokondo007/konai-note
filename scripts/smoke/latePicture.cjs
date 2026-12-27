// The step save, the start before the last: a picture is pasted while the save that lets the note go is being written. The
// note goes when the picture is in it, or the person has been told why it is not. See main.cjs.
const { BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const PNG = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')];
/** Written in another way than the editor would: it must stay so. */
const BODY = '# P\n\n*   a\\-b\n*   c\n\none';
const FAILED = '画像を入れられませんでした';

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.latePicture = ({ answers, check, dialog, expectSoon, menuItem, noteTools, until, windowGone }) => async (debug, js, wc, logged) => {
  const { dir, disk, put, type, file, status, message, text } = noteTools('pasting', debug, js);
  const real = { ...answers };
  const pictures = (name) => fs.readdirSync(path.join(dir, 'asset')).filter((one) => one.startsWith(name));

  /**
   * Types in the note, has it go, and pastes a picture while the save before that is held. The picture is held as well
   * until the save is over, and the note is gone if it does not wait. go gives when it is over; then, where its text is.
   */
  async function goes(name, { view = 'preview', made = true, from = `docs/${name}.md`, go, then }) {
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
    letMake();
    await over;
    const now = await until(then, (v) => v !== null);
    const links = now?.match(/!\[.*?\]\(.*?\)/g) ?? [];
    check(id, now?.startsWith(BODY) && [...'打続終'].every((letter) => now.split(letter).length === 2) && links.join() === (made ? `![${name}.png](../asset/${name}.png)` : ''), JSON.stringify(now));
    check(`${id}:file`, pictures(name).join() === (made ? `${name}.png` : ''), pictures(name).join());
    if (BrowserWindow.getAllWindows().length > 0) {
      await expectSoon(`${id}:told`, message, made ? '' : FAILED);
      if (!made) await logged(`${id}:logged`, /picture on purpose/);
    }
    Object.assign(answers, real);
  }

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
  let trashed = null;
  await goes('trash', {
    go: () => {
      answers.trash = async (e, rel) => {
        trashed = disk(rel);
        return real.trash(e, rel);
      };
      return debug('treeAction', 'delete', 'docs/trash.md');
    },
    then: () => trashed,
  });
  check('save:late-picture:trash:gone', disk('docs/trash.md') === null && await file() === null, String(await file()));

  // --- Another folder ---
  const other = path.join(dir, '..', 'pasting-other');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [other] });
  const opened = async (tree) => { while ((await debug('state')).tree.join() !== tree) await new Promise((resolve) => { setTimeout(resolve, 50); }); };
  await goes('project', { go: () => { menuItem(wc, 'ファイル', 'フォルダを開く…'); return opened('other.md'); }, then: () => disk('docs/project.md') });
  check('save:late-picture:project:nothing-new', fs.readdirSync(other).join() === 'other.md', fs.readdirSync(other).join());

  // --- The window ---
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await until(async () => (await debug('state')).tree, (tree) => tree.includes('docs'));
  await goes('window', {
    go: () => new Promise((resolve) => {
      const win = BrowserWindow.fromWebContents(wc);
      win.once('closed', resolve);
      win.close();
    }),
    then: () => disk('docs/window.md'),
  });
  await windowGone('save:late-picture:window:gone');
};
