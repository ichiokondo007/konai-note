// Runs the smoke steps, each against a throwaway profile of its own. KONAI_NOTE_STEPS picks some of them (a,b), or all
// but some (-a,b); all by default.
// KONAI_NOTE_SHOTS=<folder> saves pictures of the window there. KONAI_NOTE_TIMEOUT_MS is how long one start may take.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { hostsAsked } from './netLog.mjs';
import { realBin } from './smoke/desktop.cjs';
import { drawing, leftOfDraw } from './smoke/draw.cjs';
import { askingNameFiles } from './smoke/askingName.cjs';
import { helpedDrawFiles } from './smoke/helpedDraw.cjs';
import { insertingFiles } from './smoke/insertingDraw.cjs';

// The page loads out/app.js, so build it first: a stale bundle must not pass the smoke test.
const built = spawnSync(process.execPath, ['scripts/build.mjs', '--debug'], { stdio: 'inherit' });
if (built.status !== 0) process.exit(1);

const electron = createRequire(import.meta.url)('electron');
const profile = mkdtempSync(join(tmpdir(), 'konai-note-smoke-'));
// Not in the OS's temporary folder: Linux has no trash for what is there. Not in out/ either: that is packed into the app.
mkdirSync('.smoke', { recursive: true });
const temp = mkdtempSync(resolve('.smoke', 'project-'));
let failed = false;

