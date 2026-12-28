// The step draw, its start `helped`: `/konai-draw` when konai-draw was not ready and the person has helped, by then maybe
// with another pane, and when they do not want the box any more that is about to come. See main.cjs and askingName.cjs.
const fs = require('node:fs');
const { answeringTools } = require('./askingName.cjs');
const { drawing, TRIES } = require('./draw.cjs');
const { insertingTools } = require('./insertingDraw.cjs');

const HELP = '# H\n\none\n\ntwo\n';
exports.helpedDrawFiles = () => ({
  'README.md': '# R\n', 'helped.md': HELP, 'esc.md': '# E\n', 'footnote.md': 'one[^1]\n\n[^1]: note\n\nend\n', 'asset/konai/Hoge.konai': drawing(0),
});

/** What it uses of main.cjs is given, as that holds the state of the run. */
exports.helpedDraw = (tools) => async (debug, js, wc) => {
  const { answers, check, click, expectSoon, menuItem, noteTools, press, sleep, typingTools, until } = tools;
  const { dir, disk, put, text } = noteTools('draw-helped', debug, js);
  const { select, typeKeys } = typingTools(js, wc);
  const { convert, enter, inNote, said, box, EMPTY, choose, atTheEnd, name } = insertingTools(tools, dir, debug, js, wc);
  const { real, wait, asked, answer, line } = answeringTools(tools, js);
  const files = () => fs.readdirSync(dir, { recursive: true }).sort().join();
  await debug('open', 'README.md');
  await debug('setView', 'preview');

  // --- They were told that konai-draw is missing or does not answer: what they wanted goes on when they have helped, as
  // long as the note is there, whatever pane it has by then ---
  answers.openDrawing = async () => 'opened';
  const helped = () => { answers.konaiDraw = async () => 'ready'; };
  answers.chooseKonaiDraw = async () => {
    helped();
    return { kind: 'ready', slow: false, isKept: true };
  };
  const button = () => js(`document.querySelector('.message button')?.textContent ?? null`);
  const byButton = async () => {
    // It asks again.
    helped();
    await js(`document.querySelector('.message button')?.click()`);
  };
  const byMenu = () => menuItem(wc, 'ファイル', 'konai-draw の場所…');
  const TOLD = { none: ['konai-draw が見つかりません', '場所を選ぶ…'], noAnswer: ['konai-draw が応答しません', 'もう一度'] };
  const told = async (how, file) => {
    put(file, HELP);
    answers.konaiDraw = async () => how;
    await debug('open', file);
    await atTheEnd();
    await choose();
    await until(button, (label) => label === TOLD[how][1], TRIES);
  };
  const saidOf = async (how) => [(await said()).startsWith(TOLD[how][0]), await button()];
  let round = 0;
  for (const how of ['none', 'noAnswer']) {
    for (const [way, help] of [['button', byButton], ['menu', byMenu]]) {
      for (const gone of ['outside', 'view']) {
        const id = `draw:helped:${how}:${gone}:${way}`;
        const file = `helped-${++round}.md`;
        await told(how, file);
        if (gone === 'outside') {
          put(file, HELP.replace('one', 'new'));
          await until(text, (now) => now.includes('new'), TRIES);
        } else {
          await debug('setView', 'source');
          // Another try would lead nowhere here. To choose a konai-draw is of use anywhere.
          await expectSoon(`${id}:source`, () => saidOf(how), [true, how === 'none' ? TOLD.none[1] : null]);
          await debug('setView', 'preview');
        }
        await expectSoon(`${id}:said`, () => saidOf(how), [true, TOLD[how][1]]);
        await select('p', 1);
        await help();
        await expectSoon(id, box, EMPTY, TRIES);
        await name(`助け${round}`);
        enter();
        const [first, rest] = gone === 'outside' ? ['n', 'ew'] : ['o', 'ne'];
        await expectSoon(`${id}:written`, () => disk(file), `# H\n\n${first}\n\n![助け${round}](asset/助け${round}.png)\n\n${rest}\n\ntwo\n`, TRIES);
      }
    }
  }
  // Helped in the source view, there is no place for it; nor in another note, nor when they are back from there.
  const made = files();
  for (const [how, help] of [['none', byButton], ['none', byMenu], ['noAnswer', byMenu]]) {
    const id = `draw:helped:${how}:${help === byMenu ? 'menu' : 'button'}`;
    await told(how, 'helped.md');
    await debug('setView', 'source');
    await help();
    await until(said, (now) => now === '', TRIES);
    await sleep(300);
    check(`${id}:in-source`, await box() === null && await said() === '' && await line() === null, JSON.stringify([await box(), await said(), await line()]));
    await debug('setView', 'preview');
    await sleep(300);
    check(`${id}:in-source:over`, await box() === null, 'a box');
    await told(how, 'helped.md');
    await debug('open', 'README.md');
    if (help === byMenu) await help();
    await sleep(300);
    check(`${id}:left`, await box() === null && await button() === null, JSON.stringify([await box(), await said()]));
    await debug('open', 'helped.md');
    await sleep(300);
    check(`${id}:left:back`, await box() === null && await button() === null, JSON.stringify([await box(), await said()]));
  }
  check('draw:helped:nothing-made', files() === made && disk('helped.md') === HELP, 'something was made');
  Object.assign(answers, real);

  // --- Esc while the box waits for a pause: they do not want it any more ---
  wait('konaiDraw');
  answers.openDrawing = async () => 'opened';
  // Keys that write nothing go on until Esc comes: there is no pause before it, however slow the computer is.
  const typeOn = () => js(`(() => {
    const at = document.querySelector('.content .ProseMirror');
    const type = () => at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
    type();
    const typing = setInterval(type, 50);
    document.addEventListener('keyup', function over(e) {
      if (e.key !== 'Escape') return;
      clearInterval(typing);
      document.removeEventListener('keyup', over, true);
    }, true);
  })()`);
  /** The answer is there, and the box waits. */
  const inPause = async (file, before = async () => {}) => {
    await debug('open', file);
    await atTheEnd();
    await choose();
    await asked();
    await before();
    await typeOn();
    await answer('ready');
    await until(line, (now) => now === null, TRIES);
    await sleep(200);
  };
  /** When the box came last. */
  const came = () => js('window.__came');
  await js(`(() => {
    window.__came = 0;
    let isThere = false;
    new MutationObserver(() => {
      const now = !!document.querySelector('.name-box');
      if (now && !isThere) window.__came = performance.now();
      isThere = now;
    }).observe(document.body, { childList: true, subtree: true });
  })()`);
  let last = await came();
  await inPause('esc.md');
  await typeKeys('ab');
  press(wc, 'Escape');
  await sleep(1800);
  check('draw:pause:esc', await came() === last && await box() === null, JSON.stringify(await box()));
  await typeKeys('cd');
  await expectSoon('draw:pause:esc:goes-on', async () => [disk('esc.md'), await inNote(), await said(), await line()], ['# E\n\nabcd\n', true, '', null]);
  // An Esc that is for something else is not for that.
  const isOpen = (selector) => () => js(`!!document.querySelector('${selector}')`);
  const SLASH = '.milkdown-slash-menu[data-show="true"]';
  const NOTES = '.milkdown-footnote-menu[data-show="true"]';
  for (const [what, open, isThere] of [
    ['slash', () => typeKeys('/'), isOpen(SLASH)],
    ['slash:before', null, isOpen(SLASH)],
    ['footnote', () => typeKeys('a[^'), isOpen(NOTES)],
    ['find', async () => { menuItem(wc, '編集', '検索'); await until(isOpen('.find-bar input:focus'), Boolean, TRIES); await click(wc, '.content .ProseMirror h1'); await until(inNote, Boolean, TRIES); }, isOpen('.find-bar')],
    ['find:input', () => menuItem(wc, '編集', '検索'), isOpen('.find-bar input:focus')],
    ['conversion', () => convert('へ'), async () => true],
  ]) {
    last = await came();
    const slash = async () => { await typeKeys('/'); await until(isOpen(SLASH), Boolean, TRIES); };
    await inPause(what === 'footnote' ? 'footnote.md' : 'esc.md', open ? undefined : slash);
    await open?.();
    await until(isThere, Boolean, TRIES);
    press(wc, 'Escape');
    if (what === 'conversion') await convert('');
    else await expectSoon(`draw:pause:${what}:closed`, isThere, false, TRIES);
    await expectSoon(`draw:pause:${what}`, async () => [await box(), await came() > last], [EMPTY, true], TRIES);
    press(wc, 'Escape');
    await until(box, (now) => now === null);
  }
};
