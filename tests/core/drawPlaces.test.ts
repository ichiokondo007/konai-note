import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawPlaces } from '../../src/core/drawPlaces.ts';

const linux = { platform: 'linux', env: {}, home: '/home/u', chosen: null, root: null };
const windows = { platform: 'win32', env: {}, home: 'C:\\Users\\u', chosen: null, root: null };
const FIXED = ['/home/u/.local/bin/konai-draw', '/usr/local/bin/konai-draw'];

test('Linux: the chosen one, then PATH in its order, then the usual places', () => {
  assert.deepEqual(drawPlaces({ ...linux, chosen: '/opt/k/konai-draw.AppImage', env: { PATH: '/b:/a/' } }),
    ['/opt/k/konai-draw.AppImage', '/b/konai-draw', '/a/konai-draw', ...FIXED]);
  assert.deepEqual(drawPlaces(linux), FIXED);
});

test('Windows: konai-draw.exe on PATH, then where installers put it', () => {
  const env = { Path: 'C:\\tools\\;"D:\\with;semicolon";E:/x;\\\\server\\share', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', ProgramFiles: 'C:\\Program Files' };
  assert.deepEqual(drawPlaces({ ...windows, chosen: 'F:\\portable\\konai-draw-0.9.3.exe', env }), [
    'F:\\portable\\konai-draw-0.9.3.exe',
    'C:\\tools\\konai-draw.exe',
    'D:\\with;semicolon\\konai-draw.exe',
    'E:\\x\\konai-draw.exe',
    '\\\\server\\share\\konai-draw.exe',
    'C:\\Users\\u\\AppData\\Local\\Programs\\konai-draw\\konai-draw.exe',
    'C:\\Program Files\\konai-draw\\konai-draw.exe',
  ]);
  assert.deepEqual(drawPlaces(windows), []);
});

test('only absolute paths', () => {
  assert.deepEqual(drawPlaces({ ...linux, chosen: 'konai-draw', env: { PATH: ':.:bin:~/bin::"/q"' } }), FIXED);
  assert.deepEqual(drawPlaces({ ...linux, home: '' }), ['/usr/local/bin/konai-draw']);
  assert.deepEqual(drawPlaces({ ...windows, chosen: '\\k\\konai-draw.exe', env: { PATH: ';.;bin;\\tools;C:tools;""' } }), []);
});

test('Windows: a script is not taken', () => {
  for (const chosen of ['C:\\k\\konai-draw.cmd', 'C:\\k\\konai-draw.bat', 'C:\\k\\konai-draw']) assert.deepEqual(drawPlaces({ ...windows, chosen }), []);
  assert.deepEqual(drawPlaces({ ...windows, chosen: 'C:\\k\\K.EXE' }), ['C:\\k\\K.EXE']);
});

test('nothing in the folder that is open, the chosen one neither', () => {
  const env = { PATH: '/p/bin:/p:/other/../p/x:/p2:/p/../q' };
  assert.deepEqual(drawPlaces({ ...linux, root: '/p/', chosen: '/p/konai-draw', env }), ['/p2/konai-draw', '/p/../q/konai-draw', ...FIXED]);
  // Capitals count on Linux, not on Windows.
  assert.deepEqual(drawPlaces({ ...linux, root: '/P', env: { PATH: '/p' } }), ['/p/konai-draw', ...FIXED]);
  assert.deepEqual(drawPlaces({ ...windows, root: 'C:\\Proj', chosen: 'c:/proj/konai-draw.exe', env: { PATH: 'c:\\PROJ\\bin;C:\\proj\\;C:\\project' } }),
    ['C:\\project\\konai-draw.exe']);
  assert.deepEqual(drawPlaces({ ...windows, root: 'C:\\', env: { PATH: 'C:\\a;D:\\a' } }), ['D:\\a\\konai-draw.exe']);
});

test('the same place only once', () => {
  assert.deepEqual(drawPlaces({ ...linux, chosen: '/usr/local/bin/konai-draw', env: { PATH: '/home/u/.local/bin:/usr//local/bin/:/home/u/./.local/bin' } }),
    ['/usr/local/bin/konai-draw', '/home/u/.local/bin/konai-draw']);
  assert.deepEqual(drawPlaces({ ...windows, chosen: 'C:\\T\\Konai-Draw.exe', env: { PATH: 'c:\\t;C:/t/' } }), ['C:\\T\\Konai-Draw.exe']);
});

test('Windows: no other way of writing a path leads into the folder that is open', () => {
  const places = (path: string): string[] => drawPlaces({ ...windows, root: 'C:\\proj', chosen: `${path}\\konai-draw.exe`, env: { PATH: path } });
  for (const path of ['\\\\?\\C:\\proj\\bin', '\\\\.\\C:\\proj\\bin', '//?/C:/proj/bin', '//./C:/proj/bin', 'C:\\proj.\\bin', 'C:\\proj \\bin', 'C:\\Proj. .\\bin']) {
    assert.deepEqual(places(path), [], path);
  }
  // The path that is given stays as it is written.
  assert.deepEqual(places('C:\\other.\\bin'), ['C:\\other.\\bin\\konai-draw.exe']);
  assert.deepEqual(drawPlaces({ ...windows, root: 'C:\\proj.', env: { PATH: 'C:\\proj\\bin' } }), []);
});
