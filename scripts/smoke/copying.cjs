// The step images, the last start: a picture is copied from its card and pasted into a note, which gets a link to it and
// not a second file; in another folder, a copy. And what other apps could put into the clipboard to look like that. See
// main.cjs.
const electron = require('electron');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ownClipboard } = require('./desktop.cjs');

const COPIED = '画像をコピーしました';
const FOR_NOTES = '画像をコピーしました。ノートには貼れますが、ほかのアプリには貼れないことがあります';
const NOT_COPIED = 'コピーできませんでした';

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.copying = ({ answers, check, click, dialog, expectSoon, menuItem, noteTools, press, shot, sleep, typingTools, until }) => async (debug, js, wc, logged) => {
  const { dir, disk, put, type, text, dirty, message } = noteTools('copying', debug, js);
  const other = path.join(dir, '..', 'copying-other');
  const { select } = typingTools(js, wc);
  const files = (folder = dir) => fs.readdirSync(path.join(folder, 'asset')).sort();
  const bytes = (rel, folder = dir) => fs.readFileSync(path.join(folder, ...rel.split('/')));
  const remove = (rel) => fs.rmSync(path.join(dir, rel), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  const TIME = /image-\d{8}-\d{6}(-\d+)?/g;

  // --- What is pasted, as the page gets it ---
  const folder = createHash('sha256').update(fs.realpathSync.native(dir)).digest('hex').slice(0, 16);
  const PNG = bytes('pics/shot.png').toString('base64');
  const picture = (mark, src = `data:image/png;base64,${PNG}`) => `<img src="${src}" data-konai-note="${mark}">`;
  /** Pastes into what is typed in. A file of it comes too, as the browser makes one: never to be taken when the HTML is ours. */
  const pasteHtml = (html, more = '') => js(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(['made by the browser'], 'image.png', { type: 'image/png' }));
    data.setData('text/html', ${JSON.stringify(html)});
    ${more}
    document.querySelector('.content :is(.source .cm-content, .ProseMirror)').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })()`);
  const NOTE = 'one two\n\nnext\n';
  let notes = 0;
  /** Opens a new note in a view, with the cursor after its first word. */
  const open = async (view = 'preview', at = '') => {
    const name = `${at}n${++notes}.md`;
    put(name, NOTE);
    await debug('open', name);
    await debug('setView', view);
    if (view === 'preview') await select('p', 3);
    else {
      await js(`document.querySelector('.source .cm-content').focus()`);
      press(wc, 'Home', ['control']);
      for (let i = 0; i < 3; i++) press(wc, 'Right');
      await until(() => js(`getSelection().focusOffset`), (offset) => offset === 3);
      await sleep(150);
    }
    return name;
  };
  const withLink = (view, link, body = NOTE) => body.replace('one two', view === 'preview' ? `one\n\n${link}\n\ntwo` : `one${link} two`);

  const before = files();
  for (const view of ['preview', 'source']) {
    // As Windows gives it.
    let note = await open(view);
    await pasteHtml(`<html>\r\n<body>\r\n<!--StartFragment-->${picture(`${folder}/pics/shot.png`)}<!--EndFragment-->\r\n</body>\r\n</html>`);
    await expectSoon(`images:copied:${view}:link`, async () => [disk(note), files(), await dirty()], [withLink(view, '![shot.png](pics/shot.png)'), before, false]);

    // --- Marks that are not to be believed: no link, but the picture that is in them ---
    for (const [name, mark, called] of [
      ['folder', '0123456789abcdef/pics/shot.png', 'shot-2.png'], ['outside', `${folder}/../copying-other/asset/theirs.png`, 'theirs.png'], ['round', `${folder}/asset/../pics/shot.png`, 'shot-3.png'],
      ['script', `${folder}/asset/x.sh`, 'image-T.png'], ['gone', `${folder}/pics/none.png`, 'none.png'], ['nothing', '', 'image-T.png'],
    ]) {
      const html = picture(mark);
      await expectSoon(`images:copied:${view}:forged:${name}:null`, () => js(`konaiNote.copiedPicture(${JSON.stringify(html)})`), null);
      note = await open(view);
      await pasteHtml(html);
      const added = () => files().filter((one) => !before.includes(one));
      await expectSoon(`images:copied:${view}:forged:${name}`, async () => [disk(note).replaceAll(TIME, 'image-T'), added().map((one) => one.replace(TIME, 'image-T')).includes(called), await dirty()], [withLink(view, `![${called}](asset/${called})`), true, false]);
      check(`images:copied:${view}:forged:${name}:bytes`, added().every((one) => bytes(`asset/${one}`).equals(bytes('pics/shot.png'))), 'it is another picture');
    }
    for (const one of files()) if (!before.includes(one)) remove(`asset/${one}`);
  }

  // --- Names that mean something in Markdown: the picture is shown, wherever it was pasted ---
  // Windows has no names with a line break.
  const odd = ['&copy;x.png', ...(process.platform === 'win32' ? [] : ['a\nb.png', 'a\n\n# b.png'])];
  for (const [i, name] of odd.entries()) {
    put(`odd/${name}`, bytes('pics/shot.png'));
    for (const view of ['preview', 'source']) {
      const note = await open(view);
      await pasteHtml(picture(`${folder}/odd/${name.replaceAll('&', '&amp;')}`));
      await until(() => disk(note), (body) => body.includes(']('));
      await debug('setView', 'split');
      await expectSoon(`images:copied:${view}:odd-name:${i}`, async () => [await js(`[...document.querySelectorAll('.content .note-scroll .ProseMirror img:not(.ProseMirror-separator)')].map((img) => img.complete && [img.naturalWidth, img.getAttribute('src').split(':')[0]])`), await dirty(), files()], [[[64, 'konai-asset']], false, before]);
      if (view === 'source') check(`images:copied:source:odd-name:${i}:written`, /^one!\[.+\]\(odd\/.+\) two\n\nnext\n$/.test(disk(note)), JSON.stringify(disk(note)));
      await debug('setView', 'preview');
    }
  }

  // --- More than the picture, or no picture in it: pasted as ever, and no text is lost ---
  const mark = picture(`${folder}/pics/shot.png`);
  for (const [name, html, plain, words] of [
    ['text', `<p>前の文 ${mark} 後の文</p>`, '前の文 後の文', ['前の文', '後の文']],
    ['text-after', `${mark}すぐ後の文`, 'すぐ後の文', ['すぐ後の文']],
    ['table', `${mark}<table><tr><td>表の文字</td></tr></table>`, '表の文字', ['表の文字']],
    ['of-it', '<p>data-konai-note="x" の話</p>', 'data-konai-note="x" の話', ['の話']],
    ['browser', '<meta charset="utf-8"><p>ブラウザの<b>文</b></p>', 'ブラウザの文', ['ブラウザの', '文']],
  ]) for (const view of ['preview', 'source']) {
    const note = await open(view);
    await pasteHtml(html, `data.setData('text/plain', ${JSON.stringify(plain)});`);
    await expectSoon(`images:copied:${view}:mixed:${name}`, async () => [words.every((word) => disk(note).includes(word)), disk(note).includes('](pics/shot.png)'), files(), await dirty()], [true, false, before, false]);
  }
  // Two of them are not one; and one that leads to the internet is not taken by its mark. The file that came with it is.
  for (const [name, html] of [['two', mark + mark], ['http', picture(`${folder}/pics/shot.png`, 'https://example.com/a.png')]]) {
    const note = await open();
    await pasteHtml(html);
    await expectSoon(`images:copied:not-one:${name}`, () => disk(note).replaceAll(TIME, 'image-T'), withLink('preview', '![image-T.png](asset/image-T.png)'));
  }
  for (const one of files()) if (!before.includes(one)) remove(`asset/${one}`);

  // --- Too large for a copy, and one that is broken off ---
  let note = await open();
  await js(`window.__large = '<img src="data:image/png;base64,' + 'A'.repeat(${Math.ceil((20 * 1024 * 1024 + 3) / 3) * 4}) + '" data-konai-note="0123456789abcdef/a.png">'; 0`);
  await js(`(() => { const data = new DataTransfer(); data.setData('text/html', window.__large); delete window.__large; document.querySelector('.content .ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
  await expectSoon('images:copied:too-large', async () => [await message(), disk(note), files()], ['20 MB を超える画像は、ノートに入れられません', NOTE, before]);
  await pasteHtml(picture('0123456789abcdef/a.png', 'data:image/png;base64,A'));
  // By its length, before it is decoded: the last letter is none of base64.
  note = await open();
  await js(`(() => { const data = new DataTransfer(); data.setData('text/html', '<img src="data:image/png;base64,' + 'A'.repeat(${Math.ceil((20 * 1024 * 1024 + 3) / 3) * 4}) + '!" data-konai-note="0123456789abcdef/a.png">'); document.querySelector('.content .ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
  await expectSoon('images:copied:too-large:by-its-length', async () => [await message(), disk(note), files()], ['20 MB を超える画像は、ノートに入れられません', NOTE, before]);
  // What is said to be a picture, and is none.
  for (const [name, data] of [['empty', ''], ['program', Buffer.from('MZ this is a program').toString('base64')]]) {
    note = await open();
    await pasteHtml(picture(`0123456789abcdef/${name}.png`, `data:image/png;base64,${data}`));
    await expectSoon(`images:copied:no-picture:${name}`, async () => [await message(), disk(note), files()], ['画像ではないファイルは、ノートに入れられません', NOTE, before]);
  }
  // A JPEG that is called .png is a picture all the same, and keeps its name, as when the file is pasted.
  note = await open();
  await pasteHtml(picture('0123456789abcdef/other-kind.png', `data:image/png;base64,${bytes('pics/photo.jpg').toString('base64')}`));
  await expectSoon('images:copied:other-kind', async () => [await message(), disk(note), files().includes('other-kind.png') && bytes('asset/other-kind.png').equals(bytes('pics/photo.jpg'))], ['', withLink('preview', '![other-kind.png](asset/other-kind.png)'), true]);
  remove('asset/other-kind.png');
  note = await open();
  await pasteHtml(picture('0123456789abcdef/a.png', 'data:image/png;base64,A'));
  await expectSoon('images:copied:broken-off', async () => [await message(), await text(), files()], ['画像を入れられませんでした', NOTE, before]);
  await logged('images:copied:broken-off:logged', /base64|SyntaxError/i);

  // --- The note is left before the main process has answered: the link is in that note ---
  const { copiedPicture } = answers;
  answers.copiedPicture = async (...args) => { await sleep(500); return copiedPicture(...args); };
  note = await open();
  await pasteHtml(mark);
  const next = await open();
  await expectSoon('images:copied:left-at-once', () => [disk(note), disk(next)], [withLink('preview', '![shot.png](pics/shot.png)'), NOTE]);
  answers.copiedPicture = copiedPicture;

  // --- From the card, by way of the clipboard ---
  const card = (p) => `.card[data-path="${p}"]`;
  const menu = () => js(`[...document.querySelectorAll('.context-menu .label')].map((e) => e.textContent)`);
  const showCards = async (p) => {
    const name = `.tree [data-path="${p}"] span:last-child`;
    await until(() => js(`!!document.querySelector('${name}')`), Boolean);
    await js(`document.querySelector('${name}').scrollIntoView({ block: 'nearest' })`);
    await click(wc, name);
    await until(async () => (await debug('state')).file, (now) => now === p);
    await until(() => js(`document.querySelectorAll('.card').length`), Boolean);
  };
  const menuOf = async (p) => {
    await js(`document.querySelector('${card(p)}').scrollIntoView({ block: 'center' })`);
    await click(wc, card(p), 'right');
  };
  await showCards('pics');
  await menuOf('pics/shot.png');
  await expectSoon('images:copy:menu', menu, ['コピー']);
  await shot(wc, 'copy-menu');
  press(wc, 'Escape');

  // --- It takes long, and the person has gone on: what is said there of the note stays, but a failure is told ---
  const { copyPicture } = answers;
  const GONE_WRONG = '画像を入れられませんでした';
  for (const [name, goesWrong, fails, said] of [['note', true, false, GONE_WRONG], ['note:failed', true, true, NOT_COPIED], ['note:quiet', false, false, COPIED]]) {
    let end = null;
    answers.copyPicture = () => new Promise((resolve, reject) => { end = fails ? () => reject(new Error('copy on purpose')) : () => resolve('copied'); });
    await showCards('pics');
    await menuOf('pics/shot.png');
    await until(menu, (labels) => labels.length === 1);
    await click(wc, '.context-menu button');
    await until(() => end, Boolean);
    await open();
    if (goesWrong) {
      await pasteHtml(picture('0123456789abcdef/a.png', 'data:image/png;base64,A'));
      await expectSoon(`images:copy:late:${name}:before`, message, GONE_WRONG);
      await logged(`images:copy:late:${name}:logged`, /base64|SyntaxError/i);
    }
    end();
    await sleep(300);
    await expectSoon(`images:copy:late:${name}`, message, said);
    if (fails) await logged(`images:copy:late:${name}:failure:logged`, /copy on purpose/);
  }
  // Two copies: what is said in the end is about the last one, which is in the clipboard.
  const ends = [];
  answers.copyPicture = () => new Promise((resolve) => { ends.push(resolve); });
  await showCards('pics');
  for (const [i, name] of ['shot.png', 'plan.svg'].entries()) {
    await menuOf(`pics/${name}`);
    await until(menu, (labels) => labels.length === 1);
    await click(wc, '.context-menu button');
    await until(() => ends.length, (count) => count === i + 1);
  }
  await open();
  ends[0]('copied');
  await expectSoon('images:copy:late:two:first', message, COPIED);
  ends[1]('noteOnly');
  await expectSoon('images:copy:late:two', message, FOR_NOTES);
  answers.copyPicture = copyPicture;

  // On a person's Windows nothing more: the clipboard is theirs.
  if (!ownClipboard) return;
  const { clipboard } = electron;
  /** The types of what is in the clipboard. */
  const types = async () => (await clipboard.read()).flatMap((item) => item.types).filter((one) => /^(text\/html|text\/plain|image\/png)$/.test(one)).sort();
  /** Copies by the menu of the card, and waits until that is said. */
  const copy = async (p, said = COPIED) => {
    await clipboard.writeText('-');
    await showCards(path.posix.dirname(p));
    await menuOf(p);
    await until(menu, (labels) => labels.includes('コピー'));
    await click(wc, '.context-menu button');
    await expectSoon(`images:copy:${path.posix.basename(p)}:said`, message, said);
  };
  const paste = () => {
    wc.focus();
    wc.paste();
  };
  const KINDS = [['shot.png', COPIED], ['photo.jpg', COPIED], ['図 1&2.png', COPIED], ['plan.svg', FOR_NOTES], ['moving.gif', FOR_NOTES], ['broken.png', FOR_NOTES]];
  for (const [name, said] of KINDS) {
    await copy(`pics/${name}`, said);
    await expectSoon(`images:copy:${name}:clipboard`, types, said === COPIED ? ['image/png', 'text/html'] : ['text/html']);
    const link = `![${name}](pics/${name.replaceAll(' ', '%20')})`;
    for (const view of name === 'shot.png' || name === 'plan.svg' ? ['preview', 'source'] : ['preview']) {
      note = await open(view);
      // Typed right before: undone by itself.
      await type('字');
      const typed = await text();
      await (view === 'preview' ? select('p', 3) : js(`(() => { const line = document.querySelector('.source .cm-line').firstChild; getSelection().collapse(line, 3); })()`).then(() => sleep(150)));
      paste();
      await expectSoon(`images:copy:${name}:${view}`, async () => [disk(note), files(), await dirty(), await message()], [withLink(view, link, typed), before, false, '']);
      menuItem(wc, '編集', '元に戻す');
      await expectSoon(`images:copy:${name}:${view}:undone`, async () => [await text(), files()], [typed, before]);
    }
  }
  // Turned by its EXIF, which only the page goes by: no PNG that lies on its side. And a large PNG is not looked through.
  for (const [name, said] of [['turned.jpg', FOR_NOTES], ['upright.jpg', COPIED], ['broken.jpg', FOR_NOTES], ['large.png', COPIED]]) {
    await copy(`heavy/${name}`, said);
    if (name !== 'large.png') await expectSoon(`images:copy:${name}:clipboard`, types, said === COPIED ? ['image/png', 'text/html'] : ['text/html']);
  }
  // By its pixels, not by its bytes: to make a PNG of it would hold the main process up.
  // As phones and cameras make them, and a little over the limit.
  for (const [name, width, height, how, kinds] of [['usual.jpg', 4032, 3024, 'copied', 'image/png,text/html'], ['wide.jpg', 4001, 3125, 'noteOnly', 'text/html']]) {
    put(`heavy/${name}`, electron.nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 0x99), { width, height }).toJPEG(80));
    const got = await js(`konaiNote.copyPicture('heavy/${name}')`);
    check(`images:copy:${name}`, got === how && String(await types()) === kinds, `${got}, ${await types()}`);
  }
  // From a folder below, and in a cell of a table.
  await copy('pics/shot.png');
  note = await open('preview', 'docs/');
  paste();
  await expectSoon('images:copy:from-below', () => [disk(note), files()], [withLink('preview', '![shot.png](../pics/shot.png)'), before]);
  for (const view of ['preview', 'source']) {
    put('table.md', '| a | b |\n| - | - |\n| x | y |\n');
    await debug('open', 'table.md');
    await debug('setView', view);
    if (view === 'preview') await js(`(() => { const cell = document.querySelector('.content td'); getSelection().collapse(cell.querySelector('p') ?? cell, 0); document.querySelector('.content .ProseMirror').focus(); })()`);
    else {
      await js(`document.querySelector('.source .cm-content').focus()`);
      press(wc, 'Home', ['control']);
      for (const key of ['Down', 'Down', 'Right', 'Right']) press(wc, key);
    }
    await sleep(200);
    paste();
    // How wide the columns are written does not matter.
    await expectSoon(`images:copy:table:${view}`, () => [disk('table.md').replace(/ +/g, ' ').replace(/-+/g, '-'), files()], ['| a | b |\n| - | - |\n| ![shot.png](pics/shot.png)x | y |\n', before]);
    await debug('open', next);
  }
  await debug('setView', 'preview');

  // --- By the keys ---
  await showCards('pics');
  await clipboard.writeText('-');
  await js(`document.querySelector('${card('pics/shot.png')}').focus()`);
  press(wc, 'F10', ['shift']);
  await expectSoon('images:copy:keys:menu', menu, ['コピー']);
  press(wc, 'Down');
  for (const kind of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type: kind, keyCode: kind === 'char' ? '\r' : 'Enter' });
  await expectSoon('images:copy:keys', async () => [await message(), await types(), await js(`document.activeElement.dataset.path`)], [COPIED, ['image/png', 'text/html'], 'pics/shot.png']);

  // --- What the page may not have copied, and what cannot be: the clipboard stays as it is ---
  await clipboard.writeText('mine');
  const refused = await js(`Promise.all(['../copying-other/asset/theirs.png', 'asset/x.sh', 'n1.md', 'pics', 'pics/none.png', ''].map((p) => konaiNote.copyPicture(p).then(() => p, () => 'refused')))`);
  check('images:copy:refused', refused.every((one) => one === 'refused') && await clipboard.readText() === 'mine', JSON.stringify([refused, await clipboard.readText()]));
  put('pics/late.png', bytes('pics/shot.png'));
  await debug('open', next);
  await showCards('pics');
  await menuOf('pics/late.png');
  await until(menu, (labels) => labels.length === 1);
  remove('pics/late.png');
  await click(wc, '.context-menu button');
  await expectSoon('images:copy:failed', async () => [await message(), await clipboard.readText()], [NOT_COPIED, 'mine']);
  await logged('images:copy:failed:logged', /no picture to copy/);
  // The last one that was asked for is there in the end, also when the one before it takes longer.
  put('pics/late.png', electron.nativeImage.createFromBitmap(Buffer.from(Array.from({ length: 1000 * 1000 * 4 }, (_, i) => (i * 2654435761) >>> 24)), { width: 1000, height: 1000 }).toPNG());
  const both = await js(`Promise.all(['pics/late.png', 'pics/plan.svg'].map((p) => konaiNote.copyPicture(p)))`);
  check('images:copy:last-one', both.join() === 'copied,noteOnly' && String(await types()) === 'text/html', `${both}, ${await types()}`);

  // --- Deleted after it was copied: a copy goes in, under its name ---
  for (const [name, view] of [['late.png', 'preview'], ['late.svg', 'source']]) {
    put(`pics/${name}`, bytes(name === 'late.png' ? 'pics/shot.png' : 'pics/plan.svg'));
    const was = bytes(`pics/${name}`);
    await debug('open', next);
    await copy(`pics/${name}`, name === 'late.png' ? COPIED : FOR_NOTES);
    remove(`pics/${name}`);
    note = await open(view);
    paste();
    await expectSoon(`images:copy:deleted:${view}`, () => [disk(note), bytes(`asset/${name}`).equals(was)], [withLink(view, `![${name}](asset/${name})`), true]);
  }

  // --- Into another folder ---
  await copy('pics/図 1&2.png');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [other] });
  menuItem(wc, 'ファイル', 'フォルダを開く…');
  await until(async () => (await debug('state')).tree, (tree) => tree.includes('p.md'));
  for (const [file, view, called] of [['p.md', 'preview', '図 1&2.png'], ['s.md', 'source', '図 1&2-2.png']]) {
    await debug('open', file);
    await debug('setView', view);
    await js(`document.querySelector('.content :is(.source .cm-content, .ProseMirror)').focus()`);
    await sleep(200);
    paste();
    await expectSoon(`images:copy:other-folder:${view}`, () => [fs.readFileSync(path.join(other, file), 'utf8').includes(`![${called}](asset/${called.replaceAll(' ', '%20')})`), files(other).includes(called) && bytes(`asset/${called}`, other).equals(bytes('pics/図 1&2.png'))], [true, true]);
  }
  await debug('setView', 'preview');
};
