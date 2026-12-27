import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkedLines, reportStart, type StartParts } from '../../src/main/startReport.ts';

test('what is opened, and whether a.md is in the list', () => {
  assert.deepEqual(checkedLines('/w', true, { file: 'docs/x.md', kind: 'markdown', dirty: false, tree: ['docs', 'docs/x.md', 'a.md'] }),
    { ok: true, lines: ['opened {"root":"/w","file":"docs/x.md","kind":"markdown","sandboxed":true}', 'ok packaged'] });
  for (const shown of [{ file: null, kind: 'none', tree: ['b.md'] }, { tree: 'a.md' }, null, 'a.md']) {
    const { ok, lines } = checkedLines(null, true, shown);
    assert.equal(ok, false);
    assert.match(lines.at(-1)!, /^FAIL packaged — /);
  }
});

/** Runs a start, and gives the lines in the report and how the app ended (null: it goes on). */
async function start(env: NodeJS.ProcessEnv, shown: () => Promise<unknown> = async () => ({ tree: ['a.md'] })) {
  const dir = mkdtempSync(path.join(tmpdir(), 'konai-note-report-'));
  const file = path.join(dir, 'report.txt');
  let ready: Promise<void> | null = null;
  let printed = '';
  let ended: number | null = null;
  const parts: StartParts = {
    stdout: { write: (text, done) => { printed += text; done(); } },
    onReady: (then) => { ready = then(); },
    startedAt: () => Date.now() - 1000,
    root: () => '/w',
    sandboxed: () => true,
    shown,
    end: async (status) => { ended = status; },
  };
  try {
    reportStart({ KONAI_NOTE_REPORT: file, ...env }, parts);
    await (ready as Promise<void> | null)?.catch(() => {});
    // The report has the same as the standard output.
    assert.equal(existsSync(file) ? readFileSync(file, 'utf8') : '', printed);
    return { asked: ready !== null, ended, lines: printed.split('\n').slice(0, -1) };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test('nothing is said, and the page is not listened to, unless it is asked for', async () => {
  assert.deepEqual(await start({}), { asked: false, ended: null, lines: [] });
  assert.deepEqual(await start({ KONAI_NOTE_CHECK: '', KONAI_NOTE_TIMING: '0' }), { asked: false, ended: null, lines: [] });
});
test('the time is said, and the app goes on', async () => {
  const { ended, lines } = await start({ KONAI_NOTE_TIMING: '1' });
  assert.equal(ended, null);
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /^startup 1\d\d\d$/);
});
test('the check ends the app with its verdict', async () => {
  const good = await start({ KONAI_NOTE_CHECK: '1' });
  assert.deepEqual([good.ended, good.lines.at(-1)], [0, 'ok packaged']);
  const bad = await start({ KONAI_NOTE_CHECK: '1' }, async () => { throw new Error('no page'); });
  assert.deepEqual([bad.ended, bad.lines.at(-1)], [1, 'FAIL packaged — Error: no page']);
});
test('the check ends the app also when its report cannot be written', async () => {
  const { ended } = await start({ KONAI_NOTE_CHECK: '1', KONAI_NOTE_REPORT: path.join(tmpdir(), 'konai-note-no-such-folder', 'report.txt') });
  assert.equal(ended, 1);
});
