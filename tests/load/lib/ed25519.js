// Minimal zero-dependency RFC 8032 Ed25519 detached signer (TweetNaCl 16-limb GF(2^255-19) arithmetic).
// Works in k6 (Goja) without BigInt or external packages; callers inject sha512(Uint8Array) -> Uint8Array.

function gf(init) {
  const r = new Float64Array(16);
  if (init) {
    for (let i = 0; i < init.length; i++) {
      r[i] = init[i];
    }
  }
  return r;
}

const gf0 = gf();
const gf1 = gf([1]);
const D2 = gf([
  0xf159, 0x26b2, 0x9b94, 0xebd6, 0xb156, 0x8283, 0x149a, 0x00e0,
  0xd130, 0xeef3, 0x80f2, 0x198e, 0xfce7, 0x56df, 0xd9dc, 0x2406,
]);
const X = gf([
  0xd51a, 0x8f25, 0x2d60, 0xc956, 0xa7b2, 0x9525, 0xc760, 0x692c,
  0xdc5c, 0xfdd6, 0xe231, 0xc0a4, 0x53fe, 0xcd6e, 0x36d3, 0x2169,
]);
const Y = gf([
  0x6658, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666,
  0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666,
]);
const L = new Float64Array([
  0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58,
  0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10,
]);

function set25519(r, a) {
  for (let i = 0; i < 16; i++) {
    r[i] = a[i] | 0;
  }
}

function car25519(o) {
  for (let i = 0; i < 16; i++) {
    o[i] += 65536;
    const c = Math.floor(o[i] / 65536);
    o[(i + 1) * (i < 15 ? 1 : 0)] += c - 1 + 37 * (c - 1) * (i === 15 ? 1 : 0);
    o[i] -= c * 65536;
  }
}

function sel25519(p, q, b) {
  const c = ~(b - 1);
  for (let i = 0; i < 16; i++) {
    const t = c & (p[i] ^ q[i]);
    p[i] ^= t;
    q[i] ^= t;
  }
}

function pack25519(o, n) {
  const m = gf();
  const t = gf();
  for (let i = 0; i < 16; i++) {
    t[i] = n[i];
  }
  car25519(t);
  car25519(t);
  car25519(t);
  for (let j = 0; j < 2; j++) {
    m[0] = t[0] - 0xffed;
    for (let i = 1; i < 15; i++) {
      m[i] = t[i] - 0xffff - ((m[i - 1] >> 16) & 1);
      m[i - 1] &= 0xffff;
    }
    m[15] = t[15] - 0x7fff - ((m[14] >> 16) & 1);
    const b = (m[15] >> 16) & 1;
    m[14] &= 0xffff;
    sel25519(t, m, 1 - b);
  }
  for (let i = 0; i < 16; i++) {
    o[2 * i] = t[i] & 0xff;
    o[2 * i + 1] = t[i] >> 8;
  }
}

function A(o, a, b) {
  for (let i = 0; i < 16; i++) {
    o[i] = a[i] + b[i];
  }
}

function Z(o, a, b) {
  for (let i = 0; i < 16; i++) {
    o[i] = a[i] - b[i];
  }
}

function M(o, a, b) {
  const t = new Float64Array(31);
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      t[i + j] += a[i] * b[j];
    }
  }
  for (let i = 0; i < 15; i++) {
    t[i] += 38 * t[i + 16];
  }
  for (let i = 0; i < 16; i++) {
    o[i] = t[i];
  }
  car25519(o);
  car25519(o);
}

function S(o, a) {
  M(o, a, a);
}

function inv25519(o, i) {
  const c = gf();
  for (let a = 0; a < 16; a++) {
    c[a] = i[a];
  }
  for (let a = 253; a >= 0; a--) {
    S(c, c);
    if (a !== 2 && a !== 4) {
      M(c, c, i);
    }
  }
  for (let a = 0; a < 16; a++) {
    o[a] = c[a];
  }
}

function add(p, q) {
  const a = gf();
  const b = gf();
  const c = gf();
  const d = gf();
  const e = gf();
  const f = gf();
  const g = gf();
  const h = gf();
  const t = gf();

  Z(a, p[1], p[0]);
  Z(t, q[1], q[0]);
  M(a, a, t);
  A(b, p[0], p[1]);
  A(t, q[0], q[1]);
  M(b, b, t);
  M(c, p[3], q[3]);
  M(c, c, D2);
  M(d, p[2], q[2]);
  A(d, d, d);
  Z(e, b, a);
  Z(f, d, c);
  A(g, d, c);
  A(h, b, a);

  M(p[0], e, f);
  M(p[1], h, g);
  M(p[2], g, f);
  M(p[3], e, h);
}

function cswap(p, q, b) {
  for (let i = 0; i < 4; i++) {
    sel25519(p[i], q[i], b);
  }
}

function pack(r, p) {
  const tx = gf();
  const ty = gf();
  const zi = gf();
  inv25519(zi, p[2]);
  M(tx, p[0], zi);
  M(ty, p[1], zi);
  pack25519(r, ty);
  r[31] ^= par25519(tx) << 7;
}

function par25519(a) {
  const d = new Uint8Array(32);
  pack25519(d, a);
  return d[0] & 1;
}

