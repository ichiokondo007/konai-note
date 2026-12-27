import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startOutside } from '../../scripts/outside.mjs';

/**
 * An app that stops answering: at the port, or in the page. What it takes for its files stays when it is ended by force,
 * and what it has started goes on, as with an AppImage.
 */
const APP = `#!${process.execPath}
const { createHash } = require('node:crypto');
const { mkdirSync, writeFileSync } = require('node:fs');
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
const profile = process.argv.find((arg) => arg.startsWith('--user-data-dir=')).split('=')[1];
mkdirSync(process.env.TMPDIR + '/unpacked');
writeFileSync(profile + '/started', JSON.stringify([process.env.TMPDIR, child.pid]));
const server = require('node:net').createServer((socket) => {
  socket.on('error', () => {});
  if (process.argv.includes('port')) return;
  socket.once('data', (head) => {
    const key = /sec-websocket-key: (.*)\\r\\n/i.exec(head)[1];
    socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: '
      + createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\\r\\n\\r\\n');
    socket.on('data', (frame) => {
      const long = (frame[1] & 127) === 126;
      const mask = frame.subarray(long ? 4 : 2);
      const { id, method } = JSON.parse(Buffer.from(mask.subarray(4).map((byte, i) => byte ^ mask[i % 4])).toString());
      const result = { 'Target.getTargets': { targetInfos: [{ type: 'page', url: 'file:///src/index.html', targetId: 'x' }] }, 'Target.attachToTarget': { sessionId: 's' } }[method];
      if (!result) return;
      const said = Buffer.from(JSON.stringify({ id, result }));
      socket.write(Buffer.concat([Buffer.from(said.length < 126 ? [0x81, said.length] : [0x81, 126, said.length >> 8, said.length & 255]), said]));
    });
  });
}).listen(0, '127.0.0.1', () => writeFileSync(profile + '/DevToolsActivePort', server.address().port + '\\n/x'));
`;

const runs = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    // One that has ended, and that no one has asked how.
    return !/^State:\tZ/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
};

// Windows starts no script by its first line.
test('an app that stops answering is ended with all it has started, and nothing of it stays', { skip: process.platform !== 'linux', timeout: 60000 }, async (t) => {
  const temp = mkdtempSync(path.join(tmpdir(), 'konai-note-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const program = path.join(temp, 'app.cjs');
  writeFileSync(program, APP);
  chmodSync(program, 0o755);
  for (const [at, what] of [['port', 'the port'], ['page', 'an answer of the page']]) {
    const app = startOutside(program, [at], { profile: temp, ms: 3000 });
    await assert.rejects(app.until(() => true), ({ message }: Error) => message.includes(what) && message.includes('not within 3000 ms'), at);
    if (at === 'page') await assert.rejects(app.evaluate('1'));
    const { status, why } = await app.end();
    assert.equal(status, null);
    assert.match(why, /SIGKILL/);
    const [own, child] = JSON.parse(readFileSync(path.join(temp, 'started'), 'utf8')) as [string, number];
    assert.equal(existsSync(own), false);
    for (let i = 0; i < 50 && runs(child); i++) await sleep(20);
    assert.equal(runs(child), false);
  }
});