/** Writes files (path → content) under a new folder in temp, and gives the folder. */
function project(name, files) {
  const dir = join(temp, name);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

/** Files for the step images; those of `elsewhere` are not in the project. */
function imageFiles() {
  project('elsewhere', { 'x.png': PIXEL, 'y.png': PIXEL, 'notes.txt': 'x', 'big.png': Buffer.alloc(20 * 1024 * 1024 + 1) });
  const dir = project('images', {
    'docs/api.md': '# API\n\n![a](../asset/a.png)\n',
    'docs/inline.md': 'ここに ![a](../asset/a.png) と ![e](https://example.com/e.png) がある。\n',
    'README.md': '# README\n',
    'asset/a.png': PIXEL,
    'asset/secret.txt': 'secret',
    'asset/plan.svg': DRAWING,
    'source.md': '# S\n\n前後\n',
    'table.md': '| a | b |\n| --- | --- |\n| x | y |\n',
    'list.md': '- 一\n- 二\n',
    'late.md': '# L\n',
    ...formatFiles(),
    'formats.md': `${['avif', 'bmp', 'gif', 'jpeg', 'jpg', 'png', 'svg', 'webp'].map((ending) => `![${ending}](formats/x.${ending})`).join('\n\n')}\n`,
    'end.md': '# E\n\nlast words\n',
    'heading.md': '# H\n',
    'code.md': 'before\n\n```\ncode\n```\n',
    // Written in other ways than the editor would: what is not touched must stay so, to the byte.
    ...Object.fromEntries(Object.entries({
      code: '~~~\ncode\n~~~\n', picture: '![p](<asset/a.png>)\n', rule: '* * *\n', heading: 'Next\n-\n', paragraph: 'ne\\-xt\n',
      list: '*   one\n*   two\n', quote: '>q\n', table: '|a|b|\n|-|-|\n|x|y|\n', html: '<div>h</div>\n',
    }).map(([name, block]) => [`follow/${name}.md`, `be\\-fore\n\n${block}\nla\\-st\n`])),
    'item.md': '- one\n- two\n',
    ...Object.fromEntries(['typed-p', 'typed-s', 'inside-p', 'inside-s', 'middle'].map((name) => [`${name}.md`, 'one two three\n\nnext\n'])),
    'order.md': 'first\n\nsecond\n',
    'selected.md': 'one two three\n\nnext\n',
    'whole.md': 'all\n\nnext\n',
    'bad.md': '<img src=x onerror="window.__pwned=1">\n\n<script>window.__pwned=1</script>\n\n<iframe src="javascript:parent.__pwned=1" srcdoc="<script>parent.__pwned=1</script>"></iframe>\n\n'
      + '文の中 <img src=x onerror="window.__pwned=1"> と [押す](javascript:window.__pwned=1) と [外](https://example.com/) と ![j](javascript:window.__pwned=1)。\n\n<svg onload="window.__pwned=1"></svg>\n',
    'lost.md': '![1](none.png)\n\n![2](../elsewhere/x.png)\n\n![3](asset/secret.txt)\n\n![4](file:///etc/hostname)\n\n![5](asset/linked.png)\n',
    'shots.md': '# 画像のあるノート\n\n![画面の構成](asset/plan.svg)\n\n下は外の画像。\n\n![外の画像](https://example.com/e.png)\n\n下は無い画像。\n\n![無い](asset/none.png)\n',
  });
  try {
    symlinkSync('secret.txt', join(dir, 'asset', 'linked.png'));
  } catch {
    // Windows without the right: the picture is missing, and is shown as that all the same.
  }
  return { dir, blocked: project('blocked', { 'asset': 'a file', 'note.md': '# N\n' }), empty: project('empty', { 'README.md': '# Empty\n' }) };
}

/** A JPEG that is to be shown turned, as cameras write it. */
function turned(jpeg, orientation = 6) {
  const exif = Buffer.from([...Buffer.from('Exif\0\0MM\0*'), 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpeg.subarray(2)]);
}

/** PIXEL, but it says that it is 4001×3125: a little over 12.5 megapixels. */
function largeAndBroken() {
  const png = Buffer.from(PIXEL);
  png.writeUInt32BE(4001, 16);
  png.writeUInt32BE(3125, 20);
  return png;
}

/** Files for the last start of the step images. */
function copyingFiles() {
  const shot = readFileSync('tests/fixtures/drawing.png');
  project('copying-other', { 'p.md': '# P\n', 's.md': '# S\n', 'asset/theirs.png': PIXEL });
  return project('copying', {
    'pics/shot.png': shot, 'pics/photo.jpg': FORMATS.jpg, 'pics/図 1&2.png': PIXEL, 'pics/plan.svg': SQUARE, 'pics/moving.gif': FORMATS.gif, 'pics/broken.png': 'not a picture',
    'heavy/turned.jpg': turned(FORMATS.jpg), 'heavy/upright.jpg': turned(FORMATS.jpg, 1), 'heavy/broken.jpg': FORMATS.jpg.subarray(0, 100), 'heavy/large.png': largeAndBroken(),
    // Of the same name as one in pics, but another one.
    'asset/shot.png': PIXEL, 'asset/x.sh': 'x', 'docs/x.md': '', 'odd/&copy;x.png': shot,
  });
}

/** Files for the last start of the step open; linked.md leads to run.sh. */
function guardedFiles() {
  const dir = project('guarded', { 'a.md': '# A\n', 'code.md': 'words\n\n```ts\nconst x = 1;\n```\n\n[link](https://example.com/a)\n', 'run.sh': 'old', '.git/HEAD': 'ref: refs/heads/main\n' });
  try {
    symlinkSync('run.sh', join(dir, 'linked.md'));
  } catch {
    // Windows without the right: the unit tests have it there on CI.
  }
  return dir;
}

/** A note with a bit of everything, to look at in the pictures. */
const NOTE = `# 計画

書きながら **形を整える** ためのノートです。[API](docs/api.md) も見る。

- 一覧から新しいノートを作る
- 名前を変える

| 作業 | 状態 |
| --- | --- |
| 新規 | 済み |
| 削除 | 確認中 |

\`\`\`ts
const x = 1;
\`\`\`
`;

/** A PNG of one pixel. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** A small picture of each kind that is one by its name, but for .png and .svg: by its ending. They are 3 pixels wide, the last one 16. */
const FORMATS = Object.fromEntries(Object.entries({
  jpg: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAMDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAGCP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ABo7So//2Q==',
  gif: 'R0lGODlhAwACAPAAAACAgAAAACH5BAAAAAAALAAAAAADAAIAAAIChF8AOw==',
  webp: 'UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoDAAIAAgA0JaACdLoAA5gA/u8pR8TxdvIb/6MP/xpH/GkfDmAAAA==',
  bmp: 'Qk2iAAAAAAAAAIoAAAB8AAAAAwAAAAIAAAABABgAAAAAABgAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAD/AAD/AAAAAAAA/0JHUnOPwvUoUbgeFR6F6wEzMzMTZmZmJmZmZgaZmZkJPQrXAyhcjzIAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAgIAAgIAAgIAAAAAAgIAAgIAAgIAAAAAA',
  avif: 'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAAD5bWV0YQAAAAAAAAAvaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAFBpY3R1cmVIYW5kbGVyAAAAAA5waXRtAAAAAAABAAAAHmlsb2MAAAAARAAAAQABAAAAAQAAASEAAAAcAAAAKGlpbmYAAAAAAAEAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAAAQAAAAEAAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EADAAAAAATY29scm5jbHgAAgACAAIAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAAAkbWRhdAoGGAz/2wCAMhIYAAAAUAAAAACpjmNuTsx/sIA=',
}).map(([ending, bytes]) => [ending, Buffer.from(bytes, 'base64')]));
/** One of each kind, in the folder formats. */
const formatFiles = () => ({ ...Object.fromEntries(Object.entries({ ...FORMATS, jpeg: FORMATS.jpg, png: PIXEL, svg: SQUARE }).map(([ending, bytes]) => [`formats/x.${ending}`, bytes])) });

/** A picture that is 10 pixels wide. */
const SQUARE = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#0f766e"/></svg>';

/** The settings the app has kept in a step. */
const settingsOf = (step) => join(profile, step, 'settings.json');

// Each step prepares its files and says how often the app is started, with what arguments each time: a function gives
// them right before that start. What is checked in each run is in scripts/smoke/main.cjs.
const STEPS = {
  roundtrip: () => [[]],
  open: () => {
    const dir = project('open', {
      'docs/api.md': '# API\n',
      'asset/a.png': PIXEL,
      'asset/図 #1 100%.png': PIXEL,
      'src/x.ts': 'const x = 1;\n',
      'bin.dat': Buffer.from([1, 0, 2]),
      // 「日本」 in Shift_JIS.
      'sjis.md': Buffer.from([0x93, 0xfa, 0x96, 0x7b]),
      'big.md': 'x'.repeat(5 * 1024 * 1024 + 1),
      'plan.konai': '{}',
      'run.sh': Buffer.from('#!/bin/sh\n\0'),
      'tool': Buffer.from([1, 0, 2]),
      'paper.pdf': Buffer.from('%PDF-1.7\n\0'),
      'node_modules/m/index.js': '',
      'v1.zip/a.md': '',
      '.env': 'A=1\n',
      'mixed.md': 'one\r\n\r\ntwo\n\nthree\r\n',
      'asset/broken.png': 'not a picture',
      '.git/HEAD': 'ref: refs/heads/main\n',
    });
    project('.', { 'outside.png': PIXEL });
    // The third start is as the very first one: no folder has been opened yet. What the last one is: scripts/smoke/main.cjs.
    // The second is given the file in another case where that is the same one: it is shown as the disk has it.
    return [[dir], [process.platform === 'win32' ? join(dir, 'DOCS', 'Api.MD') : join(dir, 'docs', 'api.md')], () => {
      rmSync(settingsOf('open'));
      return [];
    }, ['--no-sandbox', dir], ['.'], ['docs/typo.md'], [guardedFiles()]];
  },
  files: () => {
    const nothing = project('nothing', { 'x': '' });
    rmSync(join(nothing, 'x'));
    return [[project('files', { 'docs/api.md': '# API\n', 'deep/inner/old.md': '', 'slow/a.md': '', 'top.md': NOTE })], [nothing]];
  },
  save: () => {
    const first = project('save', {
      'docs/api.md': '# API\n',
      'README.md': '# README\n',
      'windows.md': '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\n',
      'mixed.md': 'one\r\n\r\ntwo\n\nthree\r\n',
    });
    const leave = project('leave', { 'close.md': '# C\n', 'quit.md': '# Q\n', 'fail.md': '# F\n', 'hang.md': '# H\n', 'frozen.md': '# Z\n' });
    project('other', { 'other.md': '' });
    const pasting = project('pasting', { 'README.md': '# README\n', 'docs/x.md': '', 'old/x.md': '', 'asset/x.txt': '' });
    project('pasting-other', { 'other.md': '' });
    const failing = project('failing', {
      'README.md': '# README\n', 'docs/a.md': '# A\n', 'docs/b.md': '# B\n', 'docs/pic.md': '# P\n\n![a](../asset/a.png)\n', 'asset/a.png': PIXEL, 'docs/x.png': PIXEL,
      // Each picture written in two ways, as a block and in a line.
      'docs/both.md': '![1](../asset/a.png)\n\n![2](/asset/a.png)\n\n文 ![3](../asset/a.png) と ![4](/asset/a.png) と ![5](x.png) と ![6](/docs/x.png)\n\n![7](x.png)\n\n![8](/docs/x.png)\n',
      'docs/windows.md': '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\n',
    });
    return [[first], ...['close', 'quit', 'fail', 'hang', 'frozen'].map((name) => [join(leave, `${name}.md`)]), [pasting], [pasting], [failing]];
  },
  outside: () => {
    const lines = Array.from({ length: 80 }, (_, i) => `${i + 1} 行目`).join('\n\n');
    return [[project('outside', { 'docs/api.md': '# API\n', 'README.md': NOTE, 'long.md': `${lines}\n`, 'gone/a.md': '# G\n' })]];
  },
  images: () => {
    const { dir, blocked, empty } = imageFiles();
    return [[dir], [blocked], [empty], [project('drags', { 'asset/plan.svg': DRAWING, 'picture.md': 'one\n\n![p](asset/plan.svg)\n\ntwo\n\nthree\n', 'table.md': '| a | b |\n| - | - |\n| x | y |\n| v | w |\n' })], [copyingFiles()]];
  },
  view: () => {
    const fixtures = 'tests/fixtures/roundtrip';
    const lines = (n, line) => Array.from({ length: n }, (_, i) => line(i + 1));
    return [[project('view', {
      ...Object.fromEntries(readdirSync(fixtures).map((name) => [`same/${name}`, readFileSync(join(fixtures, name))])),
      'same/mixed.md': 'one\r\n\r\ntwo\n\nthree\r\n',
      'same/windows.md': '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\n',
      'same/return.md': 'one\rtwo\n\nthree\n',
      'same/front.md': '---\n# c\ntitle: a\n\ntags: [b]   \n---\n\n\n# 見出し\n\n* 本文\n',
      'same/rule.md': '---\n# Title\nsome text\n\n---\nmore\n',
      'front.md': `---\ntitle: a\ntags:   [b]\n---\n# 見出し\n\n${lines(80, (i) => `${i} 行目`).join('\n\n')}\n`,
      'rule.md': '---\n# Title\nsome text\n\n---\nmore\n',
      'README.md': NOTE,
      'windows.md': '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\n',
      'mixed.md': 'one\r\n\r\ntwo\n\nthree\r\n',
      'return.md': 'one\rtwo\n\nthree\n',
      'long.md': `${lines(80, (i) => `${i} 行目`).join('\n\n')}\n`,
      // 6 in the text, one of them half bold, and 300 in code, most of it far below what is drawn.
      'find.md': `# API\n\nthe api, **A**PI and\\\napi\n\n| api | b |\n| --- | --- |\n| x | Api |\n\n\`\`\`ts\n${lines(300, (i) => `api(${i});`).join('\n')}\n\`\`\`\n`,
      'large.md': `# 大きいノート\n\n${lines(8000, (i) => `${i} 番目の段落です。少し長く書く。`).join('\n\n')}\n`,
      'huge.md': `# とても大きいノート\n\n${lines(24000, (i) => `${i} 番目の段落です。少し長く書く。`).join('\n\n')}\n`,
    })], [project('changing', {
      'preview.md': '# preview\n\none\n',
      'source.md': '# source\n\none\n',
      'failing.md': '# F\n\none\n',
      'front.md': '---\ntitle: a\n---\n# F\n\none\n',
      // Opens in the source view, whatever was chosen before.
      'large.md': `# 大きいノート\n\n${lines(8000, (i) => `${i} 番目の段落です。少し長く書く。`).join('\n\n')}\n`,
    })], [project('panes', { 'README.md': '# README\n', 'asset/x.txt': '' })]];
  },
  daily: () => {
    const dir = project('daily', { 'docs/api.md': '# API\n', 'x.ts': 'const x = 1;\n', 'note.md': NOTE,
      // At its end, a line that is wider than the window.
      'long.ts': `${Array.from({ length: 200 }, (_, i) => `const value${i} = ${i};`).join('\n')}\n// Value ${'-'.repeat(400)} farthest\n`,
      'large.txt': 'a line of a large file, as some logs are\n'.repeat(120000),
    });
    project('daily-other', { 'other.md': '' });
    // The screens of the headless window. On Windows it is a real one, on the screens there are.
    const TWO = '--screen-info={1600x1000}{1200x900}';
    return [[TWO, dir], [TWO, dir], () => {
      const settings = JSON.parse(readFileSync(settingsOf('daily'), 'utf8'));
      if (process.platform === 'win32') settings.window.x += 20000;
      writeFileSync(settingsOf('daily'), JSON.stringify(settings));
      return ['--screen-info={740x500}', dir];
    }, () => {
      rmSync(settingsOf('daily'));
      return [TWO, dir];
    }];
  },
  draw: () => {
    const dir = project('draw', { 'README.md': '# D\n', 'asset/konai/there.konai': drawing(0) });
    project('draw-other', { 'other.md': '', 'asset/konai/o.konai': drawing(1) });
    // Linked in several ways, in a block and in a line.
    const note = project('draw-note', {
      'docs/plan.md': '# 計画\n\n![構成](../asset/%E5%9B%B3%201.png)\n\none two three\n\n文 ![構成](/asset/図%201.png) と ![構成](../asset/./図%201.png)\n\n![写真](../pics/photo.png)\n',
      'long.md': `![写真](pics/photo.png)\n\n${Array.from({ length: 80 }, (_, i) => `${i + 1} 行目`).join('\n\n')}\n`,
      'states.md': '![空](asset/empty.png)\n\n![壊](asset/broken.png)\n\n![無](asset/none.png)\n\n![新](asset/late.png)\n',
      'same.md': 'text\n\n![一](asset/same.png)\n\n![二](asset/same.png)\n\n文 ![三](asset/same.png)\n\n![四](../out.png)\n\n![五](../out.png)\n',
      'slow.md': '![遅](asset/slow.png)\n',
      'pics/photo.png': PIXEL,
      'asset/konai/図 1.konai': drawing(1), 'asset/konai/empty.konai': drawing(0), 'asset/konai/broken.konai': '{}', 'asset/konai/same.konai': drawing(0),
    });
    const without = project('draw-without', { 'README.md': '![図](asset/a.png)\n', 'other.md': '# O\n', 'asset/konai/there.konai': drawing(0) });
    const cards = project('cards', {
      'README.md': '# C\n\none\n', 'other.md': '# O\n', 'top.png': PIXEL,
      'docs/api.md': '# API\n', 'docs/shots/x.png': PIXEL,
      'few/one.png': PIXEL, 'going/a.png': PIXEL, 'moving/a.png': PIXEL, ...formatFiles(),
      'pics/10.svg': SQUARE, 'pics/2.svg': SQUARE, 'pics/b.png': PIXEL, 'pics/broken.png': 'not a picture', 'pics/c.JPG': PIXEL, 'pics/notes.txt': 'x', 'pics/sub/z.png': PIXEL,
      'asset/photo.png': readFileSync('tests/fixtures/drawing.png'), 'asset/konai/図.konai': drawing(2), 'asset/konai/empty.konai': drawing(0), 'asset/konai/bad.konai': '{}',
      ...Object.fromEntries(['構成', 'a', 'a very long name of a picture that goes on and on, as those of screenshots do 2026-12-28 10.15.32', '長い名前の画像'.repeat(8), 'without_any_space_'.repeat(6)].map((name) => [`looks/${name}.svg`, DRAWING])),
      'looks/small.svg': SQUARE, 'looks/broken.png': 'not a picture',
      'looks/tall.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="900"><rect width="60" height="900" fill="#0f766e"/></svg>',
      'looks/wide.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="60"><rect width="900" height="60" fill="#0f766e"/></svg>',
    });
    project('cards-other', { 'asset/photo.png': PIXEL, 'other.md': '' });
    const outside = project('cards-outside', {
      'README.md': '# C\n', 'pics/a.png': PIXEL, 'pics/b.png': PIXEL, 'pics/c.png': PIXEL, 'asset/photo.png': PIXEL,
      ...Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`many/${String(i).padStart(3, '0')}.png`, PIXEL])),
      'asset/konai/図.konai': drawing(2), 'asset/konai/empty.konai': drawing(0), 'asset/konai/bad.konai': '{}',
    });
    const asking = project('draw-asking', { 'README.md': '# R\n', 'other.md': '# O\n', 'asset/konai/a.konai': drawing(0) });
    const choosing = project('draw-choosing', { 'README.md': '# R\n', 'other.md': '# O\n', 'asset/konai/there.konai': drawing(0) });
    project('draw-no-folder', { 'README.md': '# N\n', 'asset': 'x' });
    return [[dir], [note], [without], [cards], [outside], [asking], [choosing], [project('draw-inserting', insertingFiles())], [project('draw-name', askingNameFiles())], [project('draw-helped', helpedDrawFiles())]];
  },
  settings: () => {
    // Nothing in Japanese: in English, no Japanese is left on the page.
    const dir = project('settings', {
      'README.md': '# Plan\n\nSome **words** and a [link](docs/api.md).\n\n- one\n- two\n\n| a | b |\n| - | - |\n| x | y |\n\n![out](https://example.com/e.png)\n\n![gone](none.png)\n\n```ts\nconst x = 1;\n```\n',
      'docs/api.md': 'API\n===\n\n\nWritten\\-so\n* * *\n',
      'docs/superpowers/specs/2026-12-26-konai-note-design.md': '# Design\n',
      'drawings.md': '![empty](asset/empty.png)\n\n![broken](asset/broken.png)\n\n![late](asset/late.png)\n',
      'asset/konai/empty.konai': drawing(0),
      'asset/konai/broken.konai': '{}',
      'bin.dat': Buffer.from([1, 0, 2]),
      'code.ts': 'const x = 1;\n',
      'large.md': `# Large\n\n${Array.from({ length: 12000 }, (_, i) => `Paragraph ${i}, with some words.`).join('\n\n')}\n`,
    });
    const last = project('last', { 'here.md': '# Here\n' });
    const writing = project('writing', {
      'empty.md': '', 'undo.md': '# U\n\nend\n', 'table.md': 'Before\n\n| a | b |\n| --- | --- |\n| x | y |\n\nafter\\-wards\n',
      'align.md': '| a | b |\n| - | - |\n| x | y |\n', 'line.md': 'a\n\n<br />\n\nb\\-c\n', 'looks.md': NOTE + PICTURES_TO_LOOK_AT,
    });
    return [[dir], [dir], () => {
      writeFileSync(settingsOf('settings'), '{broken');
      return [];
    }, [], () => {
      rmSync(last, { recursive: true });
      return [];
    }, [writing]];
  },
};

