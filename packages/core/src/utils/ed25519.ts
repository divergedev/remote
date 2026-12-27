// SPDX-License-Identifier: Apache-2.0
/**
 * Pure-TS FIPS 180-4 SHA-512 and RFC 8032 Ed25519 signature verifier.
 * Zero Node or external dependencies; works identically on Hermes, Node 24,
 * Jest, Chromium, and WebKit.
 *
 * Security note: This pure-JS implementation is NOT FIPS 140-3 validated.
 * When org policy sets `requireFipsNativeCrypto: true`, callers MUST use
 * platform-native CryptoKit (iOS) / JCA Ed25519 (Android) and fail closed.
 */

const MASK64 = 0xffffffffffffffffn;

const SHA512_K: readonly bigint[] = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

function rotr64(x: bigint, n: bigint): bigint {
  return ((x >> n) | (x << (64n - n))) & MASK64;
}

export function sha512Bytes(input: Uint8Array): Uint8Array {
  const len = input.length;
  const bitLen = BigInt(len) * 8n;
  const padBlocks = Math.ceil((len + 17) / 128);
  const padded = new Uint8Array(padBlocks * 128);
  padded.set(input);
  padded[len] = 0x80;

  const dv = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const high = bitLen >> 64n;
  const low = bitLen & MASK64;
  dv.setBigUint64(padded.length - 16, high, false);
  dv.setBigUint64(padded.length - 8, low, false);

  let h0 = 0x6a09e667f3bcc908n;
  let h1 = 0xbb67ae8584caa73bn;
  let h2 = 0x3c6ef372fe94f82bn;
  let h3 = 0xa54ff53a5f1d36f1n;
  let h4 = 0x510e527fade682d1n;
  let h5 = 0x9b05688c2b3e6c1fn;
  let h6 = 0x1f83d9abfb41bd6bn;
  let h7 = 0x5be0cd19137e2179n;

  const w = new Array<bigint>(80).fill(0n);
  for (let off = 0; off < padded.length; off += 128) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getBigUint64(off + i * 8, false);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15], 1n) ^ rotr64(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
      const s1 = rotr64(w[i - 2], 19n) ^ rotr64(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 80; i++) {
      const S1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
      const ch = (e & f) ^ ((~e & MASK64) & g);
      const t1 = (h + S1 + ch + SHA512_K[i] + w[i]) & MASK64;
      const S0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) & MASK64;

      h = g;
      g = f;
      f = e;
      e = (d + t1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) & MASK64;
    }

    h0 = (h0 + a) & MASK64;
    h1 = (h1 + b) & MASK64;
    h2 = (h2 + c) & MASK64;
    h3 = (h3 + d) & MASK64;
    h4 = (h4 + e) & MASK64;
    h5 = (h5 + f) & MASK64;
    h6 = (h6 + g) & MASK64;
    h7 = (h7 + h) & MASK64;
  }

  const out = new Uint8Array(64);
  const outDv = new DataView(out.buffer);
  outDv.setBigUint64(0, h0, false);
  outDv.setBigUint64(8, h1, false);
  outDv.setBigUint64(16, h2, false);
  outDv.setBigUint64(24, h3, false);
  outDv.setBigUint64(32, h4, false);
  outDv.setBigUint64(40, h5, false);
  outDv.setBigUint64(48, h6, false);
  outDv.setBigUint64(56, h7, false);
  return out;
}

// Ed25519 twisted Edwards curve constants over GF(2^255 - 19).
const P = (1n << 255n) - 19n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;

function mod(a: bigint, m: bigint = P): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint = P): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) {
      result = (result * b) % m;
    }
    e >>= 1n;
    b = (b * b) % m;
  }
  return result;
}

function modInv(a: bigint, m: bigint = P): bigint {
  return modPow(a, m - 2n, m);
}

const D = mod(-121665n * modInv(121666n));
const D2 = mod(2n * D);
const SQRT_M1 = modPow(2n, (P - 1n) / 4n);

// Extended twisted Edwards coordinates (X:Y:Z:T), x = X/Z, y = Y/Z, x*y = T/Z.
interface ExtPoint {
  X: bigint;
  Y: bigint;
  Z: bigint;
  T: bigint;
}

const ZERO_POINT: ExtPoint = { X: 0n, Y: 1n, Z: 1n, T: 0n };

const BASE_Y = mod(4n * modInv(5n));
const BASE_X = (() => {
  const y2 = mod(BASE_Y * BASE_Y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const x2 = mod(u * modInv(v));
  let x = modPow(x2, (P + 3n) / 8n);
  if (mod(x * x) !== x2) {
    x = mod(x * SQRT_M1);
  }
  if ((x & 1n) === 1n) {
    x = mod(P - x);
  }
  return x;
})();

const BASE_POINT: ExtPoint = {
  X: BASE_X,
  Y: BASE_Y,
  Z: 1n,
  T: mod(BASE_X * BASE_Y),
};

function pointAdd(p: ExtPoint, q: ExtPoint): ExtPoint {
  const A = mod((p.Y - p.X) * (q.Y - q.X));
  const B = mod((p.Y + p.X) * (q.Y + q.X));
  const C = mod(p.T * D2 * q.T);
  const Dval = mod(p.Z * 2n * q.Z);
  const E = mod(B - A);
  const F = mod(Dval - C);
  const G = mod(Dval + C);
  const H = mod(B + A);
  return {
    X: mod(E * F),
    Y: mod(G * H),
    T: mod(E * H),
    Z: mod(F * G),
  };
}

function scalarMul(point: ExtPoint, scalar: bigint): ExtPoint {
  let res = ZERO_POINT;
  let addend = point;
  let k = scalar;
  while (k > 0n) {
    if (k & 1n) {
      res = pointAdd(res, addend);
    }
    addend = pointAdd(addend, addend);
    k >>= 1n;
  }
  return res;
}

function pointsEqual(p: ExtPoint, q: ExtPoint): boolean {
  const x1 = mod(p.X * q.Z);
  const x2 = mod(q.X * p.Z);
  const y1 = mod(p.Y * q.Z);
  const y2 = mod(q.Y * p.Z);
  return x1 === x2 && y1 === y2;
}

function isIdentity(p: ExtPoint): boolean {
  return pointsEqual(p, ZERO_POINT);
}

function bytesToBigIntLE(bytes: Uint8Array): bigint {
  let out = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[i]);
  }
  return out;
}

