import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { bundles } from '../../scripts/bundles.mjs';

/** What esbuild makes, by the file's name. */
async function made(debug: boolean): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const bundle of bundles({ debug })) {
    const { outputFiles } = await build({ ...bundle, write: false });
    for (const { path, text } of outputFiles) files.set(path.replace(/^.*[\\/]/, ''), text);
  }
  return files;
}

/** Without the numbers esbuild puts after a name that is taken: one name more changes those of others. */
const plain = (code: string): string => code.replace(/([A-Za-z_$])\d+\b/g, '$1');

/** code without the one place that is there from `from` to `to` (which stays). */
function without(code: string, from: string, to: string): string {
  const at = code.indexOf(from);
  assert.ok(at >= 0 && code.indexOf(from, at + 1) < 0, `${from} must be there exactly once`);
  return code.slice(0, at) + code.slice(code.indexOf(to, at + from.length));
}

test('the app that ships is the one of the smoke test, without the debug object, its answers and its konai-draw', async () => {
  const [shipped, smoke] = [await made(false), await made(true)];
  assert.deepEqual([...shipped.keys()].sort(), ['app.css', 'app.js', 'main.cjs', 'preload.cjs']);
  for (const [name, text] of shipped) assert.doesNotMatch(text, /konaiNoteDebug|installDebug|KONAI_NOTE_|no text node has/, name);

  // All that is taken away here is what the smoke test has more: whatever else differs fails.
  let page = plain(smoke.get('app.js')!);
  page = without(page, '// src/editor/debug.ts\ninit_dist();\n', '\n// ').replace('\n\n\n', '\n\n');
  page = without(page, '// src/editor/debug.ts\n', '// src/');
  page = without(page, 'function viewOf(pane) {', 'async function createPane(');
  page = without(page, '  KONAI_NOTE_DEBUG: installDebug({', '  folder.followSoon().catch(');
  let main = without(smoke.get('main.cjs')!, 'KONAI_NOTE_DEBUG: answersYes = ', 'async function confirm(');
  main = without(main, 'KONAI_NOTE_DEBUG: fixedDraw = ', 'var openRoot = ');
  for (const [name, text] of [['app.js', page], ['main.cjs', main], ['app.css', smoke.get('app.css')!], ['preload.cjs', smoke.get('preload.cjs')!]] as const) {
    const [want, got] = [plain(shipped.get(name)!).split('\n'), plain(text).split('\n')];
    const at = want.findIndex((line, i) => line !== got[i]);
    // Not assert.equal on millions of letters.
    assert.ok(at < 0 && want.length === got.length, `${name}, line ${at + 1}:\n${want.slice(at, at + 3).join('\n')}\n---\n${got.slice(at, at + 3).join('\n')}`);
  }
});
