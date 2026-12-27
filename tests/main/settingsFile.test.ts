import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DEFAULTS } from '../../src/core/settings.ts';
import { openSettings } from '../../src/main/settingsFile.ts';

async function folder(t: TestContext): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'konai-note-settings-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('settings: none yet, then what was changed is there at the next start', async (t) => {
  const dir = await folder(t);
  const file = path.join(dir, 'settings.json');
  const settings = openSettings(file, { ...DEFAULTS, lang: 'ja' });
  assert.deepEqual(settings.now, { ...DEFAULTS, lang: 'ja' });
  // Several at once: the last one stays, and nothing else is left in the folder.
  await Promise.all([settings.change({ theme: 'dark' }), settings.change({ fontSize: 18 }), settings.change({ theme: 'light' })]);
  assert.deepEqual(await fs.readdir(dir), ['settings.json']);
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, lang: 'ja', theme: 'light', fontSize: 18 });
});

test('settings: the file is written only when something is another', async (t) => {
  const file = path.join(await folder(t), 'settings.json');
  const settings = openSettings(file, DEFAULTS);
  await settings.change({ theme: DEFAULTS.theme });
  await assert.rejects(fs.stat(file));
  await settings.change({ theme: 'dark' });
  const { ino, mtimeMs } = await fs.stat(file);
  await settings.change({ theme: 'dark' });
  const again = await fs.stat(file);
  assert.deepEqual([again.ino, again.mtimeMs], [ino, mtimeMs]);
});

test('settings: a broken file gives the defaults, and stays until something is changed', async (t) => {
  const file = path.join(await folder(t), 'settings.json');
  await fs.writeFile(file, '{broken');
  const settings = openSettings(file, DEFAULTS);
  assert.deepEqual(settings.now, DEFAULTS);
  await settings.change({});
  assert.equal(await fs.readFile(file, 'utf8'), '{broken');
  await settings.change({ sidebar: false });
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { ...DEFAULTS, sidebar: false });
});

test('settings: what could not be written is the setting all the same, and goes in with the next one', async (t) => {
  const dir = path.join(await folder(t), 'profile');
  const file = path.join(dir, 'settings.json');
  const settings = openSettings(file, DEFAULTS);
  await assert.rejects(settings.change({ theme: 'dark' }));
  assert.equal(settings.now.theme, 'dark');
  await settings.settled();
  await fs.mkdir(dir);
  await settings.change({ sidebar: false });
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, theme: 'dark', sidebar: false });
});

test('settings: of two running apps, each changes only its own in the file', async (t) => {
  const file = path.join(await folder(t), 'settings.json');
  const [a, b] = [openSettings(file, DEFAULTS), openSettings(file, DEFAULTS)];
  const place = { x: 10, y: 20, width: 800, height: 600, maximized: false };
  await a.change({ theme: 'light' });
  await b.change({ theme: 'dark', sideWidth: 300 });
  // The page sends all there is, and the window is moved: what a has written before is not written again.
  await a.change({ ...a.now, view: 'source' });
  await a.change({ window: place });
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, theme: 'dark', sideWidth: 300, view: 'source', window: place });
  // What holds in a running app does not change under it.
  assert.equal(a.now.theme, 'light');
  // The same place once more, as another object: nothing to write.
  const { ino } = await fs.stat(file);
  await a.change({ window: { ...place } });
  assert.equal((await fs.stat(file)).ino, ino);
});

test('settings: a file broken meanwhile gets what holds here', async (t) => {
  const file = path.join(await folder(t), 'settings.json');
  const settings = openSettings(file, DEFAULTS);
  await settings.change({ theme: 'dark', fontSize: 18 });
  await fs.writeFile(file, '{broken');
  await settings.change({ sidebar: false });
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, theme: 'dark', fontSize: 18, sidebar: false });
  // One setting of another kind: the others of the file count.
  await fs.writeFile(file, JSON.stringify({ ...DEFAULTS, theme: 5, view: 'split' }));
  await settings.change({ fontSize: 20 });
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, theme: 'dark', view: 'split', fontSize: 20 });
});

test('settings: a file that cannot be read just now is left alone, and what was chosen goes in later', async (t) => {
  const file = path.join(await folder(t), 'settings.json');
  let refused: string | null = null;
  const a = openSettings(file, DEFAULTS, async (p) => {
    if (refused) throw Object.assign(new Error('refused on purpose'), { code: refused });
    return fs.readFile(p, 'utf8');
  });
  await a.change({ theme: 'light' });
  await openSettings(file, DEFAULTS).change({ theme: 'dark', sideWidth: 300 });
  const before = await fs.readFile(file, 'utf8');
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    refused = code;
    await assert.rejects(a.change({ fontSize: a.now.fontSize + 1 }), { code });
    assert.equal(await fs.readFile(file, 'utf8'), before);
  }
  assert.equal(a.now.fontSize, DEFAULTS.fontSize + 3);
  // As at closing: the place of the window is told, and is the same one.
  refused = null;
  await a.change({ window: a.now.window });
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, theme: 'dark', sideWidth: 300, fontSize: DEFAULTS.fontSize + 3 });
});

test('settings: a file that is gone meanwhile is made again of what holds here', async (t) => {
  const file = path.join(await folder(t), 'settings.json');
  const settings = openSettings(file, DEFAULTS);
  await settings.change({ theme: 'dark' });
  await fs.rm(file);
  await settings.change({ sidebar: false });
  assert.deepEqual(openSettings(file, DEFAULTS).now, { ...DEFAULTS, theme: 'dark', sidebar: false });
});
