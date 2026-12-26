import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openKind } from '../../src/core/openKind.ts';

test('openKind: the known kinds open, whatever the case of the extension', () => {
  const names = [
    'a.pdf', 'a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp', 'a.bmp', 'a.avif', 'a.ico', 'a.tif', 'a.tiff', 'a.heic',
    'a.mp3', 'a.wav', 'a.ogg', 'a.flac', 'a.m4a', 'a.mp4', 'a.mov', 'a.webm', 'a.mkv', 'a.avi',
    'a.doc', 'a.docx', 'a.xls', 'a.xlsx', 'a.ppt', 'a.pptx', 'a.odt', 'a.ods', 'a.odp',
    'a.txt', 'a.md', 'a.markdown', 'a.csv', 'a.tsv', 'a.json', 'a.yaml', 'a.yml', 'a.toml', 'a.xml', 'a.log',
    'a.zip', 'a.konai', 'A.PDF', '表 1.Xlsx', 'a.exe.pdf',
  ];
  assert.deepEqual(names.filter((name) => openKind(name) !== 'open'), []);
});

test('openKind: everything else is only shown in its folder', () => {
  const names = [
    'a.exe', 'a.BAT', 'a.cmd', 'a.com', 'a.msi', 'a.ps1', 'a.vbs', 'a.js', 'a.jar', 'a.lnk', 'a.scr', 'a.sh',
    'a.desktop', 'a.app', 'a.html', 'a.htm', 'a.svg', 'a.SVG', 'README', 'pdf', '', '.', 'a.', 'a.pdf.exe', 'a.txt.',
    'a.txt ', 'a.txt\n', 'a.tx t', 'x.unknown', 'a.docm', 'constructor', 'a.constructor',
  ];
  assert.deepEqual(names.filter((name) => openKind(name) !== 'reveal'), []);
});
