// Gets a picture from the internet, when the person has pressed its place in a note: the only thing this app asks of
// the network. No electron here: what asks is given (ask.ts), so that the tests run it as it is.
import type { FetchedImage } from '../core/api.ts';
import { imageType, mayFetch } from '../core/outsideImage.ts';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/** How many redirects are followed. */
const MAX_HOPS = 5;

/** type is its Content-Type. */
export interface Answer { ok: boolean; type: string | null; body: AsyncIterable<Uint8Array> }
/** Asks url for what is there, without cookies. Asks mayFollow before it goes where a redirect leads. */
export type Ask = (url: string, how: { signal: AbortSignal; mayFollow(to: string): boolean }) => Promise<Answer>;

/** All of the body; null when it is larger than a picture may be, whatever length the server has said. */
async function readBody(body: Answer['body']): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  // Leaving the loop cancels the rest.
  for await (const chunk of body) {
    length += chunk.length;
    if (length > MAX_IMAGE_BYTES) return null;
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

/**
 * null when it is not to be had: the address may not be asked (mayFetch), it fails or takes too long, or what comes is
 * no picture or too large. Every address on the way is checked before it is asked, not only the first.
 */
export async function fetchImage(url: string, ask: Ask, timeoutMs = TIMEOUT_MS): Promise<FetchedImage | null> {
  if (!mayFetch(url)) return null;
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<null>((resolve) => { timer = setTimeout(resolve, timeoutMs, null); });
  let hops = 0;
  const mayFollow = (to: string): boolean => ++hops <= MAX_HOPS && mayFetch(to);
  async function get(): Promise<FetchedImage | null> {
    const answer = await ask(url, { signal: stop.signal, mayFollow });
    const bytes = answer.ok ? await readBody(answer.body) : null;
    const type = bytes && imageType(bytes, answer.type);
    return type ? { bytes, type } : null;
  }
  try {
    return await Promise.race([get(), tooLate]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    // What has not come by now is not wanted any more.
    stop.abort();
  }
}
