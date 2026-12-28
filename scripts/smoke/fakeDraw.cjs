// Stands in for konai-draw in the tests and the smoke test: `node fakeDraw.cjs <arguments of konai-draw>`. FAKE_DRAW
// says how it behaves:
//   new (the default)  says what it is, draws pictures and opens drawings
//   old                as 0.9.3: draws pictures, and takes the question what it is for a drawing that is not there
//   silent             ends with 1 and says nothing, as a program that is not konai-draw
//   hang               never answers
//   renderFails, renderHangs, renderCrashes   as new, but for the pictures
//   refuses            as new, but a drawing that it is to open is not taken, and it ends with 1 a moment later
//   slow               as new, but it takes over five seconds to say what it is
//   waits              as new, but it says what it is only when the file FAKE_DRAW_GO is there
// What hangs or crashes has started another program before. FAKE_DRAW_LOG names a file that gets a line of JSON for each
// start: what was asked (about, render or open), args, cwd, env, pid, and child: the pid of that other program.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const zlib = require('node:zlib');

const how = process.env.FAKE_DRAW || 'new';
const args = process.argv.slice(2);
const at = args.indexOf('--konai-render');
const what = at < 0 ? 'open' : args[at + 1] === '--konai-about' ? 'about' : 'render';
const hangs = (how === 'hang' && what !== 'open') || (how === 'renderHangs' && what === 'render');
const crashes = how === 'renderCrashes' && what === 'render';

// Not for ever: a test that fails must leave nothing running either.
const LONGEST_MS = 60000;
const child = hangs || crashes ? spawn(process.execPath, ['-e', `setTimeout(() => {}, ${LONGEST_MS})`], { stdio: 'inherit' }) : null;
if (process.env.FAKE_DRAW_LOG) {
  fs.appendFileSync(process.env.FAKE_DRAW_LOG, `${JSON.stringify({ what, args, cwd: process.cwd(), env: process.env, pid: process.pid, child: child?.pid })}\n`);
}

function refuse(why) {
  fs.writeSync(2, `konai-draw render: ${why}\n`);
  process.exitCode = 1;
}

/** A picture in one colour, 10 px wide for each element of the drawing. */
function picture(elements) {
  const [width, height] = [10 * elements, 10];
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  // 8 bits for each of red, green and blue. A row has one byte more in front: how it is packed (0: as it is).
  head.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(3 * width, 0x99)]);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

if (crashes) process.kill(process.pid, 'SIGKILL');
else if (hangs) setTimeout(() => {}, LONGEST_MS);
else if (what === 'about') {
  const say = () => fs.writeFileSync(args[at + 2], JSON.stringify({ name: 'konai-draw', version: '1.0.0', opens: true }));
  if (how === 'old') refuse("ENOENT: no such file or directory, open '--konai-about'");
  else if (how === 'silent') process.exitCode = 1;
  else if (how === 'slow') setTimeout(say, 5500);
  else if (how === 'waits') {
    const waiting = setInterval(() => {
      if (!fs.existsSync(process.env.FAKE_DRAW_GO)) return;
      clearInterval(waiting);
      say();
    }, 20);
    setTimeout(() => clearInterval(waiting), LONGEST_MS).unref();
  } else say();
} else if (what === 'render') {
  try {
    const { elements } = JSON.parse(fs.readFileSync(args[at + 1], 'utf8'));
    if (how === 'renderFails' || !(elements.length > 0)) refuse('the file is not a drawing, or it is empty');
    else fs.writeFileSync(args[at + 2], picture(elements.length));
  } catch (err) {
    refuse(err.message);
  }
} else if (how === 'refuses') setTimeout(() => { process.exitCode = 1; }, 300);
