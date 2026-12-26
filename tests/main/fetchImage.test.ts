import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchImage, MAX_IMAGE_BYTES, type Answer } from '../../src/main/fetchImage.ts';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const URL_ = 'https://example.com/a.png';
const asAnswer = (response: Response): Answer => ({ ok: response.ok, type: response.headers.get('content-type'), body: response.body ?? new ReadableStream({ start: (c) => c.close() }) });
const answer = (body: ConstructorParameters<typeof Response>[0], headers: Record<string, string> = { 'content-type': 'image/png' }, status = 200) => async () => asAnswer(new Response(body, { status, headers }));

test('gives the bytes and the type of a picture', async () => {
  const asked: unknown[] = [];
  const got = await fetchImage(URL_, async (url) => {
    asked.push(url);
    return asAnswer(new Response(PNG, { headers: { 'content-type': 'image/jpeg' } }));
  });
  assert.deepEqual(got, { bytes: PNG, type: 'image/png' });
  assert.deepEqual(asked, [URL_]);
});

test('asks nothing of an address that is not to be asked', async () => {
  for (const url of ['http://localhost/a.png', 'http://192.168.0.1/a.png', 'file:///a.png', 'x']) {
    assert.equal(await fetchImage(url, () => assert.fail(url)), null);
  }
});

test('null for a failure, an error of the server, and what is no picture', async () => {
  assert.equal(await fetchImage(URL_, async () => { throw new Error('offline'); }), null);
  assert.equal(await fetchImage(URL_, answer(PNG, undefined, 404)), null);
  assert.equal(await fetchImage(URL_, answer('<svg/>', { 'content-type': 'image/svg+xml' })), null);
  assert.equal(await fetchImage(URL_, answer('<!doctype html>')), null);
  assert.equal(await fetchImage(URL_, answer(null)), null);
});

/** Goes on for ever, and tells how much was taken. */
function endless(size: number) {
  const seen = { bytes: 0, cancelled: false };
  const first = new Uint8Array(size);
  first.set(PNG);
  const body = new ReadableStream<Uint8Array>({
    pull: (c) => { seen.bytes += size; c.enqueue(first.slice()); },
    cancel: () => { seen.cancelled = true; },
  });
  return { seen, body };
}

test('stops reading past the limit, whatever the server says of the length', async () => {
  const { seen, body } = endless(1024 * 1024);
  assert.equal(await fetchImage(URL_, answer(body, { 'content-type': 'image/png', 'content-length': '10' })), null);
  assert.ok(seen.cancelled && seen.bytes <= MAX_IMAGE_BYTES + 3 * 1024 * 1024, JSON.stringify(seen));
  const whole = new Uint8Array(MAX_IMAGE_BYTES);
  whole.set(PNG);
  assert.equal((await fetchImage(URL_, answer(whole)))?.bytes.length, MAX_IMAGE_BYTES);
});

test('does not wait for ever, neither for the answer nor for the rest of it', async () => {
  let signal: AbortSignal | undefined;
  assert.equal(await fetchImage(URL_, (_url, given) => { ({ signal } = given); return new Promise(() => {}); }, 20), null);
  assert.equal(signal?.aborted, true);
  const stuck = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(PNG) });
  assert.equal(await fetchImage(URL_, answer(stuck), 20), null);
});

test('a redirect is followed only to an address that may be asked, and not for ever', async () => {
  /** A server that sends on to each of these in turn, as long as it is let. */
  const through = (...hops: string[]) => async (_url: string, { mayFollow }: { mayFollow(to: string): boolean }) => {
    for (const to of hops) if (!mayFollow(to)) throw new Error('not followed');
    return answer(PNG)();
  };
  assert.ok(await fetchImage(URL_, through('http://example.org/b.png', 'https://example.org/b.png')));
  for (const to of ['konai-asset://p/asset/a.png', 'file:///etc/hostname', 'data:image/png;base64,AAAA', 'http://127.0.0.1/a.png', 'http://router/a.png']) {
    assert.equal(await fetchImage(URL_, through('https://example.org/b.png', to)), null, to);
  }
  const hops = (n: number) => Array.from({ length: n }, (_, i) => `https://example.org/${i}.png`);
  assert.ok(await fetchImage(URL_, through(...hops(5))));
  assert.equal(await fetchImage(URL_, through(...hops(6))), null);
});