function decodePoint(bytes: Uint8Array): ExtPoint | null {
  if (bytes.length !== 32) {
    return null;
  }
  const copy = new Uint8Array(bytes);
  const sign = (copy[31] & 0x80) !== 0;
  copy[31] &= 0x7f;
  const y = bytesToBigIntLE(copy);
  if (y >= P) {
    return null;
  }
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  // Compute u * v^3 * (u * v^7)^((p - 5) / 8) per RFC 8032 §5.1.3.
  const v3 = mod(v * v * v);
  const v7 = mod(v3 * v3 * v);
  let x = mod(u * v3 * modPow(mod(u * v7), (P - 5n) / 8n));
  const vx2 = mod(v * x * x);
  if (vx2 === u) {
    // valid root
  } else if (vx2 === mod(-u)) {
    x = mod(x * SQRT_M1);
  } else {
    return null;
  }
  if (x === 0n && sign) {
    return null;
  }
  if (((x & 1n) === 1n) !== sign) {
    x = mod(P - x);
  }
  return { X: x, Y: y, Z: 1n, T: mod(x * y) };
}

/**
 * Verifies an RFC 8032 Ed25519 signature strictly (rejects non-canonical y,
 * non-canonical S >= L, and small-order torsion public keys).
 */
export function verifyEd25519(
  pubKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (pubKey.length !== 32 || signature.length !== 64) {
    return false;
  }
  const A = decodePoint(pubKey);
  if (!A || isIdentity(scalarMul(A, 8n))) {
    return false;
  }
  const rBytes = signature.subarray(0, 32);
  const sBytes = signature.subarray(32, 64);
  const R = decodePoint(rBytes);
  if (!R) {
    return false;
  }
  const S = bytesToBigIntLE(sBytes);
  if (S >= L) {
    return false;
  }
  const kInput = new Uint8Array(64 + message.length);
  kInput.set(rBytes, 0);
  kInput.set(pubKey, 32);
  kInput.set(message, 64);
  const k = mod(bytesToBigIntLE(sha512Bytes(kInput)), L);

  const lhs = scalarMul(BASE_POINT, S);
  const rhs = pointAdd(R, scalarMul(A, k));
  return pointsEqual(lhs, rhs);
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    if (i + 1 < bytes.length) out += B64_CHARS[(triplet >> 6) & 0x3f];
    if (i + 2 < bytes.length) out += B64_CHARS[triplet & 0x3f];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

export function decodeBase64Url(raw: string): Uint8Array {
  const cleaned = raw.trim();
  if (!cleaned || !/^[A-Za-z0-9_-]+={0,2}$/.test(cleaned)) {
    throw new Error('Invalid base64url string.');
  }
  if (cleaned.includes('=') && cleaned.length % 4 !== 0) {
    throw new Error('Invalid base64url padding.');
  }
  const stripped = cleaned.replace(/=+$/, '');
  const rem = stripped.length % 4;
  if (rem === 1) {
    throw new Error('Invalid base64url length.');
  }
  const out: number[] = [];
  for (let i = 0; i < stripped.length; i += 4) {
    const c0 = B64_CHARS.indexOf(stripped[i].replace('-', '+').replace('_', '/'));
    const c1 = B64_CHARS.indexOf(stripped[i + 1].replace('-', '+').replace('_', '/'));
    const c2 = i + 2 < stripped.length ? B64_CHARS.indexOf(stripped[i + 2].replace('-', '+').replace('_', '/')) : -1;
    const c3 = i + 3 < stripped.length ? B64_CHARS.indexOf(stripped[i + 3].replace('-', '+').replace('_', '/')) : -1;
    if (c0 < 0 || c1 < 0 || (i + 2 < stripped.length && c2 < 0) || (i + 3 < stripped.length && c3 < 0)) {
      throw new Error('Invalid base64url character.');
    }
    if (c2 < 0 && (c1 & 0x0f) !== 0) {
      throw new Error('Non-canonical base64url encoding.');
    }
    if (c2 >= 0 && c3 < 0 && (c2 & 0x03) !== 0) {
      throw new Error('Non-canonical base64url encoding.');
    }
    const triplet = (c0 << 18) | (c1 << 12) | ((c2 < 0 ? 0 : c2) << 6) | (c3 < 0 ? 0 : c3);
    out.push((triplet >> 16) & 0xff);
    if (c2 >= 0) out.push((triplet >> 8) & 0xff);
    if (c3 >= 0) out.push(triplet & 0xff);
  }
  return new Uint8Array(out);
}
