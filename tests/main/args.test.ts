import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { target } from '../../src/main/args.ts';

// target works in the OS's own paths: on Windows path.resolve gives these a drive and backslashes.
const at = (p: string) => path.resolve(p);
const tree = new Map<string, 'dir' | 'file'>([
  ['/w/proj', 'dir'], ['/w/proj/.git', 'dir'], ['/w/proj/docs', 'dir'], ['/w/proj/docs/api.md', 'file'],
  ['/w/tree', 'dir'], ['/w/tree/.git', 'file'], ['/w/tree/a.md', 'file'],
  ['/w/solo', 'dir'], ['/w/solo/a.md', 'file'],
].map(([p, kind]) => [at(p), kind as 'dir' | 'file']));
const stat = (p: string) => tree.get(p) ?? null;

test('a folder', () => {
  assert.deepEqual(target(['.'], at('/w/proj'), stat), { root: at('/w/proj'), file: null });
  assert.deepEqual(target([at('/w/proj/docs')], at('/w/solo'), stat), { root: at('/w/proj/docs'), file: null });
});
test('a file: the folder with .git is the root', () => {
  assert.deepEqual(target(['docs/api.md'], at('/w/proj'), stat), { root: at('/w/proj'), file: 'docs/api.md' });
  assert.deepEqual(target(['api.md'], at('/w/proj/docs'), stat), { root: at('/w/proj'), file: 'docs/api.md' });
});
test('a file in a Git worktree, where .git is a file', () => {
  assert.deepEqual(target(['a.md'], at('/w/tree'), stat), { root: at('/w/tree'), file: 'a.md' });
});
test('a file with no .git above it: its own folder', () => {
  assert.deepEqual(target(['a.md'], at('/w/solo'), stat), { root: at('/w/solo'), file: 'a.md' });
});
test('nothing there, or no argument', () => {
  assert.equal(target(['nope'], at('/w/proj'), stat), null);
  assert.equal(target([], at('/w/proj'), stat), null);
});
test('only the first argument counts', () => {
  assert.equal(target(['nope', '.'], at('/w/proj'), stat), null);
});
test('where the command was typed is not known: only an absolute path', () => {
  for (const arg of ['.', 'docs', '']) assert.equal(target([arg], null, () => 'dir'), null);
  assert.deepEqual(target([at('/w/proj')], null, stat), { root: at('/w/proj'), file: null });
});
