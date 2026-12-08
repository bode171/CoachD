"""CoachD-Lizenzen: Ed25519-Signatur (RFC 8032) und Code-Format – ohne Fremdpakete.

Gegenstück in der App: web/js/license.js (Prüfen) und web/js/ed25519.js.

ID (12 Zeichen, Crockford-Base32, angezeigt als XXXX-XXXX-XXXX):
  11 Zeichen Daten + 1 Prüfzeichen. Prüfzeichen = (Σ (i+1)·Wert_i + Salz) mod 32,
  Salz 0 = Windows (Rechner-ID), 7 = iPad / Web (Installations-ID).

Freischaltcode (Bytes, dann Crockford-Base32 in Fünfergruppen):
  0      Format (1)
  1..12  ID (12 ASCII-Zeichen, ohne Bindestriche)
  13..14 gültig bis: Tag seit 2020-01-01 (uint16, big endian), 0xFFFF = unbegrenzt
  15..16 ausgestellt: Tag seit 2020-01-01
  17     Plattform (0 = Windows, 1 = iPad / Web)
  18     Länge des Namens n, dann n Byte Name (UTF-8, höchstens 60)
  danach 64 Byte Ed25519-Signatur über alle Bytes davor
"""

from __future__ import annotations

import datetime as dt
import hashlib
import os

# ── Ed25519 ──────────────────────────────────────────────────────────────

P = 2**255 - 19
L = 2**252 + 27742317777372353535851937790883648493
D = (-121665 * pow(121666, P - 2, P)) % P
SQRT_M1 = pow(2, (P - 1) // 4, P)


def _add(p1, p2):
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = (y1 - x1) * (y2 - x2) % P
    b = (y1 + x1) * (y2 + x2) % P
    c = t1 * 2 * D * t2 % P
    d = z1 * 2 * z2 % P
    e, f, g, h = b - a, d - c, d + c, b + a
    return (e * f % P, g * h % P, f * g % P, e * h % P)


def _mul(point, s):
    q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            q = _add(q, point)
        point = _add(point, point)
        s >>= 1
    return q


def _encode(point) -> bytes:
    x, y, z, _ = point
    zi = pow(z, P - 2, P)
    x, y = x * zi % P, y * zi % P
    return int.to_bytes(y | ((x & 1) << 255), 32, 'little')


def _recover_x(y, sign):
    x2 = (y * y - 1) * pow(D * y * y + 1, P - 2, P)
    x = pow(x2, (P + 3) // 8, P)
    if (x * x - x2) % P:
        x = x * SQRT_M1 % P
    if (x * x - x2) % P:
        raise ValueError('kein Punkt')
    if (x & 1) != sign:
        x = P - x
    return x


_GY = 4 * pow(5, P - 2, P) % P
_GX = _recover_x(_GY, 0)
BASE = (_GX, _GY, 1, _GX * _GY % P)


def _sha512_int(*parts: bytes) -> int:
    return int.from_bytes(hashlib.sha512(b''.join(parts)).digest(), 'little')


def _expand(secret: bytes):
    h = hashlib.sha512(secret).digest()
    a = int.from_bytes(h[:32], 'little')
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def public_key(secret: bytes) -> bytes:
    a, _ = _expand(secret)
    return _encode(_mul(BASE, a))


def sign(secret: bytes, message: bytes) -> bytes:
    a, prefix = _expand(secret)
    pub = _encode(_mul(BASE, a))
    r = _sha512_int(prefix, message) % L
    big_r = _encode(_mul(BASE, r))
    k = _sha512_int(big_r, pub, message) % L
    s = (r + k * a) % L
    return big_r + int.to_bytes(s, 32, 'little')


def new_secret() -> bytes:
    return os.urandom(32)


# ── IDs und Codes ────────────────────────────────────────────────────────

ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
PLATFORMS = {0: 'Windows', 1: 'iPad / Web'}
SALT = {0: 0, 1: 7}
EPOCH = dt.date(2020, 1, 1)
FOREVER = 0xFFFF
FORMAT = 1


def clean(text: str) -> str:
    """Crockford: Kleinbuchstaben, O→0, I/L→1, Trennzeichen weg."""
    t = text.upper().replace('O', '0').replace('I', '1').replace('L', '1')
    return ''.join(c for c in t if c in ALPHABET)


def check_char(data: str, platform: int) -> str:
    total = sum((i + 1) * ALPHABET.index(c) for i, c in enumerate(data))
    return ALPHABET[(total + SALT[platform]) % 32]


def parse_id(text: str):
    """ID prüfen. Liefert (ID ohne Striche, Plattform) oder wirft ValueError."""
    raw = clean(text)
    if len(raw) != 12:
        raise ValueError('Die ID hat 12 Zeichen (z. B. 7F3K-92QM-XA41).')
    for platform in PLATFORMS:
        if check_char(raw[:11], platform) == raw[11]:
            return raw, platform
    raise ValueError('Die ID stimmt nicht – vermutlich ein Tippfehler.')


def format_id(raw: str) -> str:
    return f'{raw[0:4]}-{raw[4:8]}-{raw[8:12]}'


def day_number(day: dt.date) -> int:
    return (day - EPOCH).days


def b32encode(data: bytes) -> str:
    bits = int.from_bytes(data, 'big')
    n = (len(data) * 8 + 4) // 5
    bits <<= n * 5 - len(data) * 8
    return ''.join(ALPHABET[(bits >> (5 * (n - 1 - i))) & 31] for i in range(n))


def issue(secret: bytes, name: str, raw_id: str, platform: int, until: dt.date | None, issued: dt.date | None = None) -> str:
    """Freischaltcode erzeugen. until=None → unbegrenzt."""
    issued = issued or dt.date.today()
    name_bytes = name.strip().encode('utf-8')[:60]
    expiry = FOREVER if until is None else day_number(until)
    payload = (bytes([FORMAT]) + raw_id.encode('ascii')
               + expiry.to_bytes(2, 'big') + day_number(issued).to_bytes(2, 'big')
               + bytes([platform, len(name_bytes)]) + name_bytes)
    code = b32encode(payload + sign(secret, payload))
    return '-'.join(code[i:i + 5] for i in range(0, len(code), 5))


# ── Sperrliste ───────────────────────────────────────────────────────────
# web/sperrliste.json, veröffentlicht mit der iPad-App (GitHub Pages):
#   { "v": 1, "stand": "2026-12-08T14:03:00", "ids": [Hash, …], "sig": Hex }
# Hash = erste 20 Hex-Zeichen von SHA-256("CoachD-Sperre|" + ID ohne Striche) – die Liste verrät keine IDs.
# Signiert wird "CoachD-Sperrliste|1|<stand>|<ids mit Komma>" (ids sortiert).

def revocation_hash(raw_id: str) -> str:
    return hashlib.sha256(f'CoachD-Sperre|{raw_id}'.encode('ascii')).hexdigest()[:20]


def revocation_list(secret: bytes, raw_ids, stand: str | None = None) -> dict:
    stand = stand or dt.datetime.now().replace(microsecond=0).isoformat()
    ids = sorted({revocation_hash(r) for r in raw_ids})
    message = f'CoachD-Sperrliste|1|{stand}|{",".join(ids)}'.encode('ascii')
    return {'v': 1, 'stand': stand, 'ids': ids, 'sig': sign(secret, message).hex()}