function scalarmult(p, q, s) {
  set25519(p[0], gf0);
  set25519(p[1], gf1);
  set25519(p[2], gf1);
  set25519(p[3], gf0);
  for (let i = 255; i >= 0; i--) {
    const b = (s[(i / 8) | 0] >> (i & 7)) & 1;
    cswap(p, q, b);
    add(q, p);
    add(p, p);
    cswap(p, q, b);
  }
}

function scalarbase(p, s) {
  const q = [gf(), gf(), gf(), gf()];
  set25519(q[0], X);
  set25519(q[1], Y);
  set25519(q[2], gf1);
  M(q[3], X, Y);
  scalarmult(p, q, s);
}

function modL(r, x) {
  for (let i = 63; i >= 32; i--) {
    let carry = 0;
    let j = i - 32;
    const k = i - 12;
    for (; j < k; j++) {
      x[j] += carry - 16 * x[i] * L[j - (i - 32)];
      carry = Math.floor((x[j] + 128) / 256);
      x[j] -= carry * 256;
    }
    x[j] += carry;
    x[i] = 0;
  }
  let carry = 0;
  for (let j = 0; j < 32; j++) {
    x[j] += carry - (x[31] >> 4) * L[j];
    carry = x[j] >> 8;
    x[j] &= 255;
  }
  for (let j = 0; j < 32; j++) {
    x[j] -= carry * L[j];
  }
  for (let i = 0; i < 32; i++) {
    x[i + 1] += x[i] >> 8;
    r[i] = x[i] & 255;
  }
}

function reduce(r) {
  const x = new Float64Array(64);
  for (let i = 0; i < 64; i++) {
    x[i] = r[i];
  }
  for (let i = 0; i < 64; i++) {
    r[i] = 0;
  }
  modL(r, x);
}

function concatBytes(a, b, c) {
  const lenA = a ? a.length : 0;
  const lenB = b ? b.length : 0;
  const lenC = c ? c.length : 0;
  const out = new Uint8Array(lenA + lenB + lenC);
  if (a) out.set(a, 0);
  if (b) out.set(b, lenA);
  if (c) out.set(c, lenA + lenB);
  return out;
}

// signDetached computes the 64-byte RFC 8032 Ed25519 signature over msgBytes using a 32-byte seed.
export function signDetached(msgBytes, seedBytes, sha512Fn) {
  if (!seedBytes || seedBytes.length !== 32) {
    throw new Error(`Ed25519 seed must be 32 bytes, got ${seedBytes ? seedBytes.length : 0}`);
  }
  const d = sha512Fn(seedBytes);
  d[0] &= 248;
  d[31] &= 127;
  d[31] |= 64;

  // Derive public key A = a*B.
  const pubPoint = [gf(), gf(), gf(), gf()];
  scalarbase(pubPoint, d);
  const pubKey = new Uint8Array(32);
  pack(pubPointKeyBuf(pubKey), pubPoint);

  // r = SHA-512(prefix || msg) mod L.
  const prefix = d.subarray(32, 64);
  const r = sha512Fn(concatBytes(prefix, msgBytes, null));
  reduce(r);

  // R = r*B.
  const p = [gf(), gf(), gf(), gf()];
  scalarbase(p, r);
  const sig = new Uint8Array(64);
  pack(sig, p);

  // h = SHA-512(R || A || msg) mod L.
  const h = sha512Fn(concatBytes(sig.subarray(0, 32), pubKey, msgBytes));
  reduce(h);

  // S = (r + h*a) mod L.
  const x = new Float64Array(64);
  for (let i = 0; i < 32; i++) {
    x[i] = r[i];
  }
  for (let i = 0; i < 32; i++) {
    for (let j = 0; j < 32; j++) {
      x[i + j] += h[i] * d[j];
    }
  }
  const sPart = new Uint8Array(32);
  modL(sPart, x);
  sig.set(sPart, 32);
  return sig;
}

function pubPointKeyBuf(buf) {
  return buf;
}

export function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(++i);
      const cp = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(out);
}

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_LOOKUP = (() => {
  const map = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64URL_ALPHABET.length; i++) {
    map[B64URL_ALPHABET.charCodeAt(i)] = i;
  }
  return map;
})();

export function base64UrlDecode(str) {
  const clean = String(str || '').trim();
  if (clean.indexOf('=') !== -1 || clean.indexOf('+') !== -1 || clean.indexOf('/') !== -1) {
    throw new Error('base64url input must not contain padding or standard base64 characters');
  }
  const out = [];
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    const val = ch < 128 ? B64URL_LOOKUP[ch] : -1;
    if (val < 0) {
      throw new Error(`invalid base64url character at index ${i}`);
    }
    acc = (acc << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function base64UrlEncode(bytes) {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      B64URL_ALPHABET[(n >> 18) & 63] +
      B64URL_ALPHABET[(n >> 12) & 63] +
      B64URL_ALPHABET[(n >> 6) & 63] +
      B64URL_ALPHABET[n & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const n = bytes[i] << 16;
    out += B64URL_ALPHABET[(n >> 18) & 63] + B64URL_ALPHABET[(n >> 12) & 63];
  } else if (rem === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out +=
      B64URL_ALPHABET[(n >> 18) & 63] +
      B64URL_ALPHABET[(n >> 12) & 63] +
      B64URL_ALPHABET[(n >> 6) & 63];
  }
  return out;
}

export function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
