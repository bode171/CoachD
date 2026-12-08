// Freihand-Linien (Apple Pencil, Finger, Maus): Darstellung mit druckabhängiger Strichstärke,
// automatischer Vorschlag einer Linienart und Umwandlung in eine saubere Linie.
// Punkte einer Freihand-Linie: [x, y, Druck 0–1] in Metern.

import { esc } from '../ui.js';
import {
  dist, f, normals, pathD, polylineLength, resample, simplify,
} from './geometry.js';
import { RINK } from './rink.js';

/** Linienarten, in die eine Freihand-Linie umgewandelt werden kann. */
export const CONVERT_STYLES = [
  { id: 'skate', label: 'Skating' },
  { id: 'puck', label: 'Mit Puck' },
  { id: 'pass', label: 'Pass' },
  { id: 'shot', label: 'Shot' },
];

const xyOf = (points) => points.map((p) => [p[0], p[1]]);

/** Gleitender Mittelwert über ±k Punkte (Enden bleiben fest). */
function smooth(poly, k) {
  if (poly.length < 3 || k < 1) return poly.slice();
  return poly.map((p, i) => {
    if (i === 0 || i === poly.length - 1) return p;
    const a = Math.max(0, i - k);
    const b = Math.min(poly.length - 1, i + k);
    let sx = 0;
    let sy = 0;
    for (let j = a; j <= b; j++) { sx += poly[j][0]; sy += poly[j][1]; }
    const n = b - a + 1;
    return [sx / n, sy / n];
  });
}

/** Strichbreite (halbe Breite) für einen Druckwert. */
const halfWidth = (pressure, s) => 0.15 * s * (0.3 + 0.9 * Math.min(1, Math.max(0, pressure ?? 0.5)));

/** Freihand-Linie als gefüllte Form, deren Breite dem Druck folgt. */
export function inkMarkup(obj, ctx) {
  const { s } = ctx;
  const color = obj.color || '#1D1D1F';
  const pts = obj.points ?? [];
  if (!pts.length) return '';
  const hitWidth = (ctx.coarse ? 1.6 : 1.1) * s;
  const xy = smooth(xyOf(pts), 1);
  if (xy.length === 1) {
    return `<circle cx="${f(xy[0][0])}" cy="${f(xy[0][1])}" r="${f(halfWidth(pts[0][2], s))}" fill="${color}"/>`;
  }
  const ns = normals(xy);
  const hw = pts.map((p, i) => {
    // Druck leicht glätten, damit die Kante nicht zittert
    const a = pts[Math.max(0, i - 1)][2] ?? 0.5;
    const b = pts[Math.min(pts.length - 1, i + 1)][2] ?? 0.5;
    return halfWidth(((p[2] ?? 0.5) * 2 + a + b) / 4, s);
  });
  const left = xy.map(([x, y], i) => [x + ns[i][0] * hw[i], y + ns[i][1] * hw[i]]);
  const right = xy.map(([x, y], i) => [x - ns[i][0] * hw[i], y - ns[i][1] * hw[i]]).reverse();
  const outline = `${pathD([...left, ...right])}Z`;
  const [sx, sy] = xy[0];
  const [ex, ey] = xy[xy.length - 1];
  return `<path class="hit" d="${pathD(xy)}" fill="none" stroke="transparent" stroke-width="${f(hitWidth)}" stroke-linecap="round" stroke-linejoin="round"/>`
       + `<path d="${outline}" fill="${color}"/>`
       + `<circle cx="${f(sx)}" cy="${f(sy)}" r="${f(hw[0])}" fill="${color}"/>`
       + `<circle cx="${f(ex)}" cy="${f(ey)}" r="${f(hw[hw.length - 1])}" fill="${color}"/>`;
}

