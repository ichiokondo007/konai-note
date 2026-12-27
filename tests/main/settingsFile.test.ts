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
