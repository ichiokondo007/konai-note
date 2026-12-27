// The step save, the last start: a note that cannot be saved, and each of the ways out. See main.cjs.
const { BrowserWindow, clipboard } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { ownClipboard } = require('./desktop.cjs');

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
      const open = () => fs.chmodSync(path.join(dir, folder), 0o755);
      // Also when a check throws: the runner could not remove the folder.
      process.once('exit', open);
      return open;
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
  /** Counts what the page asks for by this name, until stop. */
  const counted = (name) => {
    const answer = answers[name];
    let calls = 0;
    answers[name] = (...args) => { calls++; return answer(...args); };
    return { count: () => calls, stop: () => { answers[name] = answer; } };
  };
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
  const tries = counted('write');
  const AGAIN = /^このノートを保存できません（ファイルが読み取り専用です）。.* — もう一度試しましたが、保存できませんでした（\d+:\d+:\d+）$/;
  enter();
  await expectSoon('save:stuck:again:fails', async () => [tries.count(), await bar(), await onButton(), AGAIN.test(await said())], [1, 'failed', BUTTONS[0], true]);
  // Another answer to another try: the time is in it.
  const first = await said();
  await sleep(1100);
  enter();
  await expectSoon('save:stuck:again:fails-again', async () => [tries.count(), AGAIN.test(await said()), await said() !== first], [2, true, true]);
  tries.stop();
  fs.chmodSync(path.join(dir, 'docs', 'a.md'), 0o644);
  answers.write = real.write;
  enter();
  await expectSoon('save:stuck:again', async () => [await bar(), disk('docs/a.md') === await text(), await active()], [null, true, 'note']);
  await failLogged('save:stuck:read-only');

  // --- Copy: the very text that would be written ---
  let copied = null;
  if (!ownClipboard) answers.copyText = async (_e, all) => { copied = all; };
  unlock = lock('docs');
  await debug('open', 'docs/windows.md');
  await type('X');
  await expectSoon('save:stuck:copy:bar', bar, 'failed');
  await js(`document.querySelector('.bar button').focus()`);
  await choose(BUTTONS[1]);
  const wanted = '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文X\r\n';
  await expectSoon('save:stuck:copy', async () => [ownClipboard ? await clipboard.readText() : copied, await message(), await bar()], [wanted, 'ノートの全文をコピーしました', 'failed']);
  answers.copyText = async () => { throw new Error('copy on purpose'); };
  await js(`document.querySelectorAll('.bar button')[1].click()`);
  await expectSoon('save:stuck:copy:failed', message, 'コピーできませんでした');
  await logged('save:stuck:copy:failed:logged', /copy on purpose/);
  answers.copyText = real.copyText;

  // --- Leaving comes to the bar. Another name: in the nearest folder that takes it, and then on to where one wanted ---
  await click(wc, row('docs/b.md'));
  await expectSoon('save:stuck:leave', async () => [await file(), await message(), await onButton()], ['docs/windows.md', CHOOSE, BUTTONS[0]]);
  await choose(BUTTONS[2]);
  await expectSoon('save:stuck:name', async () => [await input(), await said()], [['windows.md', 'windows'], '新しい名前（場所：一番上のフォルダ）。Enter で保存、Esc でやめる元と違うフォルダなので、ノートの中のリンクと画像は見つからなくなります']);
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
  await expectSoon('save:stuck:beside', async () => [await input(), await said()], [['b-2.md', 'b-2'], '新しい名前（場所：docs）。Enter で保存、Esc でやめる']);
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

  // --- Back in the note before the name could be asked for: what is typed is not the name ---
  await debug('open', 'docs/b.md');
  await toNote();
  await wc.insertText('と');
  await until(bar, Boolean);
  let letList = null;
  answers.list = async (...args) => {
    if (!letList) await new Promise((resolve) => { letList = resolve; });
    return real.list(...args);
  };
  await click(wc, '.bar button:nth-of-type(3)');
  await until(() => letList, Boolean);
  await toNote();
  letList();
  await sleep(300);
  await wc.insertText('ち');
  await expectSoon('save:stuck:late-name', async () => [await input(), await active(), await text(), await buttons()], [null, 'note', '# Bにとち\n', BUTTONS]);
  answers.list = real.list;
  await click(wc, '.bar button:nth-of-type(3)');
  await expectSoon('save:stuck:late-name:asks-again', input, ['b-2.md', 'b-2']);
  press(wc, 'S', ['control']);
  await expectSoon('save:stuck:again:beside-the-name', async () => [await input(), /ディスクに空きがありません.*もう一度試しましたが、保存できませんでした（\d+:\d+:\d+）$/.test(await said())], [['b-2.md', 'b-2'], true]);
  await keys('Escape');
  await failLogged('save:stuck:late-name');

  // --- Trying again goes on to where one wanted to go as well ---
  await click(wc, row('README.md'));
  await expectSoon('save:stuck:again-leave', onButton, BUTTONS[0]);
  answers.write = real.write;
  enter();
  await expectSoon('save:stuck:again-leave:goes-on', async () => [await file(), disk('docs/b.md'), await active()], ['README.md', '# Bにとち\n', 'tree']);
  await failLogged('save:stuck:again-leave');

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
  // The editor is the same one, with its history.
  menuItem(wc, '編集', '元に戻す');
  await expectSoon('save:stuck:pictures:undo', async () => [(await text()).includes('Z'), disk('pic.md').includes('Z')], [false, false]);
  await failLogged('save:stuck:pictures');

  // --- One picture written in two ways: each is looked for by its own ---
  await debug('open', 'docs/both.md');
  /** Which are there: a file of one pixel, or what is shown for one that was not found. */
  const found = () => js(`[...document.querySelectorAll('.content img[src]')].filter((img) => !img.matches('.ProseMirror-separator')).map((img) => img.naturalWidth === 1)`);
  await expectSoon('save:stuck:both:before', found, Array(8).fill(true));
  await type('Z');
  await until(bar, Boolean);
  await js(`document.querySelectorAll('.bar button')[2].click()`);
  await until(input, Boolean);
  enter();
  const absolute = [false, true, false, true, false, true, false, true];
  await expectSoon('save:stuck:both', async () => [await file(), await found()], ['both.md', absolute]);
  await debug('open', 'README.md');
  await debug('open', 'both.md');
  await expectSoon('save:stuck:both:reopened', async () => [await file(), await found()], ['both.md', absolute]);
  await failLogged('save:stuck:both');

  // --- Typed and pasted while the new file is being made: in the new one, with links from there ---
  await debug('open', 'docs/a.md');
  const oldText = disk('docs/a.md');
  await type('前');
  await until(bar, Boolean);
  await js(`document.querySelectorAll('.bar button')[2].click()`);
  await until(input, Boolean);
  const { createFile } = answers;
  let letMake = null;
  answers.createFile = async (e, rel, ...rest) => {
    if (rel === 'late.md') await new Promise((resolve) => { letMake = resolve; });
    return createFile(e, rel, ...rest);
  };
  await wc.insertText('late');
  enter();
  await until(() => letMake, Boolean);
  await toNote();
  await debug('paste', [...fs.readFileSync(path.join(dir, 'asset', 'a.png'))], 'late.png');
  await type('途中');
  // Longer than the pause before a save: that comes while the file is not there yet.
  await sleep(1200);
  const early = disk('late.md');
  letMake();
  await expectSoon('save:stuck:meanwhile', async () => [early, await file(), disk('late.md')?.includes('途中'), disk('late.md')?.match(/\]\(.*\)/)?.[0], disk('docs/a.md') === oldText, await status(), await bar()],
    [null, 'late.md', true, '](asset/late.png)', true, '保存済み', null]);
  await expectSoon('save:stuck:meanwhile:shown', () => js(`document.querySelector('.content img')?.naturalWidth`), 1);
  answers.createFile = createFile;
  await failLogged('save:stuck:meanwhile');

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
  // Nothing of it is written later, when that would work.
  unlock();
  const late = counted('write');
  await sleep(2000);
  check('save:stuck:discard:for-good', late.count() === 0 && disk('docs/b.md') === b, `${late.count()} writes, ${JSON.stringify(disk('docs/b.md'))}`);
  late.stop();
  unlock = lock('docs');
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

  // --- What becomes of the note while a name is typed is said beside that, and Ctrl+S answers no question that is not seen ---
  answers.write = async (e, rel, ...rest) => (rel === 'docs/b.md' ? 'diskFull' : real.write(e, rel, ...rest));
  await type('名');
  await until(bar, Boolean);
  await js(`document.querySelectorAll('.bar button')[2].click()`);
  await until(input, Boolean);
  /** What is said beside the input, and whether that is still there with the keyboard in it. */
  const beside = async () => [await js(`document.querySelector('.bar [role="status"]')?.textContent`), !!await input()];
  press(wc, 'S', ['control']);
  await expectSoon('save:stuck:naming:fails', async () => { const [text, there] = await beside(); return [/保存できませんでした（\d+:\d+:\d+）$/.test(text), there]; }, [true, true]);
  answers.write = real.write;
  press(wc, 'S', ['control']);
  await expectSoon('save:stuck:naming:saved', async () => [await beside(), await status(), disk('docs/b.md') === await text()], [['', true], '保存済み', true]);
  // In the middle of a conversion in the input, something else writes the file.
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  await js(`(() => { const i = document.querySelector('.bar input'); window.__converting = false; for (const [name, on] of [['compositionstart', true], ['compositionend', false]]) i.addEventListener(name, () => { window.__converting = on; }); i.select(); })()`);
  await wc.debugger.sendCommand('Input.imeSetComposition', { text: 'べつの', selectionStart: 3, selectionEnd: 3 });
  const converting = () => js(`[document.querySelector('.bar input')?.value, window.__converting]`);
  await expectSoon('save:stuck:naming:converting', converting, ['べつの', true]);
  await type('外');
  put('docs/b.md', '# 外\n');
  notice('docs/b.md');
  const CHANGED = 'このノートは外で変更されました。Esc でやめると、読み直すか、自分の内容を残すかを選べます';
  await expectSoon('save:stuck:naming:converting:changed', async () => [await beside(), await converting()], [[CHANGED, true], ['べつの', true]]);
  await wc.debugger.sendCommand('Input.insertText', { text: '別の' });
  await expectSoon('save:stuck:naming:converting:confirmed', async () => [await beside(), await converting()], [[CHANGED, true], ['別の', false]]);
  press(wc, 'S', ['control']);
  await expectSoon('save:stuck:naming:changed', beside, [CHANGED, true]);
  await shot(wc, 'bar-name-changed');
  press(wc, 'S', ['control']);
  await sleep(500);
  check('save:stuck:naming:changed:not-overwritten', disk('docs/b.md') === '# 外\n' && JSON.stringify(await beside()) === JSON.stringify([CHANGED, true]), JSON.stringify([disk('docs/b.md'), await beside()]));
  await keys('Escape');
  await expectSoon('save:stuck:naming:changed:asked', async () => [await bar(), await buttons(), (await text()).includes('外')], ['changed', ['読み直す', '自分の内容を残す'], true]);
  put('docs/b.md', b);
  await debug('barAction', 'reload');
  await expectSoon('save:stuck:naming:over', async () => [await bar(), await text(), await status()], [null, b, '保存済み']);
  await failLogged('save:stuck:naming');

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

  // --- Where one wanted to go is renamed or deleted: the note stays ---
  answers.trash = async (_e, rel) => { fs.rmSync(path.join(dir, rel)); return true; };
  for (const [action, target, name] of [['rename', 'windows.md', 'moved.md'], ['delete', 'moved.md']]) {
    unlock = lock('docs');
    await type('行');
    await until(bar, Boolean);
    await click(wc, row(target));
    await expectSoon(`save:stuck:target:${action}:leave`, message, CHOOSE);
    await debug('treeAction', action, target, name);
    check(`save:stuck:target:${action}:done`, disk(target) === null, 'it is still there');
    unlock();
    await js(`document.querySelector('.bar button').click()`);
    await expectSoon(`save:stuck:target:${action}:saved`, async () => [await bar(), await status()], [null, '保存済み']);
    await sleep(300);
    check(`save:stuck:target:${action}`, await file() === 'docs/b.md', await file());
  }
  answers.trash = real.trash;
  await failLogged('save:stuck:target');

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

  // --- Two presses on "try again" open the other folder once ---
  const pick = (folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    menuItem(wc, 'ファイル', 'フォルダを開く…');
  };
  pick(dir);
  await expectSoon('save:stuck:twice:back', async () => (await debug('state')).tree.includes('README.md'), true);
  unlock = lock('docs');
  await debug('open', 'docs/b.md');
  await type('八');
  await until(bar, Boolean);
  pick(path.join(dir, '..', 'other'));
  await expectSoon('save:stuck:twice:leave', message, CHOOSE);
  unlock();
  const opens = counted('openPicked');
  await js(`(() => { const again = document.querySelector('.bar button'); again.click(); again.click(); })()`);
  await expectSoon('save:stuck:twice', async () => [(await debug('state')).tree, disk('docs/b.md').includes('八')], [['other.md'], true]);
  await sleep(500);
  check('save:stuck:twice:once', opens.count() === 1 && await message() === '', `${opens.count()} times, ${await message()}`);
  opens.stop();
  await failLogged('save:stuck:twice');
};
