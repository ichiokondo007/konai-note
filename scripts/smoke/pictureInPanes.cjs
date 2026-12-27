// The step view, the last start: a picture is pasted while the panes of the note are about to be made anew, for another
// view or as the file was changed outside. It gets into the note first, or the person is told why it does not. See main.cjs.
const fs = require('node:fs');
const path = require('node:path');

const PNG = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')];
const BODY = '# P\n\n*   a\\-b\n*   c\n\none';
const FAILED = '画像を入れられませんでした';

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.pictureInPanes = ({ answers, check, expectSoon, noteTools, until }) => async (debug, js, wc, logged) => {
  const { dir, disk, put, type, bar, file, status, message, text } = noteTools('panes', debug, js);
  const real = { ...answers };
  const viewNow = async () => (await debug('state')).view;
  const link = (name) => `![${name}.png](asset/${name}.png)`;
  const pictures = (name) => fs.readdirSync(path.join(dir, 'asset')).filter((one) => one.startsWith(name)).join();

  /** Opens a new note in view, and has every picture wait; gives what lets the one go that is pasted by paste. */
  async function open(id, name, view, made) {
    put(`${name}.md`, `${BODY}\n`);
    await debug('open', `${name}.md`);
    await debug('setView', view);
    await expectSoon(`${id}:opened`, async () => [await file(), await status(), await viewNow()], [`${name}.md`, '保存済み', view]);
    let letMake = null;
    answers.createFile = async (...args) => {
      await new Promise((resolve) => { letMake = resolve; });
      if (!made) throw new Error('picture on purpose');
      return real.createFile(...args);
    };
    return {
      paste: async () => {
        await debug('paste', PNG, `${name}.png`);
        await until(() => letMake, Boolean);
      },
      letGo: () => letMake(),
    };
  }

  // --- Another view, while the save before it is written ---
  for (const view of ['source', 'split']) for (const made of [true, false]) {
    const name = `${view}-${made ? 'made' : 'failed'}`;
    const id = `view:late-picture:${name}`;
    const picture = await open(id, name, 'preview', made);
    let letWrite = null;
    answers.write = async (...args) => {
      if (!letWrite) await new Promise((resolve) => { letWrite = resolve; });
      return real.write(...args);
    };
    await type('打');
    const over = debug('setView', view);
    await until(() => letWrite, Boolean);
    await picture.paste();
    letWrite();
    check(`${id}:waits`, await until(viewNow, (now) => now === view, 5) === 'preview', 'the preview went without its picture');
    picture.letGo();
    await over;
    await expectSoon(id, async () => [await viewNow(), await status(), disk(`${name}.md`) === await text()], [view, '保存済み', true]);
    const now = disk(`${name}.md`);
    check(`${id}:text`, now.startsWith(`${BODY}打`) && now.split('![').length === (made ? 2 : 1) && now.includes(link(name)) === made, JSON.stringify(now));
    check(`${id}:file`, pictures(name) === (made ? `${name}.png` : ''), pictures(name));
    await expectSoon(`${id}:told`, message, made ? '' : FAILED);
    if (!made) await logged(`${id}:logged`, /picture on purpose/);
    Object.assign(answers, real);
  }

  // --- The file is another one by now, and the note cannot stay as it is: the person is asked, as after typing ---
  /** shown is what is there when the file is shown as it is by then. */
  async function changed(name, made, content, shown) {
    const id = `view:late-picture:${name}`;
    const picture = await open(id, name, 'preview', made);
    const reads = [];
    answers.read = async (e, rel, ...rest) => {
      const answer = await real.read(e, rel, ...rest);
      // It is looked at, and then read as a whole.
      if (rel === `${name}.md` && reads.length < 2) await new Promise((resolve) => { reads.push(resolve); });
      return answer;
    };
    put(`${name}.md`, content);
    wc.send('changed', [`${name}.md`]);
    await until(() => reads.length, (n) => n === 1);
    reads[0]();
    await until(() => reads.length, (n) => n === 2);
    await picture.paste();
    reads[1]();
    await until(async () => (await debug('state')).text?.startsWith(BODY), (stays) => !stays, 5);
    check(`${id}:waits`, (await text())?.startsWith(BODY), 'the note went without its picture');
    picture.letGo();
    const state = async () => { const now = await debug('state'); return [now.kind, now.view, now.text?.length ?? null]; };
    if (made) {
      await expectSoon(`${id}:asks`, async () => [await bar(), await viewNow(), await text()], ['changed', 'preview', `${link(name)}\n\n${BODY}\n`]);
      await debug('barAction', 'reload').catch(() => {});
    }
    await expectSoon(id, state, shown);
    check(`${id}:not-written`, fs.readFileSync(path.join(dir, `${name}.md`)).equals(Buffer.from(content)), 'the file was written');
    check(`${id}:file`, pictures(name) === (made ? `${name}.png` : ''), pictures(name));
    if (!made) {
      await expectSoon(`${id}:told`, message, FAILED);
      await logged(`${id}:logged`, /picture on purpose/);
    }
    Object.assign(answers, real);
  }
  // Too large for the preview.
  const large = `# L\n\n${'a line of a note that has grown\n'.repeat(40000)}`;
  for (const made of [true, false]) await changed(`large-${made ? 'made' : 'failed'}`, made, large, ['markdown', 'source', large.length]);
  // No text any more.
  for (const made of [true, false]) await changed(`binary-${made ? 'made' : 'failed'}`, made, Buffer.from([0, 1, 2, 0, 255]), ['binary', 'preview', null]);
};
