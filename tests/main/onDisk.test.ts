import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onDisk } from '../../src/main/onDisk.ts';

const DISK: Record<string, string[]> = {
  'C:\\': ['Users', 'Work'],
  'C:\\Users': ['Me'],
  'C:\\Work': ['Proj', '計画'],
  'C:\\Work\\Proj': ['Docs', 'README.md', 'case.md', 'Case.md'],
  'C:\\Work\\Proj\\Docs': ['Ärger.md'],
  '\\\\server\\share\\': ['A.md'],
};
const names = (dir: string): string[] => {
  const there = DISK[dir];
  if (!there) throw new Error(`EPERM: ${dir}`);
  return there;
};
const found = (abs: string): string => onDisk(abs, names, 'win32');

test('onDisk: on Windows, the file and the folders on the way as they are there', () => {
  assert.equal(found('C:\\Work\\Proj\\readme.md'), 'C:\\Work\\Proj\\README.md');
  assert.equal(found('C:\\work\\PROJ\\docs\\ÄRGER.MD'), 'C:\\Work\\Proj\\Docs\\Ärger.md');
  assert.equal(found('C:\\work\\計画'), 'C:\\Work\\計画');
  assert.equal(found('\\\\server\\share\\a.md'), '\\\\server\\share\\A.md');
  assert.equal(found('C:\\'), 'C:\\');
});
test('onDisk: a name that is there as it was typed is that one', () => {
  for (const name of ['case.md', 'Case.md']) assert.equal(found(`C:\\Work\\Proj\\${name}`), `C:\\Work\\Proj\\${name}`);
});
test('onDisk: what cannot be found stays as it was typed', () => {
  assert.equal(found('C:\\users\\me\\X\\y.md'), 'C:\\Users\\Me\\X\\y.md');
  assert.equal(found('C:\\WORK\\PROJ~1\\a.md'), 'C:\\Work\\PROJ~1\\a.md');
});
test('onDisk: on Linux nothing is looked up', () => {
  assert.equal(onDisk('/w/readme.md', () => assert.fail('looked up'), 'linux'), '/w/readme.md');
});
