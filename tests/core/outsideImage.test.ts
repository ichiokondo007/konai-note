import assert from 'node:assert/strict';
import { test } from 'node:test';
import { imageType, mayFetch } from '../../src/core/outsideImage.ts';

test('mayFetch: http and https to the internet', () => {
  for (const url of [
    'https://example.com/a.png', 'http://example.com:8080/a.png', 'HTTPS://Example.COM/a', 'https://8.8.8.8/a.png', 'https://172.32.0.1/', 'https://192.169.0.1/',
    'https://100.128.0.1/', 'https://198.17.0.1/', 'https://198.20.0.1/', 'https://[2606:4700::1111]/a.png', 'https://localhost.example.com/', 'https://10.example.com/', 'https://例え.jp/図.png',
  ]) assert.equal(mayFetch(url), true, url);
});

test('mayFetch: nothing else than http and https', () => {
  for (const url of ['', 'a.png', '//example.com/a.png', 'file:///etc/passwd', 'ftp://example.com/a.png', 'data:image/png;base64,AAAA', 'konai-asset://p/a.png', 'javascript:alert(1)', 'https://', 'https://user:pass@example.com/a.png']) {
    assert.equal(mayFetch(url), false, url);
  }
});

test('mayFetch: not this computer, nor the network it is in, however the address is written', () => {
  for (const host of [
    'localhost', 'LOCALHOST', 'localhost.', 'localhost..', '198.18.0.1', '198.19.255.255', 'a.localhost', 'router', 'printer.local', 'nas.lan', 'db.internal', 'box.home.arpa',
    '127.0.0.1', '127.0.0.1.', '127.1', '2130706433', '0x7f.1', '0177.0.0.1', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255',
    '[::]', '[::1]', '[fe80::1]', '[febf::1]', '[fc00::1]', '[fd12:3456::1]', '[ff02::1]', '[::ffff:127.0.0.1]', '[::ffff:192.168.0.1]', '[::ffff:0:10.0.0.1]', '[::127.0.0.1]', '[64:ff9b::10.0.0.1]', '[2002:7f00:1::]',
  ]) assert.equal(mayFetch(`http://${host}/a.png`), false, host);
});

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const PNG = [0x89, ...ascii('PNG'), 0x0d, 0x0a, 0x1a, 0x0a];
const box = (brand: string, ...others: string[]): number[] => [0, 0, 0, 16 + 4 * others.length, ...ascii('ftyp'), ...ascii(brand), 0, 0, 0, 0, ...others.flatMap(ascii)];

test('imageType: what the first bytes say, when the server calls it a picture too', () => {
  const type = (bytes: number[], declared: string | null = 'image/png') => imageType(Uint8Array.from(bytes), declared);
  assert.equal(type(PNG), 'image/png');
  assert.equal(type(PNG, 'IMAGE/PNG; charset=binary'), 'image/png');
  assert.equal(type([0xff, 0xd8, 0xff, 0xe0], 'image/jpeg'), 'image/jpeg');
  assert.equal(type(ascii('GIF89a'), 'image/gif'), 'image/gif');
  assert.equal(type(ascii('GIF87a'), 'image/gif'), 'image/gif');
  assert.equal(type(ascii('RIFF1234WEBPVP8 '), 'image/webp'), 'image/webp');
  assert.equal(type(box('avif'), 'image/avif'), 'image/avif');
  assert.equal(type(box('mif1', 'miaf', 'avif'), 'image/avif'), 'image/avif');
  assert.equal(type(ascii('BM123456'), 'image/bmp'), 'image/bmp');
  // Servers mix them up: the bytes decide which one it is.
  assert.equal(type(PNG, 'image/jpeg'), 'image/png');
});

test('imageType: null for anything else', () => {
  const type = (bytes: number[], declared: string | null = 'image/png') => imageType(Uint8Array.from(bytes), declared);
  assert.equal(type(PNG, null), null);
  assert.equal(type(PNG, 'text/html'), null);
  assert.equal(type(PNG, 'image/svg+xml'), null);
  assert.equal(type(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  assert.equal(type(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml'), null);
  assert.equal(type(ascii('<!doctype html>')), null);
  assert.equal(type(ascii('RIFF1234WAVE'), 'image/webp'), null);
  assert.equal(type(box('isom', 'mp42'), 'image/avif'), null);
  assert.equal(type([]), null);
  assert.equal(type(PNG.slice(0, 4)), null);
});
