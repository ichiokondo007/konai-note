import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mayUse } from '../../src/main/permissions.ts';

const PAGE = 'file:///app/src/index.html';
const isPage = (url: string) => url === PAGE;

test('mayUse: writing to the clipboard, for the page itself, and nothing else', () => {
  const page = { isMainFrame: true, requestingUrl: PAGE };
  assert.equal(mayUse('clipboard-sanitized-write', page, isPage), true);
  for (const permission of ['clipboard-read', 'deprecated-sync-clipboard-read', 'media', 'geolocation', 'notifications', 'fullscreen', 'openExternal', 'fileSystem', 'display-capture', 'local-fonts', 'hid', 'unknown', '', 'what comes later']) {
    assert.equal(mayUse(permission, page, isPage), false, permission);
  }
});
test('mayUse: nothing for a frame in the page, another page, or no one', () => {
  for (const asking of [{ isMainFrame: false, requestingUrl: PAGE }, { isMainFrame: true, requestingUrl: 'https://example.com/' }, { isMainFrame: true, requestingUrl: '' }, { isMainFrame: true }]) {
    assert.equal(mayUse('clipboard-sanitized-write', asking, isPage), false, JSON.stringify(asking));
  }
});
