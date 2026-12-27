import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shownName } from '../../src/core/shownName.ts';

test('shownName: what would hide the ending is seen', () => {
  const names = {
    'b.txt?\n\nPress Rename to go on.\n\n\n.sh': 'b.txt?<U+000A><U+000A>Press Rename to go on.<U+000A><U+000A><U+000A>.sh',
    'note\u202Etxt.sh': 'note<U+202E>txt.sh',
    [`ok.txt${' '.repeat(200)}.sh`]: 'ok.txt<␣×200>.sh',
    'a\r\t\x7F\x85.md': 'a<U+000D><U+0009><U+007F><U+0085>.md',
    'a\u2028b\u2029\u200B\uFEFF\u2066.md': 'a<U+2028>b<U+2029><U+200B><U+FEFF><U+2066>.md',
    // A letter that is not seen, a joiner with nothing to join, a form of nothing, half a pair.
    'a\u3164\u200Db\uFE0F\uFE0F\uD800.md': 'a<U+3164><U+200D>b\uFE0F<U+FE0F><U+D800>.md',
    'a\u3000\u00A0 \u2800b': 'a<␣×4>b',
    [`a${'\u0301'.repeat(120)}b.sh`]: `a${'\u0301'.repeat(4)}<◌×116>b.sh`,
    // One that is not seen among them does not start the count anew.
    [`か\u3099${'\u0301'.repeat(3)}\u034F${'\u0301'.repeat(3)}.md`]: `か\u3099${'\u0301'.repeat(3)}<◌×4>.md`,
    'a <U+202E>.md': 'a <U+202E>.md',
  };
  for (const [name, shown] of Object.entries(names)) assert.equal(shownName(name), shown);
});
test('shownName: what people write stays as it is', () => {
  for (const name of ['', 'a.md', '.bashrc', '会議の メモ\u3000二.md', 'か\u3099き\u3099.md', 'e\u0301.md', 'e\u0302\u0323\u0301\u0308.md', '葛\u{E0100}城.md', '👩‍👩‍👧‍👦👍🏽.md', '❤️‍🔥 1️⃣ ☎️.md', '🇯🇵🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}.md', '한국어.md', 'שלום.md', 'x'.repeat(77) + '.md']) assert.equal(shownName(name), name);
});
test('shownName: a long one loses its middle, never its ending', () => {
  assert.equal(shownName(`${'a'.repeat(100)}.txt${'b'.repeat(100)}.sh`), `${'a'.repeat(39)}…${'b'.repeat(37)}.sh`);
  const ending = `.${'x'.repeat(90)}`;
  assert.equal(shownName(`${'a'.repeat(100)}${ending}`), `${'a'.repeat(39)}…${ending}`);
  assert.equal(shownName(`ab${ending}`), `ab${ending}`);
  // By what is seen as one letter: no family is torn apart.
  assert.equal(shownName('👩‍👩‍👧‍👦'.repeat(100)), `${'👩‍👩‍👧‍👦'.repeat(39)}…${'👩‍👩‍👧‍👦'.repeat(40)}`);
  assert.equal(shownName(`a.b/${'c'.repeat(100)}`), `a.b/${'c'.repeat(35)}…${'c'.repeat(40)}`);
});
