// Gets a picture from the internet, when the person has pressed its place in a note: the only thing this app asks of
// the network. No electron here: what asks is given (net.fetch), so that the tests run it as it is.
import type { FetchedImage } from '../core/api.ts';
import { imageType, mayFetch } from '../core/outsideImage.ts';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

type Fetch = (url: string, init: { credentials: 'omit'; signal: AbortSignal }) => Promise<Response>;

/** All of the body; null when it is larger than a picture may be, whatever length the server has said. */
async function readBody(response: Response): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  // Leaving the loop cancels the rest.
  for await (const chunk of response.body ?? []) {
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
 * no picture or too large. Where a redirect leads must be watched by whoever gives fetch.
 */
export async function fetchImage(url: string, fetch: Fetch, timeoutMs = TIMEOUT_MS): Promise<FetchedImage | null> {
  if (!mayFetch(url)) return null;
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<null>((resolve) => { timer = setTimeout(resolve, timeoutMs, null); });
  async function get(): Promise<FetchedImage | null> {
    const response = await fetch(url, { credentials: 'omit', signal: stop.signal });
    const declared = response.headers.get('content-type');
    const bytes = response.ok ? await readBody(response) : null;
    const type = bytes && imageType(bytes, declared);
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
