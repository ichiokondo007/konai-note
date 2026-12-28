// The step draw, its two starts about konai-draw itself: what the person is told of it, and how they can stop waiting for
// it, try again, or choose another one. See main.cjs.
const { Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { drawing, startsOf, TRIES } = require('./draw.cjs');
const { createPrograms } = require('./fakeProgram.cjs');

const A = 'asset/konai/a.konai';
const CHECKING = ['konai-draw を確かめています…', 'やめる'];
const OPENING = ['konai-draw を開いています…', 'やめる'];
const NONE = ['konai-draw が見つかりません。https://github.com/ichiokondo007/konai-draw から入手できます', '場所を選ぶ…'];
const OLD = ['この konai-draw では、ノートから図を開けません。0.9.6 以降の新しい konai-draw にしてください', null];
const NO_ANSWER = ['konai-draw が応答しません', 'もう一度'];
const FAILED = ['konai-draw で図を開けませんでした', 'もう一度'];
const NOT_OPENED = ['konai-draw が図を開きませんでした。前から開いている konai-draw があれば、閉じてからもう一度開いてください', null];
const NOTHING = ['', null];

/** To be called before the app is loaded, for the start `choosing`: nothing but what is made there is taken for konai-draw. */
exports.ownPrograms = () => {
  process.env.KONAI_NOTE_DRAW_IN = path.join(process.env.KONAI_NOTE_TEMP, 'programs');
  // The Node.js that runs them.
  process.env.KONAI_NOTE_NODE = JSON.parse(process.env.KONAI_NOTE_DRAW).command;
  delete process.env.KONAI_NOTE_DRAW;
};

/** The file that has the fake `waits` answer. */
const goFile = () => path.join(process.env.KONAI_NOTE_TEMP, 'draw-go');
exports.goFile = goFile;

/** What both starts look at. tools is what is used of main.cjs. */
function askingTools({ click, until }, debug, js, wc, dir) {
  const log = process.env.FAKE_DRAW_LOG;
  const textAndButton = (selector) => `(() => {
    const e = document.querySelector('${selector}');
    const button = e.querySelector('button');
    return e.checkVisibility() ? [button ? e.querySelector('span').textContent : e.textContent, button?.textContent ?? null] : null;
  })()`;
  return {
    starts: (what) => startsOf(log).filter((start) => what === undefined || start.what === what),
    /** The drawings that konai-draw was started with. */
    opened: () => startsOf(log).filter(({ what }) => what === 'open').map(({ args }) => path.relative(dir, args.at(-1)).replaceAll(path.sep, '/')),
    /** That something is waited for; null: it is not said. */
    line: () => js(textAndButton('.waiting')),
    said: async () => await js(textAndButton('.message')) ?? NOTHING,
    stop: () => click(wc, '.waiting button'),
    pressSaid: async () => {
      await until(() => js(`!!document.querySelector('.message button')`), Boolean);
      await click(wc, '.message button');
    },
    inNote: () => js(`!!document.activeElement.closest('.content .ProseMirror')`),
    /** Begins something that takes its time; gives what is waited for, and whether it is over. */
    begin: (name, ...args) => {
      const one = { isOver: false, over: null };
      one.over = debug(name, ...args).finally(() => { one.isOver = true; });
      return one;
    },
  };
}

/** What the person is told, whatever there is; konai-draw does not answer before it is let to. */
exports.askingDraw = (tools) => async (debug, js, wc, logged) => {
  const { answers, check, click, expectSoon, noteTools, shot, sleep, until } = tools;
  const { dir, disk, type, file, status } = noteTools('draw-asking', debug, js);
  const { starts, opened, line, said, stop, pressSaid, inNote, begin } = askingTools(tools, debug, js, wc, dir);
  const real = { ...answers };
  /** Has konai-draw be asked anew: it says from now on what this FAKE_DRAW does. */
  const becomes = async (how) => {
    process.env.FAKE_DRAW = how;
    await js('window.konaiNote.konaiDraw(true)');
  };
  await debug('open', 'README.md');
  await debug('setView', 'preview');

  // --- Waiting: one types on, and that is saved. Stopped, nothing comes of it ---
  await js(`document.querySelector('.content .ProseMirror').focus()`);
  await js(`(() => {
    const e = document.querySelector('.waiting');
    window.__waiting = [e.hidden, performance.now()];
    new MutationObserver((_all, observer) => {
      if (e.hidden) return;
      window.__waiting.push(performance.now());
      observer.disconnect();
    }).observe(e, { attributes: true });
  })()`);
  const stopped = begin('drawOpen', A);
  await expectSoon('draw:asking:waiting', line, OPENING, TRIES);
  const [wasHidden, began, seen] = await js('window.__waiting');
  check('draw:asking:waiting:after-a-second', wasHidden && seen - began >= 1000, `${seen - began} ms`);
  await type('打');
  await expectSoon('draw:asking:waiting:saved', async () => [disk('README.md'), await status(), await line()], ['# R\n\n打\n', '保存済み', OPENING]);
  await shot(wc, 'draw-waiting');
  await stop();
  check('draw:asking:stopped', await stopped.over === false, 'it was opened');
  await expectSoon('draw:asking:stopped:said', async () => [await line(), await said(), await inNote()], [null, NOTHING, true]);
  // Twice at once: one start.
  const twice = [begin('drawOpen', A), begin('drawOpen', A)];
  await expectSoon('draw:asking:twice', line, OPENING, TRIES);
  check('draw:asking:nothing-opened', opened().length === 0, String(opened()));
  fs.writeFileSync(goFile(), '');
  check('draw:asking:twice:opened', String(await Promise.all(twice.map(({ over }) => over))) === 'true,true', 'not opened');
  await expectSoon('draw:asking:twice:once', async () => [opened(), await line(), await said()], [[A], null, NOTHING], TRIES);
  check('draw:asking:asked-once', starts('about').length === 1, `${starts('about').length} questions`);
  process.env.FAKE_DRAW = 'new';
  check('draw:asking:ready', await debug('drawReady') === true, 'not ready');

  // --- Who leaves the note does not wait any more, and is told nothing of it ---
  for (const [name, call, words] of [['drawReady', 'konaiDraw', CHECKING], ['drawOpen', 'openDrawing', OPENING]]) {
    let [answer, stops] = [null, 0];
    answers[call] = () => new Promise((resolve) => { answer = resolve; });
    answers.stopWaiting = (...args) => { stops++; return real.stopWaiting(...args); };
    await debug('open', 'README.md');
    const left = begin(name, ...(name === 'drawOpen' ? [A] : []));
    await expectSoon(`draw:asking:left:${name}:waits`, line, words, TRIES);
    await debug('open', 'other.md');
    await expectSoon(`draw:asking:left:${name}`, async () => [await file(), await line(), stops], ['other.md', null, 1]);
    // It comes all the same.
    answer('none');
    check(`draw:asking:left:${name}:not-ready`, await left.over === false, 'it goes on');
    await expectSoon(`draw:asking:left:${name}:said`, said, NOTHING);
    Object.assign(answers, real);
  }

  // --- A new drawing is in the list at once ---
  await js('window.__told = []; window.konaiNote.onDrawings((all) => window.__told.push(all.length)); 0');
  const made = await debug('drawMake', '構成図');
  check('draw:asking:make', JSON.stringify(made) === JSON.stringify({ made: { kind: 'made', drawing: 'asset/konai/構成図.konai', picture: null }, listed: 'empty' }), JSON.stringify(made));
  check('draw:asking:make:told', String(await js('window.__told')) === '2', String(await js('window.__told')));
  check('draw:asking:make:file', JSON.parse(disk('asset/konai/構成図.konai')).elements.length === 0, disk('asset/konai/構成図.konai'));
  const taken = await debug('drawMake', 'A');
  check('draw:asking:make:taken', JSON.stringify(taken) === JSON.stringify({ made: { kind: 'taken', drawing: A, picture: null }, listed: 'empty' }), JSON.stringify(taken));
  const files = () => fs.readdirSync(dir, { recursive: true }).sort().join();
  const before = files();

  // --- No answer: asked again, and what was wanted goes on ---
  answers.konaiDraw = async () => 'noAnswer';
  check('draw:asking:no-answer:ready', await debug('drawReady') === false, 'it is ready');
  await expectSoon('draw:asking:no-answer', said, NO_ANSWER);
  await shot(wc, 'draw-no-answer');
  Object.assign(answers, real);
  const questions = starts('about').length;
  await pressSaid();
  await expectSoon('draw:asking:no-answer:again', async () => [starts('about').length, await said(), await line()], [questions + 1, NOTHING, null], TRIES);
  for (const [how, words] of [['noAnswer', NO_ANSWER], ['failed', FAILED]]) {
    answers.openDrawing = async () => how;
    check(`draw:asking:${how}:open`, await debug('drawOpen', A) === false, 'it was opened');
    await expectSoon(`draw:asking:${how}:open:said`, said, words);
    Object.assign(answers, real);
    const { length } = opened();
    // By keyboard: that goes back into the note with the button.
    await js(`document.querySelector('.message button').focus()`);
    check(`draw:asking:${how}:keyboard`, !await inNote(), 'it is still in the note');
    await js(`document.querySelector('.message button').click()`);
    await expectSoon(`draw:asking:${how}:goes-on`, async () => [opened().length, await said(), await inNote()], [length + 1, NOTHING, true], TRIES);
  }
  // Not when the person is somewhere else by now.
  answers.openDrawing = async () => 'noAnswer';
  await debug('drawOpen', A);
  Object.assign(answers, real);
  let again = null;
  answers.konaiDraw = () => new Promise((resolve) => { again = resolve; });
  await pressSaid();
  await until(() => again, Boolean);
  await debug('open', 'README.md');
  again('ready');
  Object.assign(answers, real);
  const { length } = opened();
  await sleep(500);
  check('draw:asking:no-answer:left', opened().length === length, 'it was opened');
  // The drawing is not there.
  check('draw:asking:gone', await debug('drawOpen', 'asset/konai/gone.konai') === false, 'it was opened');
  await expectSoon('draw:asking:gone:said', said, FAILED);
  await logged('draw:asking:gone:logged', /ENOENT|not there|no such file/);

  // --- None, and an old one: nothing is opened and nothing made ---
  for (const [how, words] of [['silent', NONE], ['old', OLD]]) {
    await becomes(how);
    for (const [name, ...args] of [['drawReady'], ['drawOpen', A]]) {
      await debug('open', name === 'drawReady' ? 'README.md' : 'other.md');
      check(`draw:asking:${how}:${name}`, await debug(name, ...args) === false, 'it is ready');
      await expectSoon(`draw:asking:${how}:${name}:said`, async () => [await said(), await line()], [words, null]);
    }
    await shot(wc, `draw-${how}`);
    check(`draw:asking:${how}:nothing`, opened().length === length && files() === before, files());
  }
  // What is said is in the other language, too.
  await becomes('silent');
  await debug('drawReady');
  const language = () => click(wc, '.settings-bar .lang [aria-pressed="false"]');
  await language();
  await expectSoon('draw:asking:english', async () => [await said(), await js(`document.querySelector('.waiting').textContent`)],
    [['konai-draw was not found. You can get it from https://github.com/ichiokondo007/konai-draw', 'Choose Its Place…'], 'Stop']);
  await language();
  await expectSoon('draw:asking:japanese', said, NONE);

  // --- It was started, and does not open the drawing ---
  await becomes('new');
  process.env.FAKE_DRAW = 'refuses';
  check('draw:asking:refused:started', await debug('drawOpen', A) === true, 'not started');
  await expectSoon('draw:asking:refused', said, NOT_OPENED, TRIES);
  await shot(wc, 'draw-refused');
  process.env.FAKE_DRAW = 'new';
  await debug('drawOpen', A);
  await expectSoon('draw:asking:refused:again', async () => [await said(), opened().length], [NOTHING, length + 2], TRIES);
};

/** The person chooses the konai-draw. The programs are real files here: see fakeProgram.cjs. */
exports.choosingDraw = (tools) => async (debug, js, wc) => {
  const { check, dialog, expectSoon, kept, menuItem, noteTools, shot, sleep, until } = tools;
  const { dir, disk, put, file } = noteTools('draw-choosing', debug, js);
  const { starts, opened, line, said, stop, pressSaid } = askingTools(tools, debug, js, wc, dir);
  const programs = process.env.KONAI_NOTE_DRAW_IN;
  const FAKE = path.join(__dirname, 'fakeDraw.cjs');
  const { make } = createPrograms(programs, process.env.KONAI_NOTE_NODE);
  const end = process.platform === 'win32' ? '.exe' : '';
  const program = (name, how, more = '') => make(path.resolve(programs, name + end), `process.env.FAKE_DRAW = '${how}'; require(${JSON.stringify(FAKE)}); ${more}`);
  let options = null;
  /** The person takes this file in the next dialog; null: they cancel. */
  const takes = (chosen) => {
    dialog.showOpenDialog = async (...args) => {
      options = args.at(-1);
      return { canceled: chosen === null, filePaths: chosen === null ? [] : [chosen] };
    };
  };
  const byMenu = (chosen) => {
    takes(chosen);
    menuItem(wc, 'ファイル', 'konai-draw の場所…');
  };
  const inSettings = () => kept().konaiDraw ?? null;
  const picture = (rel) => fs.existsSync(path.join(dir, rel));

  await debug('open', 'README.md');
  await debug('setView', 'preview');
  put('asset/konai/a.konai', drawing(1));
  await until(said, ([text]) => text !== '', TRIES);

  // --- None: what is chosen has to be one. Until then nothing is kept, and what was wanted waits ---
  check('draw:choosing:none', await debug('drawOpen', A) === false, 'it was opened');
  await expectSoon('draw:choosing:none:said', said, NONE);
  takes(null);
  await pressSaid();
  await expectSoon('draw:choosing:cancelled', async () => [options?.properties, await said(), await line()], [['openFile', 'showHiddenFiles'], NOTHING, null]);
  await debug('drawOpen', A);
  const NOT = ['konai-draw ではないようです', '場所を選ぶ…'];
  const other = await program('gimp', 'new');
  const installer = await program('konai-draw-0.9.6-setup', 'new');
  // As `silent`, but on Windows a konai-draw that ends with 1 is an old one.
  const mute = await program('konai-draw-mute', 'silent', 'process.exitCode = 0;');
  const inside = await program(path.join(dir, 'tools', 'konai-draw'), 'new');
  const wrong = [
    ['installer', installer, ['これはインストーラーです。先にインストールしてください', '場所を選ぶ…']],
    ['other', other, NOT],
    ['in-folder', inside, ['開いているフォルダの中にあるプログラムは使いません。フォルダの外に置いた konai-draw を選んでください', '場所を選ぶ…']],
  ];
  const [linkToOther, kd] = [path.join(programs, `konai-draw${end}`), path.join(programs, `kd${end}`)];
  const slow = await program('Konai-Draw 0.9.6', 'slow');
  let links = true;
  try {
    fs.symlinkSync(other, linkToOther, 'file');
    fs.symlinkSync(slow, kd, 'file');
    wrong.push(['link', linkToOther, NOT]);
  } catch {
    // Windows without the right: the unit tests have it there on CI.
    links = false;
  }
  for (const [name, chosen, words] of wrong) {
    takes(chosen);
    await pressSaid();
    await expectSoon(`draw:choosing:${name}`, async () => [await said(), starts().length, inSettings()], [words, 0, null]);
  }
  takes(mute);
  await pressSaid();
  await expectSoon('draw:choosing:mute', async () => [await said(), starts('about').length, inSettings()], [NOT, 1, null], TRIES);

  // --- A slow one: it is waited for from the choice on, not while the dialog is open. Then the drawing is opened ---
  let choose = null;
  dialog.showOpenDialog = () => new Promise((resolve) => { choose = () => resolve({ canceled: false, filePaths: [slow] }); });
  await pressSaid();
  await until(() => choose, Boolean);
  await sleep(1300);
  check('draw:choosing:dialog', await line() === null, String(await line()));
  choose();
  await expectSoon('draw:choosing:slow:waiting', line, CHECKING, TRIES);
  await expectSoon('draw:choosing:slow', async () => [await said(), await line(), inSettings(), opened()],
    [['この konai-draw は起動に時間がかかるので、絵ができるまで毎回 10 秒ほどかかります。インストール版のほうが速く動きます', null], null, slow, [A]], TRIES);
  await expectSoon('draw:choosing:slow:pictures', () => picture('asset/a.png'), true, TRIES);
  await shot(wc, 'draw-slow');
  // It is told once.
  await debug('open', 'other.md');
  check('draw:choosing:slow:open', await debug('drawOpen', A) === true, 'not opened');
  await expectSoon('draw:choosing:slow:once', async () => [await said(), opened()], [NOTHING, [A, A]], TRIES);

  // --- The person stops, or goes on to another note: the first is none, the second still counts ---
  const asked = () => starts('about').length;
  const before = asked();
  process.env.FAKE_DRAW_GO = goFile();
  fs.rmSync(goFile(), { force: true });
  const third = await program('konai-draw third', 'waits');
  byMenu(third);
  await expectSoon('draw:choosing:stop:waiting', line, CHECKING, TRIES);
  await stop();
  await expectSoon('draw:choosing:stop', async () => [await line(), await said(), inSettings()], [null, NOTHING, slow]);
  await until(asked, (n) => n > before, TRIES);
  byMenu(third);
  await expectSoon('draw:choosing:goes-on:waiting', line, CHECKING, TRIES);
  await debug('open', 'README.md');
  fs.writeFileSync(goFile(), '');
  await expectSoon('draw:choosing:goes-on', async () => [await file(), inSettings(), await line()], ['README.md', third, null], TRIES);

  // --- An old one makes pictures, and is kept; of a link, the link is kept ---
  const old = await program('konai-draw-0.9.5', 'old');
  byMenu(old);
  await expectSoon('draw:choosing:old', async () => [await said(), inSettings()], [OLD, old], TRIES);
  check('draw:choosing:old:open', await debug('drawOpen', A) === false, 'it was opened');
  await expectSoon('draw:choosing:old:said', async () => [await said(), opened().length], [OLD, 2]);
  if (links) {
    byMenu(kd);
    await expectSoon('draw:choosing:link', inSettings, kd, TRIES);
  }
  check('draw:choosing:note', disk('README.md') === '# R\n', disk('README.md'));
  check('draw:choosing:menu', Menu.getApplicationMenu().items[0].submenu.items.some(({ label }) => label === 'konai-draw の場所…'), 'not in the menu bar');
};