/** What NOTE has not, to look at in both themes. */
const PICTURES_TO_LOOK_AT = `
> 引用の中の \`code\` と [^1]。

- [ ] まだ
- [x] 済み

![外の画像](https://example.com/e.png)

![無い](none.png)

---

\`\`\`python
# 数える
def count(items: list[str]) -> int:
    'Gives how many.'
    return len(items) + 0x10 if items else None
\`\`\`

[^1]: 脚注の文。
`;

/** A drawing, to look at in the pictures. */
const DRAWING = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="160" font-family="sans-serif" font-size="16" text-anchor="middle">
<rect width="420" height="160" fill="#eef6f5"/><rect x="30" y="50" width="130" height="60" rx="8" fill="#fff" stroke="#0f766e"/><rect x="260" y="50" width="130" height="60" rx="8" fill="#fff" stroke="#0f766e"/>
<path d="M160 80h92m-8-6 8 6-8 6" fill="none" stroke="#0f766e" stroke-width="2"/><text x="95" y="86">画面</text><text x="325" y="86">main</text></svg>`;

const TIMEOUT_MS = Number(process.env.KONAI_NOTE_TIMEOUT_MS) || 300000;

/** The Electron that is running. */
let child = null;
let stopped = false;

/** Ends the app; by force when it does not go by itself (its main process may hang). */
function endApp() {
  const app = child;
  app?.kill();
  setTimeout(() => app?.kill('SIGKILL'), 5000).unref();
}

/** The hosts asked for a picture when it is pressed: see scripts/smoke/main.cjs. That they are found shows that the log works. */
const PRESSED = { 'images:0': ['pictures.test'] };

/** Whether the app has asked no one for anything, but for that. Its profile is new at each first start. */
function isQuiet(step, index, netLog) {
  const name = `${step}:${index}:asks-no-one`;
  const dictionaries = join(profile, step, 'Dictionaries');
  try {
    const got = [...hostsAsked(netLog), ...(existsSync(dictionaries) ? readdirSync(dictionaries) : [])];
    const ok = got.join() === (PRESSED[`${step}:${index}`] ?? []).join();
    console.log(ok ? `ok ${name}` : `FAIL ${name} — ${got.join(', ')}`);
    return ok;
  } catch (error) {
    console.log(`FAIL ${name} — ${error.message}`);
    return false;
  }
}

/** Whether nothing of the konai-draw that the app has started is left when the app has ended. */
function drawIsGone(step, index, log) {
  if (!existsSync(log)) return true;
  const left = leftOfDraw(log);
  console.log(left.length === 0 ? `ok ${step}:${index}:nothing-of-draw-left` : `FAIL ${step}:${index}:nothing-of-draw-left — ${left.join(', ')}`);
  return left.length === 0;
}

/** Resolves when the app has ended. */
function run(step, index, args) {
  // Headless: no window appears on the desktop, and the real mouse and keyboard cannot disturb the test.
  const netLog = join(profile, `${step}-${index}.json`);
  const drawLog = join(profile, `${step}-${index}.draw`);
  child = spawn(electron, ['--ozone-platform=headless', `--log-net-log=${netLog}`, 'scripts/smoke/main.cjs', ...args], {
    env: {
      ...process.env,
      KONAI_NOTE_STEP: step, KONAI_NOTE_RUN: String(index), KONAI_NOTE_PROFILE: join(profile, step), KONAI_NOTE_TEMP: temp,
      // The konai-draw that may be on this computer is never started, whatever the step.
      KONAI_NOTE_DRAW: JSON.stringify({ command: process.execPath, args: [resolve('scripts/smoke/fakeDraw.cjs')] }), FAKE_DRAW: 'new', FAKE_DRAW_LOG: drawLog,
      // A delete is not asked about, and the person's own trash stays clean: on Linux the real one is told to be
      // here; Windows has no such setting, so there another takes its place, but not on GitHub Actions: see desktop.cjs.
      KONAI_NOTE_CONFIRM: 'yes', XDG_DATA_HOME: join(temp, 'data'),
      ...(process.platform === 'win32' && !realBin ? { KONAI_NOTE_TRASH: join(temp, 'trash') } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    endApp();
  }, TIMEOUT_MS);
  let out = '';
  let err = '';
  child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
  child.stderr.setEncoding('utf8').on('data', (text) => { err += text; });
  return new Promise((resolve) => {
    const ended = (status, signal, error) => {
      clearTimeout(timer);
      if (stopped) return resolve();
      const all = out.split(/\r?\n/);
      const lines = all.filter((l) => /^(ok|FAIL) /.test(l));
      if (lines.length > 0) console.log(lines.join('\n'));
      // The exit status does not tell: an Electron that is asked to end exits 0, wherever it was.
      if (timedOut) {
        console.log(`FAIL ${step} ran out of time — ${TIMEOUT_MS} ms`);
        failed = true;
      } else if (!all.includes(`done ${step} ${index}`)) {
        console.log(`FAIL ${step} did not reach its end — ${error?.message ?? signal ?? `exit ${status}`} ${err.trim().slice(-500)}`);
        failed = true;
      }
      if (status !== 0) failed = true;
      if (!isQuiet(step, index, netLog)) failed = true;
      if (!drawIsGone(step, index, drawLog)) failed = true;
      resolve();
    };
    child.on('error', (error) => ended(null, null, error));
    child.on('close', (status, signal) => ended(status, signal));
  });
}

// Not left to end this process at once: the folders are removed first.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopped = true;
    endApp();
  });
}

/** The steps that KONAI_NOTE_STEPS names. One that there is not would be a check left out without a word. */
function chosen(named = '') {
  const all = Object.keys(STEPS);
  if (named === '') return all;
  const names = named.replace(/^-/, '').split(',');
  const unknown = names.filter((name) => !all.includes(name));
  if (unknown.length > 0) throw new Error(`KONAI_NOTE_STEPS: there is no step ${unknown.join(', ')}`);
  const steps = named.startsWith('-') ? all.filter((step) => !names.includes(step)) : names;
  if (steps.length === 0) throw new Error(`KONAI_NOTE_STEPS: ${named} leaves no step`);
  return steps;
}

try {
  for (const step of chosen(process.env.KONAI_NOTE_STEPS)) {
    if (stopped) break;
    console.log(`--- ${step} ---`);
    for (const [index, args] of STEPS[step]().entries()) {
      if (!stopped) await run(step, index, typeof args === 'function' ? args() : args);
    }
  }
} finally {
  // The app may still be letting go of its files.
  for (const dir of [profile, temp]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(stopped ? 130 : failed ? 1 : 0);
