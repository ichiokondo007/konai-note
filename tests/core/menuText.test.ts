import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crepeLabels } from '../../src/core/i18n.ts';
import { menuText } from '../../src/core/menuText.ts';

test('menu text: a slash of either width, and the names as the items have them', () => {
  for (const line of ['/見出し1', '／見出し1', '／見出し１', '／見出し　１', '/見出し 1', '/見出し  1']) assert.equal(menuText(line), '/見出し 1', line);
  assert.equal(menuText('／ｈｅａｄｉｎｇ２'), '/heading 2');
  assert.equal(menuText('/ﾘｽﾄ'), '/リスト');
  for (const line of ['/', '／']) assert.equal(menuText(line), '/');
  assert.equal(menuText('／見出し'), '/見出し');
  // What is on its way to a number stays one that is found.
  assert.equal(menuText('／見出し '), '/見出し ');
});

test('menu text: the words that find the item for a drawing are found as they are typed', () => {
  // As the menu looks for it (Crepe).
  const finds = (line: string, lang: 'ja' | 'en'): boolean => crepeLabels(lang)['slashMenu.drawing'].toLowerCase().includes(menuText(line)!.slice(1).toLowerCase());
  for (const line of ['/konai-draw', '/図', '／図', '／ｋｏｎａｉ－ｄｒａｗ', '/Konai']) assert.ok(finds(line, 'ja'), line);
  for (const line of ['/konai-draw', '/drawing']) assert.ok(finds(line, 'en'), line);
});

test('menu text: no slash at the beginning', () => {
  for (const line of ['', '見出し', ' /', 'a／', '1/2']) assert.equal(menuText(line), null, line);
});
