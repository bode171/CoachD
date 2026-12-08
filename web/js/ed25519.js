// Ed25519-Signaturen prüfen (RFC 8032), ohne Bibliothek – mit BigInt und SHA-512 aus WebCrypto.
// Nur Prüfen: der geheime Schlüssel zum Signieren liegt ausschließlich im CoachD-Keygen.

const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };

function pow(base, exp, m = P) {
  let result = 1n;
  base = mod(base, m);
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % m;
    base = (base * base) % m;
    exp >>= 1n;
  }
  return result;
}

const inv = (a) => pow(a, P - 2n);
const D = mod(-121665n * inv(121666n));
const SQRT_M1 = pow(2n, (P - 1n) / 4n);

function bytesToBigLE(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

// Punkte in erweiterten Koordinaten [X, Y, Z, T]
function add([X1, Y1, Z1, T1], [X2, Y2, Z2, T2]) {
  const A = mod((Y1 - X1) * (Y2 - X2));
  const B = mod((Y1 + X1) * (Y2 + X2));
  const C = mod(T1 * 2n * D * T2);
  const Dd = mod(Z1 * 2n * Z2);
  const E = B - A; const F = Dd - C; const G = Dd + C; const H = B + A;
  return [mod(E * F), mod(G * H), mod(F * G), mod(E * H)];
}

function multiply(point, scalar) {
  let result = [0n, 1n, 1n, 0n];
  let addend = point;
  while (scalar > 0n) {
    if (scalar & 1n) result = add(result, addend);
    addend = add(addend, addend);
    scalar >>= 1n;
  }
  return result;
}

/** 32 Byte → Punkt oder null (ungültig). */
function decodePoint(bytes) {
  if (bytes.length !== 32) return null;
  const copy = Uint8Array.from(bytes);
  const sign = copy[31] >> 7;
  copy[31] &= 0x7f;
  const y = bytesToBigLE(copy);
  if (y >= P) return null;
  const y2 = mod(y * y);
  const x2 = mod((y2 - 1n) * inv(mod(D * y2 + 1n)));
  let x = pow(x2, (P + 3n) / 8n);
  if (mod(x * x - x2) !== 0n) x = mod(x * SQRT_M1);
  if (mod(x * x - x2) !== 0n) return null;
  if (x === 0n && sign) return null;
  if (Number(x & 1n) !== sign) x = P - x;
  return [x, y, 1n, mod(x * y)];
}

const BASE = (() => {
  const y = mod(4n * inv(5n));
  const bytes = new Uint8Array(32);
  let n = y;
  for (let i = 0; i < 32; i++) { bytes[i] = Number(n & 0xffn); n >>= 8n; }
  return decodePoint(bytes);
})();

const samePoint = ([X1, Y1, Z1], [X2, Y2, Z2]) => mod(X1 * Z2 - X2 * Z1) === 0n && mod(Y1 * Z2 - Y2 * Z1) === 0n;

/**
 * Signatur prüfen.
 * @param {Uint8Array} signature 64 Byte
 * @param {Uint8Array} message
 * @param {Uint8Array} publicKey 32 Byte
 * @returns {Promise<boolean>}
 */
export async function verify(signature, message, publicKey) {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  const A = decodePoint(publicKey);
  const R = decodePoint(signature.subarray(0, 32));
  if (!A || !R) return false;
  const S = bytesToBigLE(signature.subarray(32));
  if (S >= L) return false;
  const data = new Uint8Array(64 + message.length);
  data.set(signature.subarray(0, 32), 0);
  data.set(publicKey, 32);
  data.set(message, 64);
  const k = mod(bytesToBigLE(new Uint8Array(await crypto.subtle.digest('SHA-512', data))), L);
  return samePoint(multiply(BASE, S), add(R, multiply(A, k)));
}
