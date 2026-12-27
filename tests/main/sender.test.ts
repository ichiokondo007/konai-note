import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { refusal } from '../../src/main/sender.ts';

const PAGE = 'file:///app/src/index.html';
const ask = (sender: string, senderFrame: { url: string; parent: unknown } | null) => refusal({ sender, senderFrame }, (window) => window === 'own', (url) => url === PAGE);

test('refusal: only the main frame of the own window, on the own page, is answered', () => {
  assert.equal(ask('own', { url: PAGE, parent: null }), null);
  assert.match(ask('other', { url: PAGE, parent: null }) ?? '', /window/);
  assert.match(ask('own', { url: PAGE, parent: {} }) ?? '', /from a frame/);
  assert.match(ask('own', { url: 'https://example.com/', parent: null }) ?? '', /another page/);
  assert.match(ask('own', null) ?? '', /gone/);
});
test('all that the page sends comes through ipc.ts', () => {
  const src = new URL('../../src/main/', import.meta.url);
  const listening = readdirSync(src).filter((file) => /\bipcMain\b|\.ipc\b|ipc-message/.test(readFileSync(new URL(file, src), 'utf8')));
  assert.deepEqual(listening, ['ipc.ts']);
});
