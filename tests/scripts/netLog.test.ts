import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { hostsAsked } from '../../scripts/netLog.mjs';

test('hostsAsked: every host in the log but this computer, also when its end is cut off', (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'konai-note-log-')), 'net.json');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true }));
  const events = [
    { type: 1, params: { url: 'https://a.example/x?y' } }, { type: 1, params: { url: 'http://127.0.0.1:80/' } }, { type: 1, params: { url: 'file:///x' } },
    { type: 2, params: { host: 'https://b.example:443' } }, { type: 2, params: { hostname: 'c.example' } }, { type: 7, params: { address: '9.9.9.9:443' } },
    { type: 7, params: { address: '127.0.0.1:80' } }, { type: 8, params: { address: '8.8.8.8:53' } }, { type: 3 },
  ].map((event) => `${JSON.stringify(event)},`);
  fs.writeFileSync(file, ['{"constants":{"logEventTypes":{"TCP_CONNECT_ATTEMPT":7}},', '"events": [', ...events, '{"type":1,"params":{"url":"https://d.exa'].join('\n'));
  assert.deepEqual(hostsAsked(file), ['9.9.9.9', 'a.example', 'b.example', 'c.example']);
  fs.writeFileSync(file, `{"constants":{"logEventTypes":{}},\n"events": [\n{"type":1,"params":{"url":"https://a.example/"}}],\n"polledData": {}}\n`);
  assert.deepEqual(hostsAsked(file), ['a.example']);
});
