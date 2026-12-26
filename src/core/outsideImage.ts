// Pictures from the internet, which a note may name: which addresses may be asked, and what counts as a picture.

/** Whether an IPv4 address (`a.b.c.d`, as URL writes it) is of the internet, not of this computer or its network. */
function isPublicIPv4(host: string): boolean {
  const [a = 0, b = 0] = host.split('.').map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19)));
}

/** The same for an IPv6 address without its brackets. Those that carry an IPv4 address in them are refused as well. */
function isPublicIPv6(host: string): boolean {
  // 2000::/3 is all of the internet. 2002: and 2001:0: lead to the IPv4 address in them.
  return /^[23][0-9a-f]{3}:/.test(host) && !/^2002:|^2001:0?:/.test(host);
}

/**
 * Whether the app may ask this address for a picture: http or https, and not a host in the person's own network,
 * which a note must not have the app look into. A name is judged as it is written, not by the address it leads to.
 */
export function mayFetch(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  // URL has made every way to write an IP address (127.1, 0x7f.1…) into the ordinary one, in small letters.
  const host = url.hostname.replace(/\.+$/, '');
  if (host.startsWith('[')) return isPublicIPv6(host.slice(1, -1));
  if (/^[\d.]+$/.test(host)) return isPublicIPv4(host);
  // A name of one word (localhost, a router) is of the network one is in; so are these endings.
  return host.includes('.') && !/\.(localhost|local|internal|lan|home\.arpa)$/.test(host);
}

const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'];

/**
 * The type of a picture by its first bytes; null when it is none, or when the server says it is something else than
 * a picture (declared: its Content-Type). SVG is not taken: it is a document, and can hold scripts.
 */
export function imageType(bytes: Uint8Array, declared: string | null): string | null {
  if (!TYPES.includes((declared ?? '').split(';')[0]!.trim().toLowerCase())) return null;
  // One character for each byte.
  const text = (from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));
  const head = text(0, 12);
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  if (/^RIFF.{4}WEBP/s.test(head)) return 'image/webp';
  if (head.startsWith('BM')) return 'image/bmp';
  if (head.slice(4, 8) === 'ftyp') {
    // The brands: the main one, 4 bytes of a version, and those it goes with, up to the size in the first 4 bytes.
    const size = Math.min(new DataView(bytes.buffer, bytes.byteOffset).getUint32(0), 256);
    const brands = text(8, 12) + text(16, size);
    if (/^(.{4})*avi[fs]/s.test(brands)) return 'image/avif';
  }
  return null;
}
