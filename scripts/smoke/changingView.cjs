// The step view, the second start: a note is deleted while it is on its way to another view, and the next one is open by
// the time that is over. Nothing of it is said or done in the next note. See main.cjs.
/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.changingView = ({ answers, check, expectSoon, kept, menuItem, noteTools, until }) => async (debug, js, wc, logged) => {
  const { disk, type, file, dirty, status, message } = noteTools('changing', debug, js);
  const real = { ...answers };
  const viewNow = async () => (await debug('state')).view;
  const NEXT = 'large.md';

  /** Holds the answers for path from now on, each until it is let go. The answer itself is of the time it was asked for. */
  function hold(name, path) {
    const held = [];
    answers[name] = async (e, rel, ...rest) => {
      const answer = await real[name](e, rel, ...rest);
      if (rel === path) await new Promise((resolve) => { held.push(resolve); });
      return answer;
    };
    return { there: (count) => until(() => held.length, (n) => n >= count), letGo: (i) => held[i]?.(), get count() { return held.length; } };
  }

  /** The next note, with the cursor at its end. */
  async function openNext(id) {
    await debug('open', NEXT);
    await type('終');
    await expectSoon(`${id}:next`, async () => [await file(), await viewNow(), await status(), disk(NEXT).endsWith('終')], [NEXT, 'source', '保存済み', true]);
  }

  // --- The view fails for the note that is gone ---
  await debug('open', 'failing.md');
  await debug('setView', 'source');
  await type('打');
  await expectSoon('view:changing:failed:opened', async () => [await viewNow(), await status(), disk('failing.md')?.includes('打')], ['source', '保存済み', true]);
  {
    const trash = hold('trash', 'failing.md');
    const over = debug('treeAction', 'delete', 'failing.md');
    await trash.there(1);
    // Nothing can be typed, but the menu bar is there.
    menuItem(wc, '編集', '元に戻す');
    await expectSoon('view:changing:failed:undone', dirty, true);
    const read = hold('read', 'failing.md');
    menuItem(wc, '表示', 'プレビュー');
    await read.there(1);
    menuItem(wc, '編集', 'やり直す');
    await expectSoon('view:changing:failed:held', async () => [read.count, trash.count, (await debug('state')).text.includes('打')], [1, 1, true]);
    // What the state gave is the text that is known; this one has to be asked for.
    menuItem(wc, '編集', '元に戻す');
    trash.letGo(0);
    await over;
    await openNext('view:changing:failed');
    read.letGo(0);
    await logged('view:changing:failed:logged', /TypeError/);
    check('view:changing:failed:not-told', await message() === '', await message());
    Object.assign(answers, real);
  }

  // --- The front matter of the note that is gone was to be seen ---
  await debug('open', 'front.md');
  await debug('setView', 'preview');
  await expectSoon('view:changing:front-matter:opened', async () => [await file(), await viewNow(), await status(), kept().view], ['front.md', 'preview', '保存済み', 'preview']);
  {
    const write = hold('write', 'front.md');
    await type('打');
    const trash = hold('trash', 'front.md');
    const over = debug('treeAction', 'delete', 'front.md');
    await write.there(1);
    // Before the view is changed, the file is looked at.
    const read = hold('read', 'front.md');
    wc.send('changed', ['front.md']);
    await js(`document.querySelector('.content .front-matter button').click()`);
    // Not into the trash before it was read.
    const { trash: intoTrash } = answers;
    answers.trash = async (...args) => {
      await read.there(1);
      return intoTrash(...args);
    };
    write.letGo(0);
    await trash.there(1);
    menuItem(wc, '編集', '元に戻す');
    await expectSoon('view:changing:front-matter:held', async () => [read.count, trash.count, await dirty(), await viewNow()], [1, 1, true, 'preview']);
    read.letGo(0);
    await read.there(2);
    trash.letGo(0);
    await over;
    await openNext('view:changing:front-matter');
    check('view:changing:front-matter:still-held', read.count === 2 && kept().view === 'preview', `${read.count}, ${kept().view}`);
    read.letGo(1);
    // By that it is seen that the view was changed; what comes after it follows at once.
    await expectSoon('view:changing:front-matter:over', () => kept().view, 'source');
    await js(`document.querySelector('.source .cm-content').focus()`);
    // The editor puts the cursor there a moment after it has the keyboard.
    await expectSoon('view:changing:front-matter:keyboard', () => js(`document.querySelector('.source .cm-content').contains(getSelection().anchorNode)`), true);
    await js(`document.execCommand('insertText', false, '印')`);
    const { text } = await until(() => debug('state'), (state) => state.text.includes('印'));
    check('view:changing:front-matter:cursor', text.endsWith('終印'), `at ${text.indexOf('印')} of ${text.length}`);
    Object.assign(answers, real);
  }
};
