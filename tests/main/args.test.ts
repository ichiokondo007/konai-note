import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { needsFullPath, target as targetOf, typedIn } from '../../src/main/args.ts';

// target works in the OS's own paths: on Windows path.resolve gives these a drive and backslashes.
const at = (p: string) => path.resolve(p);
const tree = new Map<string, 'dir' | 'file'>([
  ['/w/proj', 'dir'], ['/w/proj/.git', 'dir'], ['/w/proj/docs', 'dir'], ['/w/proj/docs/api.md', 'file'],
  ['/w/tree', 'dir'], ['/w/tree/.git', 'file'], ['/w/tree/a.md', 'file'],
  ['/w/solo', 'dir'], ['/w/solo/a.md', 'file'],
].map(([p, kind]) => [at(p), kind as 'dir' | 'file']));
const stat = (p: string) => tree.get(p) ?? null;
type Stat = typeof stat;
const target = (args: string[], cwd: string | null, look: Stat, home = at('/home/me'), real = (p: string) => p) => targetOf(args, cwd, look, home, real, (p) => p);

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
test('a file under a .git that would make the whole home or drive the project: its own folder', () => {
  /** What a file at `file` opens when there is a .git in `git`. */
  const opened = (git: string, file: string, home?: string, real?: (p: string) => string) => {
    const there = new Map<string, 'dir' | 'file'>([[path.join(at(git), '.git'), 'dir'], [at(file), 'file']]);
    return target([at(file)], at('/w'), (p) => there.get(p) ?? null, home, real);
  };
  const own = { root: at('/home/me/docs/deep'), file: 'a.md' };
  for (const git of ['/home/me', '/home', '/']) assert.deepEqual(opened(git, '/home/me/docs/deep/a.md'), own, git);
  assert.deepEqual(opened('/', '/srv/a.md'), { root: at('/srv'), file: 'a.md' });
  // The home by another way (a symlink).
  assert.deepEqual(opened('/home/me', '/home/me/docs/deep/a.md', at('/var/home/me'), (p) => (p.startsWith(at('/home')) ? p.replace(at('/home'), at('/var/home')) : p)), own);
  // A project in the home, and one beside it, is one as before.
  assert.deepEqual(opened('/home/me/docs', '/home/me/docs/deep/a.md'), { root: at('/home/me/docs'), file: 'deep/a.md' });
  assert.deepEqual(opened('/home/me2', '/home/me2/x/a.md'), { root: at('/home/me2'), file: 'x/a.md' });
  // A file right in the home.
  assert.deepEqual(opened('/home/me', '/home/me/a.md'), { root: at('/home/me'), file: 'a.md' });
});
test('the names are those on the disk, of the file and of the folders', () => {
  const lower = (p: string): string => p.toLowerCase();
  const named = (p: string): string => [...tree.keys()].find((one) => lower(one) === lower(p)) ?? p;
  const open = (arg: string) => targetOf([arg], at('/w'), (p) => stat(named(p)), at('/home/me'), (p) => p, named);
  assert.deepEqual(open('PROJ/Docs/API.md'), { root: at('/w/proj'), file: 'docs/api.md' });
  assert.deepEqual(open('PROJ'), { root: at('/w/proj'), file: null });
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
test('typedIn: the current folder, whatever is inherited', () => {
  const same = (p: string) => p;
  const [own, exe, cwd] = [at('/apps/konai-note'), at('/apps/konai-note/konai-note.exe'), at('/w/proj')];
  assert.equal(typedIn({}, exe, cwd, same), cwd);
  // The app itself, typed in its own folder.
  assert.equal(typedIn({}, exe, own, same), own);
  // An AppImage, and any program started from another one.
  assert.equal(typedIn({ APPIMAGE: '/x.AppImage', APPDIR: '/apps/konai-note', OWD: '/other' }, exe, cwd, same), cwd);
  // An installed app, started from the terminal in some portable one, konai-note's own included.
  assert.equal(typedIn({ PORTABLE_EXECUTABLE_FILE: 'C:\\p\\konai-note.exe', PORTABLE_EXECUTABLE_APP_FILENAME: 'konai-note' }, exe, cwd, same), cwd);
});
test('typedIn: not known in the portable app, which stands where it has unpacked itself', () => {
  assert.equal(typedIn({ PORTABLE_EXECUTABLE_FILE: 'C:\\p\\konai-note.exe' }, at('/tmp/2abc/konai-note.exe'), at('/tmp/2abc'), (p) => p), null);
  // The two in different forms.
  assert.equal(typedIn({ PORTABLE_EXECUTABLE_FILE: 'C:\\p\\konai-note.exe' }, at('/tmp/LONG~1/konai-note.exe'), at('/tmp/longer'), (p) => p.replace('LONG~1', 'longer')), null);
});
test('needsFullPath: only for a relative path that is typed no one knows where', () => {
  assert.deepEqual([needsFullPath(['.'], null), needsFullPath([at('/w')], null), needsFullPath([], null), needsFullPath(['.'], at('/w'))], [true, false, false, false]);
});
