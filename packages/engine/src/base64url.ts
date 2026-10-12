// Base64url (RFC 4648 §5) without platform globals: the engine is DOM-free and Node-free,
// so `atob` and `Buffer` are unavailable. Also accepts the standard alphabet (+ /) and padding.

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const DECODE = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) DECODE[ALPHABET.charCodeAt(i)] = i;
DECODE["+".charCodeAt(0)] = 62;
DECODE["/".charCodeAt(0)] = 63;

/** Decodes base64url/base64; `undefined` on any invalid character or impossible length. */
export function base64UrlDecode(input: string): Uint8Array | undefined {
  let s = input;
  while (s.endsWith("=")) s = s.slice(0, -1);
  if (s.length % 4 === 1) return undefined;

  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const v = code < 128 ? (DECODE[code] ?? -1) : -1;
    if (v < 0) return undefined;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buffer >> bits) & 0xff;
    }
  }
  return out;
}

/** Encodes bytes as unpadded base64url. */
export function base64UrlEncode(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET.charAt(n >> 18) + ALPHABET.charAt((n >> 12) & 63);
    out += ALPHABET.charAt((n >> 6) & 63) + ALPHABET.charAt(n & 63);
  }
  const rest = bytes.length - i;
  if (rest > 0) {
    const n = ((bytes[i] ?? 0) << 16) | (rest === 2 ? (bytes[i + 1] ?? 0) << 8 : 0);
    out += ALPHABET.charAt(n >> 18) + ALPHABET.charAt((n >> 12) & 63);
    if (rest === 2) out += ALPHABET.charAt((n >> 6) & 63);
  }
  return out;
}

/** ASCII-only string → bytes. Returns `undefined` for non-ASCII input. */
export function asciiToBytes(text: string): Uint8Array | undefined {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c > 0x7f) return undefined;
    out[i] = c;
  }
  return out;
}

/** Bytes → string if every byte is ASCII, else `undefined`. */
export function bytesToAscii(bytes: Uint8Array): string | undefined {
  let out = "";
  for (const b of bytes) {
    if (b > 0x7f) return undefined;
    out += String.fromCharCode(b);
  }
  return out;
}
