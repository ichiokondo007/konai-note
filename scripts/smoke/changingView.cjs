// The step view, the second start: a note is renamed or deleted, and undo is asked for from the menu bar or its view is
// changed meanwhile. Nothing of that is lost, or said and done in the next note. See main.cjs.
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

  // --- Undo while the note gets another name: what it changes would be saved nowhere ---
  for (const view of ['preview', 'source']) {
    const id = `view:changing:rename:${view}`;
    const [from, to] = [`${view}.md`, `${view}-2.md`];
    const undone = `# ${view}\n\none\n`;
    await debug('open', from);
    await debug('setView', view);
    await type('打');
    await expectSoon(`${id}:opened`, async () => [await viewNow(), await status(), disk(from)?.includes('打')], [view, '保存済み', true]);
    const saved = disk(from);
    const steps = async (when) => {
      for (const step of ['元に戻す', 'やり直す', '元に戻す']) {
        // The keyboard is in the input for the name, and undo would be for that.
        await js('document.activeElement.blur()');
        menuItem(wc, '編集', step);
        check(`${id}:${when}:${step}`, await until(dirty, Boolean, 3) === false && (await debug('state')).text === saved, JSON.stringify((await debug('state')).text));
      }
    };
    // It fails: the note is there as before, and undo works again.
    let fail = null;
    answers.rename = () => new Promise((_resolve, reject) => { fail = () => reject(new Error('rename on purpose')); });
    const failed = debug('treeAction', 'rename', from, to);
    await until(() => fail, Boolean);
    await steps('failing');
    fail();
    await failed;
    await logged(`${id}:failed:logged`, /rename on purpose/);
    await js('document.activeElement.blur()');
    menuItem(wc, '編集', '元に戻す');
    await expectSoon(`${id}:failed:undo`, async () => [await status(), disk(from)], ['保存済み', undone]);
    menuItem(wc, '編集', 'やり直す');
    await expectSoon(`${id}:failed:redo`, async () => [await status(), disk(from)], ['保存済み', saved]);
    Object.assign(answers, real);

    const held = hold('rename', from);
    const over = debug('treeAction', 'rename', from, to);
    await held.there(1);
    await steps('held');
    held.letGo(0);
    await over;
    await expectSoon(id, async () => [await file(), (await debug('state')).text, disk(to), disk(from)], [to, saved, saved, null]);
    Object.assign(answers, real);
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
    // Nothing can be typed now, and undo does nothing: no way of a person to this is known. The test types all the same.
    await type('続');
    await expectSoon('view:changing:failed:typed', dirty, true);
    const read = hold('read', 'failing.md');
    menuItem(wc, '表示', 'プレビュー');
    await read.there(1);
    await expectSoon('view:changing:failed:held', () => [read.count, trash.count], [1, 1]);
    // After the text was taken for the save: it has to be asked for again.
    await type('終');
    trash.letGo(0);
    await over;
    await openNext('view:changing:failed');
    let errors = 0;
    wc.on('console-message', (e) => { if (/TypeError/.test(e.message)) errors++; });
    read.letGo(0);
    // The save has failed as well, and says so first. What the choice of the view says comes with the second one.
    await expectSoon('view:changing:failed:over', () => errors, 2);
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
    // Before the view is changed, the file is looked at, and that takes long.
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
    await expectSoon('view:changing:front-matter:held', async () => [read.count, trash.count, await viewNow()], [1, 1, 'preview']);
    trash.letGo(0);
    await over;
    await openNext('view:changing:front-matter');
    check('view:changing:front-matter:still-held', read.count === 1 && kept().view === 'preview', `${read.count}, ${kept().view}`);
    read.letGo(0);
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
