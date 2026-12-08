// Geometrie für Linien: Glätten, Abtasten, Versetzen. Punkte sind [x, y] in Metern.

/** Zahl kurz und SVG-tauglich ausgeben */
export const f = (n) => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function segmentDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** Ramer-Douglas-Peucker: reduziert eine gezeichnete Spur auf wenige Stützpunkte. */
export function simplify(points, epsilon) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = 0;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(points[i], points[a], points[b]);
      if (d > maxD) { maxD = d; index = i; }
    }
    if (maxD > epsilon) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const c = (i) => 0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t
    + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2
    + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3);
  return [c(0), c(1)];
}

/** Glatte Kurve durch alle Stützpunkte, als dichte Punktfolge. */
export function sampleCurve(points, step = 0.12) {
  const pts = points.filter((p, i) => i === 0 || dist(p, points[i - 1]) > 1e-6);
  if (pts.length < 2) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? pts[i + 1];
    const n = Math.max(2, Math.ceil(dist(p1, p2) / step));
    for (let k = 0; k < n; k++) out.push(catmullRom(p0, p1, p2, p3, k / n));
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function cumulative(poly) {
  const ds = [0];
  for (let i = 1; i < poly.length; i++) ds.push(ds[i - 1] + dist(poly[i - 1], poly[i]));
  return ds;
}

export const polylineLength = (poly) => cumulative(poly).at(-1) ?? 0;

/** Punkte in gleichem Abstand entlang der Linie. */
export function resample(poly, spacing) {
  if (poly.length < 2) return poly.slice();
  const out = [poly[0]];
  let carried = 0;
  for (let i = 1; i < poly.length; i++) {
    let a = poly[i - 1];
    const b = poly[i];
    let seg = dist(a, b);
    while (carried + seg >= spacing && seg > 0) {
      const p = lerp(a, b, (spacing - carried) / seg);
      out.push(p);
      a = p;
      seg = dist(a, b);
      carried = 0;
    }
    carried += seg;
  }
  const last = poly[poly.length - 1];
  if (dist(out[out.length - 1], last) > spacing * 0.3) out.push(last);
  else out[out.length - 1] = last;
  return out;
}

/** Kürzt die Linie am Ende (Platz für die Pfeilspitze). */
export function trimEnd(poly, length) {
  const out = poly.slice();
  let remaining = length;
  while (out.length > 1) {
    const b = out[out.length - 1];
    const a = out[out.length - 2];
    const d = dist(a, b);
    if (d > remaining) {
      out[out.length - 1] = lerp(b, a, remaining / d);
      return out;
    }
    remaining -= d;
    out.pop();
  }
  return out;
}

export function normals(poly) {
  return poly.map((_, i) => {
    const a = poly[Math.max(0, i - 1)];
    const b = poly[Math.min(poly.length - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [-dy / len, dx / len];
  });
}

export const offset = (poly, ns, d) => poly.map((p, i) => [p[0] + ns[i][0] * d, p[1] + ns[i][1] * d]);

/** Richtung am Linienende, gemessen über die letzten `back` Meter. */
export function endDirection(poly, back) {
  const end = poly[poly.length - 1];
  let walked = 0;
  let from = poly[poly.length - 2] ?? end;
  for (let i = poly.length - 2; i >= 0; i--) {
    walked += dist(poly[i], poly[i + 1]);
    from = poly[i];
    if (walked >= back) break;
  }
  const dx = end[0] - from[0];
  const dy = end[1] - from[1];
  const len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
}

/** Wellen- (sine) oder Zickzack-Linie entlang der Kurve, an den Enden auslaufend. */
export function wave(poly, amplitude, period, kind) {
  const step = kind === 'zigzag' ? period / 2 : period / 12;
  const rs = resample(poly, step);
  const ns = normals(rs);
  const ds = cumulative(rs);
  const total = ds[ds.length - 1];
  const ramp = Math.max(1e-6, Math.min(period * 0.5, total / 4));
  return rs.map((p, i) => {
    const d = ds[i];
    const taper = Math.max(0, Math.min(1, d / ramp, (total - d) / ramp));
    const k = kind === 'zigzag' ? (i % 2 ? 1 : -1) : Math.sin((2 * Math.PI * d) / period);
    const a = amplitude * k * taper;
    return [p[0] + ns[i][0] * a, p[1] + ns[i][1] * a];
  });
}

export const pathD = (poly) => (poly.length
  ? `M${poly.map((p) => `${f(p[0])} ${f(p[1])}`).join('L')}`
  : '');
