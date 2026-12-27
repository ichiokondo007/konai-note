// The step save, the last start: a note that cannot be saved, and each of the ways out. See main.cjs.
const { BrowserWindow, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const NO_PERMISSION = 'このノートを保存できません（フォルダに書き込む権限がありません）。打った内容は、この画面にだけあります';
const READ_ONLY = 'このノートを保存できません（ファイルが読み取り専用です）。打った内容は、この画面にだけあります';
const BUTTONS = ['もう一度保存する', '全文をコピー', '別の名前で保存…', '変更を捨てる…'];
const CHOOSE = 'いまのノートを保存できません。ノートの上の帯で、どうするかを選んでください';
const TAKEN = '同じ名前のファイルかフォルダがあります';

/** A read-only folder or file stops a write: not when run as root, and a folder not on Windows. */
const LOCKS = process.platform !== 'win32' && process.getuid() !== 0;

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.failedSave = ({ answers, check, click, dialog, expectSoon, menuItem, noteTools, press, shot, sleep, until }) => async (debug, js, wc, logged) => {
  const { dir, disk, put, type, bar, text, file, status, message, startComposition, endComposition } = noteTools('failing', debug, js);
  const real = { ...answers };
  /** Files cannot be made or replaced in a folder of the project; gives what takes that back. */
  const lock = (folder) => {
    if (LOCKS) {
      fs.chmodSync(path.join(dir, folder), 0o555);
      return () => fs.chmodSync(path.join(dir, folder), 0o755);
    }
    for (const name of ['write', 'writeBytes', 'createFile']) {
      answers[name] = async (e, rel, ...rest) => (path.posix.dirname(rel) === folder ? 'noPermission' : real[name](e, rel, ...rest));
    }
    answers.writableDir = async (e, rel) => (rel === folder ? '' : real.writableDir(e, rel));
    return () => { for (const name of ['write', 'writeBytes', 'createFile', 'writableDir']) answers[name] = real[name]; };
  };
  const said = () => js(`document.querySelector('.bar > :first-child')?.textContent ?? null`);
  const buttons = () => js(`[...document.querySelectorAll('.bar button')].map((b) => b.textContent)`);
  const active = () => js(`document.activeElement.closest('.content .ProseMirror') ? 'note' : document.activeElement.closest('.bar') ? document.activeElement.value ?? document.activeElement.textContent : document.activeElement.className`);
  /** Which button of the bar the keyboard is on. */
  const onButton = () => js(`document.activeElement.closest('.bar') ? document.activeElement.textContent : null`);
  const input = () => js(`(() => { const i = document.querySelector('.bar input'); return i && document.activeElement === i ? [i.value, i.value.slice(i.selectionStart, i.selectionEnd)] : null; })()`);
  const reason = () => js(`document.querySelector('.bar .reason')?.textContent ?? null`);
  const row = (p) => `.tree [data-path="${p}"]`;
  const keys = async (...names) => { for (const name of names) { press(wc, name); await sleep(100); } };
  const enter = () => { for (const event of [{ type: 'keyDown' }, { type: 'char' }, { type: 'keyUp' }]) wc.sendInputEvent({ ...event, keyCode: event.type === 'char' ? '\r' : 'Enter' }); };
  /** Goes to a button of the bar by Tab, from the one the keyboard is on, and presses Enter there. */
  const choose = async (label) => {
    for (let i = 0; i < 4 && await onButton() !== label; i++) await keys('Tab');
    check(`save:stuck:by-key:${label}`, await onButton() === label, await active());
    enter();
  };
  const toNote = async () => {
    await js(`document.querySelector('.content .ProseMirror').focus()`);
    await keys('End');
  };
  const notice = (rel) => wc.send('changed', [rel]);
  const failLogged = (name) => logged(`${name}:logged`, /not written: |write on purpose/);

  // --- Typing goes on under the bar, and a later save takes it away ---
  let unlock = lock('docs');
  await debug('open', 'docs/a.md');
  await toNote();
  await wc.insertText('い');
  await expectSoon('save:stuck:bar', async () => [await bar(), await said(), await buttons(), await status()], ['failed', NO_PERMISSION, BUTTONS, '保存できません']);
  await shot(wc, 'bar-failed');
  await expectSoon('save:stuck:keyboard-stays', active, 'note');
  await js(`document.querySelector('.bar').id = 'same'; 0`);
  await wc.insertText('ろ');
  await expectSoon('save:stuck:typing-goes-on', async () => [await text(), await status(), await js(`!!document.querySelector('#same')`), await active(), disk('docs/a.md')], ['# Aいろ\n', '保存できません', true, 'note', '# A\n']);
  // Its notice changes nothing.
  notice('docs/a.md');
  await sleep(300);
  check('save:stuck:notice', await bar() === 'failed', await bar());
  unlock();
  await wc.insertText('は');
  await expectSoon('save:stuck:by-itself', async () => [await bar(), await status(), disk('docs/a.md'), await active()], [null, '保存済み', '# Aいろは\n', 'note']);
  await failLogged('save:stuck:bar');

  // --- Not in a conversion; a read-only file is said to be that; trying again by key, from the note ---
  fs.chmodSync(path.join(dir, 'docs', 'a.md'), 0o444);
  if (process.platform !== 'win32' && !LOCKS) answers.write = async () => 'readOnly';
  await startComposition();
  await type('変');
  await sleep(1500);
  check('save:stuck:composing', await bar() === null, await bar());
  await endComposition();
  await expectSoon('save:stuck:read-only', async () => [await bar(), await said()], ['failed', READ_ONLY]);
  await toNote();
  press(wc, 'Tab', ['shift']);
  await expectSoon('save:stuck:from-the-note', onButton, BUTTONS[3]);
  for (let i = 0; i < 3; i++) press(wc, 'Tab', ['shift']);
  await expectSoon('save:stuck:again:on', onButton, BUTTONS[0]);
  enter();
  await sleep(300);
  await expectSoon('save:stuck:again:fails', async () => [await bar(), await onButton()], ['failed', BUTTONS[0]]);
  fs.chmodSync(path.join(dir, 'docs', 'a.md'), 0o644);
  answers.write = real.write;
  enter();
  await expectSoon('save:stuck:again', async () => [await bar(), disk('docs/a.md') === await text(), await active()], [null, true, 'note']);
  await failLogged('save:stuck:read-only');

  // --- Copy: the very text that would be written ---
  let copied = null;
  // Elsewhere it would be the person's own clipboard.
  if (process.platform !== 'linux') answers.copyText = async (_e, all) => { copied = all; };
  unlock = lock('docs');
  await debug('open', 'docs/windows.md');
  await type('X');
  await expectSoon('save:stuck:copy:bar', bar, 'failed');
  await js(`document.querySelector('.bar button').focus()`);
  await choose(BUTTONS[1]);
  const wanted = '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文X\r\n';
  await expectSoon('save:stuck:copy', async () => [process.platform === 'linux' ? await clipboard.readText() : copied, await message(), await bar()], [wanted, 'ノートの全文をコピーしました', 'failed']);
  answers.copyText = async () => { throw new Error('copy on purpose'); };
  await js(`document.querySelectorAll('.bar button')[1].click()`);
  await expectSoon('save:stuck:copy:failed', message, 'コピーできませんでした');
  await logged('save:stuck:copy:failed:logged', /copy on purpose/);
  answers.copyText = real.copyText;

  // --- Leaving comes to the bar. Another name: in the nearest folder that takes it, and then on to where one wanted ---
  await click(wc, row('docs/b.md'));
  await expectSoon('save:stuck:leave', async () => [await file(), await message(), await onButton()], ['docs/windows.md', CHOOSE, BUTTONS[0]]);
  await choose(BUTTONS[2]);
  await expectSoon('save:stuck:name', async () => [await input(), await said()], [['windows.md', 'windows'], '新しい名前（場所：一番上のフォルダ）。Enter で保存、Esc でやめる']);
  await shot(wc, 'bar-name');
  enter();
  await expectSoon('save:stuck:name:goes-on', async () => [await file(), await bar(), disk('windows.md'), disk('docs/windows.md').includes('X')], ['docs/b.md', null, wanted, false]);
  await expectSoon('save:stuck:name:in-list', async () => (await debug('state')).tree.includes('windows.md'), true);
  await expectSoon('save:stuck:name:keyboard', active, 'tree');
  await failLogged('save:stuck:name');
  unlock();

  // --- Another name, beside the note, which stays open as that one, with its history ---
  answers.write = async (e, rel, ...rest) => (rel === 'docs/b.md' ? 'diskFull' : real.write(e, rel, ...rest));
  await toNote();
  await wc.insertText('に');
  await expectSoon('save:stuck:beside:bar', said, NO_PERMISSION.replace('フォルダに書き込む権限がありません', 'ディスクに空きがありません'));
  await js(`document.querySelector('.bar button').focus()`);
  await choose(BUTTONS[2]);
  await expectSoon('save:stuck:beside', input, ['b-2.md', 'b-2']);
  await keys('Escape');
  await expectSoon('save:stuck:beside:escape', async () => [await buttons(), await onButton(), await bar()], [BUTTONS, BUTTONS[2], 'failed']);
  enter();
  await expectSoon('save:stuck:beside:again', input, ['b-2.md', 'b-2']);
  await wc.insertText('A');
  await expectSoon('save:stuck:beside:taken', reason, TAKEN);
  // Made by something else since the names were read.
  await wc.insertText('late');
  put('docs/Alate.md', 'theirs\n');
  enter();
  await expectSoon('save:stuck:beside:taken-late', async () => [await reason(), disk('docs/Alate.md'), await file()], [TAKEN, 'theirs\n', 'docs/b.md']);
  // The note is saved by itself while the name is typed: the input stays until it is done with.
  answers.write = real.write;
  press(wc, 'S', ['control']);
  await expectSoon('save:stuck:beside:saved-meanwhile', async () => [disk('docs/b.md'), !!await input()], ['# Bに\n', true]);
  await keys('Escape');
  await expectSoon('save:stuck:beside:saved-meanwhile:after', async () => [await bar(), await js(`!!document.querySelector('.bar')`), await active()], [null, false, 'note']);
  answers.write = async (e, rel, ...rest) => (rel === 'docs/b.md' ? 'diskFull' : real.write(e, rel, ...rest));
  await wc.insertText('ほ');
  await until(bar, Boolean);
  await js(`document.querySelectorAll('.bar button')[2].click()`);
  await until(input, Boolean);
  await wc.insertText('別');
  enter();
  await expectSoon('save:stuck:beside:open', async () => [await file(), await bar(), disk('docs/別.md'), disk('docs/b.md'), await status(), await js(`document.querySelector('.file-name').textContent`), await js(`document.querySelector('.tree [aria-selected="true"]')?.dataset.path`), await active()],
    ['docs/別.md', null, '# Bにほ\n', '# Bに\n', '保存済み', '別.md', 'docs/別.md', 'note']);
  await wc.insertText('へ');
  await expectSoon('save:stuck:beside:typed-on', () => [disk('docs/別.md'), disk('docs/b.md')], ['# Bにほへ\n', '# Bに\n']);
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('save:stuck:beside:undo', () => disk('docs/別.md').length < '# Bにほへ\n'.length, true);
  await failLogged('save:stuck:beside');
  answers.write = real.write;

  // --- In another folder the links lead elsewhere: the pictures are looked for from there ---
  unlock = lock('docs');
  await debug('open', 'docs/pic.md');
  const pictures = () => js(`[...document.querySelectorAll('.content img')].map((img) => img.src.replace(/[?].*/, '').slice(0, 25))`);
  await expectSoon('save:stuck:pictures:before', pictures, ['konai-asset://p/asset/a.p']);
  await type('Z');
  await until(bar, Boolean);
  await js(`document.querySelectorAll('.bar button')[2].click()`);
  await until(input, Boolean);
  enter();
  await expectSoon('save:stuck:pictures', async () => [await file(), (await pictures()).map((src) => src.slice(0, 11)), await active()], ['pic.md', ['data:image/'], 'note']);
  await failLogged('save:stuck:pictures');

  // --- Giving up: asked first; the file stays as it is ---
  const asked = [];
  answers.confirm = async (_e, ...question) => { asked.push(question); return false; };
  const b = disk('docs/b.md');
  await debug('open', 'docs/b.md');
  await type('捨');
  await until(bar, Boolean);
  await js(`document.querySelector('.bar button').focus()`);
  await choose(BUTTONS[3]);
  await expectSoon('save:stuck:discard:asks', () => asked, [['b.md に打って、まだ保存できていない内容を捨てますか？ その内容は失われます。ファイルは今のまま残ります。', '捨てる']]);
  await expectSoon('save:stuck:discard:no', async () => [await bar(), (await text()).includes('捨')], ['failed', true]);
  answers.confirm = real.confirm;
  await choose(BUTTONS[3]);
  await expectSoon('save:stuck:discard', async () => [await file(), await text(), disk('docs/b.md'), await bar(), await status(), await active()], ['docs/b.md', b, b, null, '保存済み', 'note']);
  await failLogged('save:stuck:discard');
  // And on to what was wanted; but not when the person has typed since.
  await type('捨');
  await until(bar, Boolean);
  await click(wc, row('README.md'));
  await expectSoon('save:stuck:discard:leave', onButton, BUTTONS[0]);
  await choose(BUTTONS[3]);
  await expectSoon('save:stuck:discard:goes-on', async () => [await file(), await text(), disk('docs/b.md')], ['README.md', '# README\n', b]);
  await debug('open', 'docs/b.md');
  await type('捨');
  await until(bar, Boolean);
  await click(wc, row('README.md'));
  await expectSoon('save:stuck:typed-since:leave', message, CHOOSE);
  await type('て');
  await expectSoon('save:stuck:typed-since:failed', status, '保存できません');
  await js(`document.querySelectorAll('.bar button')[3].click()`);
  await expectSoon('save:stuck:typed-since', async () => [await file(), await text()], ['docs/b.md', b]);
  await failLogged('save:stuck:typed-since');
  unlock();

  // --- Changed outside while it cannot be saved: that question comes first, and its answer may fail as well ---
  unlock = lock('docs');
  await type('私');
  await until(bar, Boolean);
  // A locked folder does not keep others from writing into the file itself.
  put('docs/b.md', '# 外\n');
  notice('docs/b.md');
  await expectSoon('save:stuck:changed', async () => [await bar(), await js(`document.querySelectorAll('.bar').length`)], ['changed', 1]);
  await debug('barAction', 'keep');
  await expectSoon('save:stuck:changed:keep', async () => [await bar(), disk('docs/b.md'), (await text()).includes('私')], ['failed', '# 外\n', true]);
  unlock();
  await js(`document.querySelector('.bar button').click()`);
  await expectSoon('save:stuck:changed:again', async () => [await bar(), disk('docs/b.md') === await text()], [null, true]);
  await failLogged('save:stuck:changed');

  // --- Deleted outside, in a folder that takes no files ---
  await type('四');
  fs.rmSync(path.join(dir, 'docs', 'b.md'));
  unlock = lock('docs');
  notice('docs/b.md');
  await expectSoon('save:stuck:gone', bar, 'missing');
  await js(`document.querySelector('.bar button').click()`);
  await expectSoon('save:stuck:gone:failed', async () => [await bar(), await said(), await js(`document.querySelectorAll('.bar').length`)], ['failed', NO_PERMISSION, 1]);
  // It has been answered: neither a notice nor the next save asks again.
  await js(`document.querySelector('.bar').id = 'same'; 0`);
  notice('docs/b.md');
  await type('五');
  await expectSoon('save:stuck:gone:tried', status, '保存できません');
  await sleep(300);
  await expectSoon('save:stuck:gone:stays', async () => [await bar(), await js(`!!document.querySelector('#same')`)], ['failed', true]);
  answers.confirm = async (_e, ...question) => { asked.push(question); return false; };
  await js(`document.querySelectorAll('.bar button')[3].click()`);
  await expectSoon('save:stuck:gone:discard', () => asked.at(-1)[0], 'b.md の内容をすべて捨てますか？ ファイルはもう無いので、画面にある全文が失われます。');
  answers.confirm = real.confirm;
  unlock();
  await type('六');
  await expectSoon('save:stuck:gone:by-itself', async () => [await bar(), disk('docs/b.md') === await text(), (await text()).includes('四五六')], [null, true, true]);
  await failLogged('save:stuck:gone');

  // --- Closing the window: the question that there is, and with "no" the bar ---
  unlock = lock('docs');
  await type('七');
  await until(bar, Boolean);
  delete process.env.KONAI_NOTE_CONFIRM;
  let questions = 0;
  dialog.showMessageBox = async () => { questions++; return { response: 1 }; };
  await js(`document.querySelector('.tree').focus()`);
  const win = BrowserWindow.fromWebContents(wc);
  win.close();
  await expectSoon('save:stuck:close', async () => [questions, win.isDestroyed(), await onButton()], [1, false, BUTTONS[0]]);

  // --- Another folder: goes on when what cannot be saved is given up ---
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(dir, '..', 'other')] });
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await expectSoon('save:stuck:folder', async () => [await message(), await file()], [CHOOSE, 'docs/b.md']);
  dialog.showMessageBox = async () => ({ response: 0 });
  await js(`document.querySelectorAll('.bar button')[3].click()`);
  await expectSoon('save:stuck:folder:goes-on', async () => [(await debug('state')).tree, disk('docs/b.md').includes('七')], [['other.md'], false]);
  await failLogged('save:stuck:folder');
  unlock();
};
