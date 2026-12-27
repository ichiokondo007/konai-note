import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGuard, sameAddress } from '../../src/main/network.ts';

const PAGE = 'file:///C:/Program%20Files/konai/src/index.html';
const URL_A = 'https://example.com/a.png';

test('guard: nothing goes to the network by itself, whoever asks', () => {
  const guard = createGuard([PAGE]);
  // What Chromium asked for at the first start, before its spell checker was switched off.
  for (const url of ['https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic', URL_A, 'http://localhost/', 'ws://example.com/', 'wss://example.com/', 'ftp://example.com/', 'devtools://devtools/x.js', 'data:text/plain,x', 'nonsense', '']) {
    for (const fromPage of [true, false]) assert.equal(guard.mayPass(url, fromPage), false, `${url} ${fromPage}`);
  }
});
test('guard: the address being fetched, for the main process, for as long as that takes', () => {
  const guard = createGuard([]);
  const [first, second] = [guard.allow(URL_A), guard.allow(URL_A)];
  const passes = (url = URL_A) => guard.mayPass(url, false);
  assert.deepEqual([passes(), passes(`${URL_A}?x`), passes('http://example.com/a.png'), passes('https://example.com/')], [true, false, false, false]);
  assert.equal(guard.mayPass(URL_A, true), false);
  first();
  first();
  assert.equal(passes(), true);
  second();
  assert.equal(passes(), false);
});
test('guard: an address in the own network is not let through, whoever has allowed it', () => {
  const guard = createGuard([]);
  guard.allow('http://127.0.0.1/a.png');
  assert.equal(guard.mayPass('http://127.0.0.1/a.png', false), false);
});
test('guard: the same address in another form', () => {
  const guard = createGuard([PAGE]);
  guard.allow('https://EXAMPLE.com/a b^|"(1).png#top');
  assert.equal(guard.mayPass('https://example.com/a%20b%5E%7C%22(1).png', false), true);
  assert.equal(guard.mayPass('file:///c:/Program Files/konai/src/index.html', true), true);
});
test('guard: files are for the main process, the page has its own ones and the pictures of the folder', () => {
  const guard = createGuard([PAGE]);
  assert.deepEqual([PAGE, 'file:///etc/passwd', 'file://server/share/x.png', 'konai-asset://p/a.png'].map((url) => [guard.mayPass(url, true), guard.mayPass(url, false)]), [[true, true], [false, true], [false, true], [true, true]]);
});
test('sameAddress: one place, in any form, and whatever part of it is named', () => {
  assert.equal(sameAddress(PAGE, 'file:///c:/Program Files/konai/src/index.html#a%20b'), true);
  for (const url of ['file:///C:/Program%20Files/konai/src/index.htm', `${PAGE}?x`, 'https://example.com/', '', 'nonsense']) assert.equal(sameAddress(url, PAGE), false, url);
  assert.equal(sameAddress('nonsense', 'nonsense'), false);
});