/** Leuchtender Rahmen um eine ausgewählte Freihand-Linie. */
export function inkSelectionMarkup(obj, ctx) {
  const xy = smooth(xyOf(obj.points ?? []), 1);
  if (xy.length < 2) return '';
  return `<path d="${pathD(xy)}" fill="none" stroke="#4DA3FF" stroke-opacity="0.35" stroke-width="${f(0.75 * ctx.s)}" `
       + `stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
}

/** Kennzahlen einer Spur: Länge, Geradheit und Wellen (Zick-Zack um die Grundrichtung). */
export function analyzeInk(points, s = 1) {
  const xy = xyOf(points);
  const length = polylineLength(xy);
  const chord = xy.length > 1 ? dist(xy[0], xy[xy.length - 1]) : 0;
  const straightness = length > 0 ? chord / length : 1;

  // Wellen zählen: Abweichung von der stark geglätteten Grundlinie wechselt oft die Seite
  const spacing = 0.15 * s;
  const rs = resample(xy, spacing);
  const base = smooth(rs, Math.max(2, Math.round((0.9 * s) / spacing)));
  const baseNormals = normals(base);
  const minAmp = 0.1 * s;
  let crossings = 0;
  let side = 0;
  let peak = 0;
  for (let i = 0; i < rs.length; i++) {
    const d = (rs[i][0] - base[i][0]) * baseNormals[i][0] + (rs[i][1] - base[i][1]) * baseNormals[i][1];
    const sign = Math.sign(d);
    if (!sign) continue;
    if (sign !== side) {
      if (side && peak >= minAmp) crossings += 1;
      side = sign;
      peak = 0;
    }
    peak = Math.max(peak, Math.abs(d));
  }
  return { length, straightness, waves: crossings, waveDensity: length > 0 ? crossings / (length / s) : 0 };
}

/** Vorschlag, welche Linienart gemeint ist. */
export function suggestStyle(points, surface, s = 1) {
  if (!points || points.length < 2) return 'skate';
  const a = analyzeInk(points, s);
  if (a.waves >= 4 && a.waveDensity >= 0.45) return 'puck';
  if (a.straightness >= 0.9) {
    if (surface === 'goalfront') return 'shot';
    const end = points[points.length - 1];
    const start = points[0];
    const goals = [[RINK.goalLine, RINK.width / 2], [RINK.length - RINK.goalLine, RINK.width / 2]];
    const towardGoal = goals.some((g) => dist(end, g) < 9 && dist(end, g) < dist(start, g));
    return towardGoal ? 'shot' : 'pass';
  }
  return 'skate';
}

/** Saubere Stützpunkte für eine Linie aus einer Freihand-Spur. */
export function inkToLinePoints(points, style, s = 1) {
  let xy = xyOf(points);
  const a = analyzeInk(points, s);
  if ((style === 'pass' || style === 'shot') && a.straightness >= 0.85) {
    xy = [xy[0], xy[xy.length - 1]];
  } else {
    // Wellen der Hand (oder beim „Mit Puck“-Zeichnen) herausglätten – die Linienart zeichnet sie selbst
    const spacing = 0.15 * s;
    const strength = style === 'puck' || a.waves >= 4 ? 0.9 : 0.35;
    const rs = resample(xy, spacing);
    xy = smooth(rs, Math.max(1, Math.round((strength * s) / spacing)));
    xy = simplify(xy, 0.3 * s);
  }
  return xy.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}

/** Kleine Vorschau einer Linienart für die Umwandeln-Knöpfe. */
export function convertButtons(suggested, extraClass = '') {
  return CONVERT_STYLES.map((c) => {
    const isSuggested = c.id === suggested;
    return `<button type="button" class="convert__btn${isSuggested ? ' is-suggested' : ''}${extraClass}" data-ed="convert" data-value="${c.id}"`
      + `${isSuggested ? ' title="Vorschlag"' : ''}>${esc(c.label)}${isSuggested ? '<span class="convert__badge">Vorschlag</span>' : ''}</button>`;
  }).join('');
}

