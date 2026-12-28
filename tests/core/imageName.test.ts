import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imageMarkdown, imageName } from '../../src/core/imageName.ts';

const NOW = new Date(2026, 0, 2, 3, 4, 5);

test('imageName: a picture keeps its name', () => {
  for (const name of ['a.png', '構成 図 #1.JPG', 'a.b.svg']) assert.equal(imageName({ name, type: '' }, NOW), name);
});

test('imageName: what cannot be in a name becomes -', () => {
  assert.equal(imageName({ name: 'a:b?.png', type: '' }, NOW), 'a-b-.png');
  assert.equal(imageName({ name: '..\\x/y.png', type: '' }, NOW), '..-x-y.png');
});

test('imageName: the time when there is no name to use', () => {
  assert.equal(imageName({ name: '', type: 'image/png' }, NOW), 'image-20260102-030405.png');
  assert.equal(imageName({ name: 'con.png', type: '' }, NOW), 'image-20260102-030405.png');
  assert.equal(imageName({ name: '.jpg', type: '' }, NOW), 'image-20260102-030405.jpg');
});

test('imageName: null for what is no picture', () => {
  assert.equal(imageName({ name: 'a.txt', type: 'text/plain' }, NOW), null);
  assert.equal(imageName({ name: 'a.txt', type: 'image/png' }, NOW), null);
  assert.equal(imageName({ name: '', type: 'text/plain' }, NOW), null);
  assert.equal(imageName({ name: 'png', type: '' }, NOW), null);
});

test('imageMarkdown', () => {
  assert.equal(imageMarkdown({ name: 'a.png', link: '../asset/a.png' }), '![a.png](../asset/a.png)');
  assert.equal(imageMarkdown({ name: 'a[1]\\.png', link: 'x' }), '![a\\[1\\]\\\\.png](x)');
  assert.equal(imageMarkdown({ name: 'a`b<i>.png', link: 'x' }), '![a\\`b\\<i>.png](x)');
  // An empty line would end it, and an entity would be read as its letter.
  assert.equal(imageMarkdown({ name: 'a\n\n# b\r\nc.png', link: 'x' }), '![a # b c.png](x)');
  assert.equal(imageMarkdown({ name: '&copy;&#65; 1&2;.png', link: 'x' }), '![\\&copy;\\&#65; 1\\&2;.png](x)');
});
