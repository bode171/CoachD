// Zeichnet Spieler, Objekte und Linien als SVG. Wird vom Editor, den Vorschaubildern
// und später vom PDF-Export genutzt – überall dieselbe Darstellung.

import { esc } from '../ui.js';
import {
  cumulative, endDirection, f, normals, offset, pathD, polylineLength, resample, sampleCurve, trimEnd, wave,
} from './geometry.js';
import {
  BOARD_PIECE, DEFAULT_TEXT_SIZE, GOALIE_POSITIONS, LINE_STYLES, OBJECTS, PLAYERS, PLAYER_COLORS, SHOT_MARKERS, SHOT_TARGETS, TEXT_SIZES,
} from './model.js';
import { inkMarkup, inkSelectionMarkup } from './ink.js';
import { backgroundMarkup } from './background.js';
import { goalShape, rinkMarkup, surfaceView } from './rink.js';

const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";
const GOALIE_COLOR = '#1F8A70';
const SHOOTER_COLOR = '#6E3AD6';
const MARKER_COLORS = { rebound: '#E07A00', screen: '#6E6E73', tip: '#0A64D6' };
const BOARD_COLORS = { fill: '#CF3F17', edge: '#7E1F08' };
const TIRE_TREAD = 24; // Profilblöcke rundherum
const TARGET_COLOR = '#D70015';
export const SELECTION_COLOR = '#0A64D6';

// Puck-Haufen: feste Anordnung von 8 Pucks (in Symbol-Einheiten)
const PUCK_PILE = [[0, 0], [0.55, 0.1], [-0.5, 0.2], [0.15, 0.52], [-0.25, -0.45], [0.35, -0.5], [-0.62, -0.25], [0.62, 0.55]];

/** Objekte, die sich drehen lassen (Beschriftungen bleiben immer aufrecht). */
export const ROTATABLE = new Set(['goal', 'minigoal', 'miniboard', 'hurdle', 'goalie']);

// ── Textfelder ──────────────────────────────────────────────────────────
// Breite wird geschätzt (das Markup entsteht als Text, ohne Messen im DOM) – Inter-Zeichenbreiten grob nach Gruppen.
const charWidth = (c) => {
  if (/[iIl.,:;'!|ftjr\s]/.test(c)) return 0.3;
  if (/[mwMW]/.test(c)) return 0.86;
  if (/[A-ZÄÖÜ]/.test(c)) return 0.68;
  if (/[0-9]/.test(c)) return 0.6;
  return 0.56;
};
const textSize = (obj) => TEXT_SIZES.find((t) => t.id === obj.size) ?? TEXT_SIZES.find((t) => t.id === DEFAULT_TEXT_SIZE);
const textLines = (obj) => String(obj.text ?? '').split('\n');

/** Maße eines Textfelds (Breite, Höhe, Schriftgröße, Zeilenhöhe) um seine Mitte. */
export function textBox(obj, s) {
  const size = textSize(obj);
  const fs = size.h * s;
  const lines = textLines(obj);
  const widest = Math.max(...lines.map((l) => [...l].reduce((sum, c) => sum + charWidth(c), 0)), 1.5);
  const lh = fs * 1.22;
  const pad = obj.box ? fs * 0.45 : fs * 0.15;
  return { fs, lh, lines, bold: Boolean(size.bold), w: widest * fs * (size.bold ? 1.05 : 1) + pad * 2, h: lh * lines.length + pad * 2 };
}

function textMarkup(obj, ctx) {
  const { fs, lh, lines, bold, w, h } = textBox(obj, ctx.s);
  const color = obj.color || '#1D1D1F';
  const box = obj.box
    ? `<rect x="${f(-w / 2)}" y="${f(-h / 2)}" width="${f(w)}" height="${f(h)}" rx="${f(fs * 0.3)}" fill="#FFFFFF" stroke="${color}" stroke-width="${f(Math.max(0.06, fs * 0.06))}"/>`
    : '';
  const top = -(lh * lines.length) / 2;
  // Grundlinie: etwa 0,78 der Zeilenhöhe (Inter)
  const rows = lines.map((line, i) => (line.trim()
    ? `<text x="0" y="${f(top + lh * i + lh * 0.76)}" text-anchor="middle" font-family="${FONT}" font-size="${f(fs)}" `
      + `font-weight="${bold ? 700 : 500}" fill="${color}">${esc(line)}</text>`
    : '')).join('');
  return `<g${upright(ctx)}><rect class="hit" x="${f(-w / 2)}" y="${f(-h / 2)}" width="${f(w)}" height="${f(h)}" fill="transparent"/>${box}${rows}</g>`;
}

/** Die beiden Enden einer Mini-Bande. */
export function boardEnds(obj) {
  const a = ((obj.rot || 0) * Math.PI) / 180;
  const h = (obj.len ?? BOARD_PIECE) / 2;
  const [dx, dy] = [Math.cos(a) * h, Math.sin(a) * h];
  return [[obj.x - dx, obj.y - dy], [obj.x + dx, obj.y + dy]];
}

export function objectRadius(obj, s) {
  switch (obj.type) {
    case 'text': { const { w, h } = textBox(obj, s); return Math.max(w, h) / 2; }
    case 'player': return 0.95 * s;
    case 'goalie': return 1.15 * s;
    case 'shooter': return 0.9 * s;
    case 'marker': return 0.75 * s;
    case 'target': return 0.8 * s;
    case 'puck': return 0.34 * s;
    case 'pucks': return 0.95 * s;
    case 'cone': return 0.6 * s;
    case 'goal': return 1.25;
    case 'minigoal': return 0.7;
    case 'miniboard': return (obj.len ?? BOARD_PIECE) / 2;
    case 'tire': return 0.78 * s;
    case 'hurdle': return 0.95 * s;
    default: return 0.8 * s;
  }
}

const findLabel = (list, kind) => list.find((x) => x.kind === kind);

export function objectLabel(obj) {
  switch (obj.type) {
    case 'player': {
      const label = obj.label || obj.role;
      if (obj.role === 'C') return 'Coach';
      return obj.role === 'X' || obj.role === 'O' ? `Gegner/Partner ${label}` : `Spieler ${label}`;
    }
    case 'goalie': return `Goalie: ${findLabel(GOALIE_POSITIONS, obj.kind)?.label ?? obj.kind}`;
    case 'shooter': return `Schütze ${obj.n}`;
    case 'marker': return findLabel(SHOT_MARKERS, obj.kind)?.label ?? obj.kind;
    case 'target': return `Schussziel: ${findLabel(SHOT_TARGETS, obj.kind)?.label ?? obj.kind}`;
    case 'line': return `Linie: ${LINE_STYLES.find((l) => l.id === obj.style)?.label ?? obj.style}`;
    case 'ink': return 'Freihand-Linie';
    case 'text': return 'Textfeld';
    default: return OBJECTS.find((o) => o.type === obj.type)?.label ?? obj.type;
  }
}

export const playerTitle = (role) => PLAYERS.find((p) => p.role === role)?.label ?? role;

/** Gegen-Drehung, damit Text und Hütchen auch im Hochformat aufrecht stehen. */
const upright = (ctx, rot = 0) => {
  const r = -(ctx.viewRot || 0) - rot;
  return r ? ` transform="rotate(${f(r)})"` : '';
};

function playerMarkup(obj, ctx) {
  const { s } = ctx;
  const label = obj.label || obj.role;
  const color = obj.color || PLAYER_COLORS[obj.role[0]] || PLAYER_COLORS.F;
  // Gegner X und Partner O: weißer Kreis mit farbigem Rand
  const opponent = obj.role === 'X' || obj.role === 'O' ? color : null;
  const fill = opponent ? '#FFFFFF' : color;
  const ink = opponent ?? '#FFFFFF';
  const size = (label.length > 2 ? 0.7 : 0.9) * s;
  return `<circle r="${f(0.95 * s)}" fill="${fill}" stroke="${opponent ?? '#FFFFFF'}" stroke-width="${f(0.14 * s)}"/>`
       + `<text${upright(ctx)} text-anchor="middle" dy="0.35em" font-family="${FONT}" font-size="${f(size)}" `
       + `font-weight="700" fill="${ink}">${esc(label)}</text>`;
}

const label = (text, size, color, ctx, rot = 0, y = 0) =>
  `<g${upright(ctx, rot)}><text y="${f(y)}" text-anchor="middle" dy="0.35em" font-family="${FONT}" font-size="${f(size)}" `
  + `font-weight="700" fill="${color}">${esc(text)}</text></g>`;

function goalieMarkup(obj, ctx) {
  const { s } = ctx;
  const short = findLabel(GOALIE_POSITIONS, obj.kind)?.short ?? '?';
  const w = 0.95 * s;
  const h = 0.75 * s;
  // „Nase“ zeigt die Blickrichtung des Goalies
  return `<path d="M${f(w + 0.5 * s)} 0L${f(w - 0.05 * s)} ${f(-0.42 * s)}L${f(w - 0.05 * s)} ${f(0.42 * s)}Z" fill="${GOALIE_COLOR}"/>`
       + `<rect x="${f(-w)}" y="${f(-h)}" width="${f(2 * w)}" height="${f(2 * h)}" rx="${f(0.4 * s)}" fill="${GOALIE_COLOR}" `
       + `stroke="#FFFFFF" stroke-width="${f(0.12 * s)}"/>`
       + label(short, (short.length > 2 ? 0.6 : 0.78) * s, '#FFFFFF', ctx, obj.rot || 0);
}

function shapeMarkup(obj, ctx) {
  const { s } = ctx;
  switch (obj.type) {
    case 'player':
      return playerMarkup(obj, ctx);
    case 'goalie':
      return goalieMarkup(obj, ctx);
    case 'shooter':
      return `<circle r="${f(0.9 * s)}" fill="${SHOOTER_COLOR}" stroke="#FFFFFF" stroke-width="${f(0.14 * s)}"/>`
           + label(String(obj.n ?? ''), 0.95 * s, '#FFFFFF', ctx);
    case 'marker': {
      const color = MARKER_COLORS[obj.kind] ?? '#6E6E73';
      const r = 0.75 * s;
      return `<path d="M0 ${f(-r)}L${f(r)} 0L0 ${f(r)}L${f(-r)} 0Z" fill="#FFFFFF" stroke="${color}" stroke-width="${f(0.12 * s)}" stroke-linejoin="round"/>`
           + label(findLabel(SHOT_MARKERS, obj.kind)?.short ?? '?', 0.62 * s, color, ctx);
    }
    case 'target':
      return `<circle r="${f(0.8 * s)}" fill="#FFFFFF" fill-opacity="0.85" stroke="${TARGET_COLOR}" stroke-width="${f(0.12 * s)}"/>`
           + `<circle r="${f(0.42 * s)}" fill="none" stroke="${TARGET_COLOR}" stroke-width="${f(0.1 * s)}"/>`
           + `<circle r="${f(0.13 * s)}" fill="${TARGET_COLOR}"/>`
           + label(findLabel(SHOT_TARGETS, obj.kind)?.short ?? '?', 0.6 * s, TARGET_COLOR, ctx, 0, 1.35 * s);
    case 'puck':
      return `<circle r="${f(0.34 * s)}" fill="#111114"/>`
           + `<circle r="${f(0.2 * s)}" fill="none" stroke="#3A3A40" stroke-width="${f(0.05 * s)}"/>`;
    case 'pucks':
      return PUCK_PILE.map(([x, y]) =>
        `<circle cx="${f(x * s)}" cy="${f(y * s)}" r="${f(0.27 * s)}" fill="#111114" stroke="#FFFFFF" stroke-width="${f(0.05 * s)}"/>`).join('');
    case 'minigoal':
      return goalShape(0.09, 0.55);
    case 'miniboard': {
      const len = obj.len ?? BOARD_PIECE;
      // Volle Farbe; lange Banden bestehen sichtbar aus Teilen von 2,5 m.
      const n = Math.max(1, Math.round(len / BOARD_PIECE));
      const piece = len / n;
      const h = 0.34 * s; // halbe Dicke
      let out = `<rect x="${f(-len / 2)}" y="${f(-h)}" width="${f(len)}" height="${f(2 * h)}" rx="${f(0.1 * s)}" `
        + `fill="${BOARD_COLORS.fill}" stroke="${BOARD_COLORS.edge}" stroke-width="${f(0.09 * s)}"/>`;
      for (let k = 1; k < n; k++) {
        const x = -len / 2 + k * piece;
        out += `<path d="M${f(x)} ${f(-h)}V${f(h)}" stroke="${BOARD_COLORS.edge}" stroke-width="${f(0.12 * s)}"/>`;
      }
      return out;
    }
    case 'cone':
      return `<g${upright(ctx)}><path d="M0 ${f(-0.6 * s)}L${f(0.5 * s)} ${f(0.42 * s)}L${f(-0.5 * s)} ${f(0.42 * s)}Z" `
           + `fill="#FF8A1F" stroke="#C45A00" stroke-width="${f(0.07 * s)}" stroke-linejoin="round"/></g>`;
    case 'goal':
      return goalShape(0.14);
    case 'tire': {
      // Von oben: dicker Gummi mit feinem Profil am Rand, glatte Seitenwand, offene Mitte
      let tread = '';
      for (let k = 0; k < TIRE_TREAD; k++) {
        const a = (2 * Math.PI * k) / TIRE_TREAD;
        const [c, d] = [Math.cos(a) * s, Math.sin(a) * s];
        tread += `M${f(0.63 * c)} ${f(0.63 * d)}L${f(0.75 * c)} ${f(0.75 * d)}`;
      }
      const ring = (r, w, color) => `<circle r="${f(r * s)}" fill="none" stroke="${color}" stroke-width="${f(w * s)}"/>`;
      return ring(0.53, 0.46, '#1D1D1F')
           + `<path d="${tread}" fill="none" stroke="#8E8E93" stroke-width="${f(0.035 * s)}"/>`
           + ring(0.6, 0.035, '#8E8E93') + ring(0.46, 0.1, '#3A3A3F') + ring(0.33, 0.06, '#6E6E73');
    }
    case 'hurdle':
      return `<path d="M${f(-0.85 * s)} 0H${f(0.85 * s)}" stroke="#E07A00" stroke-width="${f(0.22 * s)}" stroke-linecap="round"/>`
           + `<path d="M${f(-0.85 * s)} ${f(-0.3 * s)}V${f(0.3 * s)}M${f(0.85 * s)} ${f(-0.3 * s)}V${f(0.3 * s)}" `
           + `stroke="#1D1D1F" stroke-width="${f(0.1 * s)}" stroke-linecap="round"/>`;
    default:
      return '';
  }
}

/** Richtung am Linienanfang (zeigt in die Linie hinein). */
function startDirection(poly, len) {
  const [dx, dy] = endDirection([...poly].reverse(), len);
  return [-dx, -dy];
}

/**
 * Rückwärtslaufen als C-Cuts: Bögen abwechselnd links und rechts, die ineinandergreifen –
 * jeder neue Bogen beginnt in der Mitte des vorherigen. Bögen derselben Seite lassen eine
 * kleine Lücke. Der Rest bis zur Pfeilspitze ist ein kurzer gerader Strich.
 */
function cCuts(body, s) {
  const chord = 1.6 * s;
  const gap = 0.22 * s; // Lücke zwischen zwei Bögen derselben Seite
  const bulge = 0.42 * s;
  const rs = resample(body, 0.05 * s);
  const ns = normals(rs);
  const ds = cumulative(rs);
  const total = ds[ds.length - 1];
  // Winzige Linie (z. B. nur angetippt): nichts zum Biegen – einfach gerade zeichnen
  if (rs.length < 2 || !(total > 0.05 * s)) return pathD(body);
  const at = (d) => {
    let i = 1;
    while (i < ds.length - 1 && ds[i] < d) i++;
    const t = ds[i] > ds[i - 1] ? (d - ds[i - 1]) / (ds[i] - ds[i - 1]) : 0;
    const lerp = (a, b) => a + (b - a) * Math.max(0, Math.min(1, t));
    const nx = lerp(ns[i - 1][0], ns[i][0]);
    const ny = lerp(ns[i - 1][1], ns[i][1]);
    const nl = Math.hypot(nx, ny) || 1;
    return { p: [lerp(rs[i - 1][0], rs[i][0]), lerp(rs[i - 1][1], rs[i][1])], n: [nx / nl, ny / nl] };
  };
  // Mindestens ein Bogen; bei kurzen Linien wird er kleiner
  const room = total - 0.35 * s;
  let c = chord;
  let step = (chord + gap) / 2;
  let count = Math.floor((room - chord) / step) + 1;
  if (count < 1 || room < chord) { count = 1; c = Math.min(chord, total * 0.8); step = 0; }
  let d = '';
  const steps = 12;
  for (let k = 0; k < count; k++) {
    const d0 = k * step;
    const side = k % 2 ? -1 : 1;
    const arc = [];
    for (let j = 0; j <= steps; j++) {
      const u = j / steps;
      const { p, n } = at(d0 + c * u);
      // Wurzel aus dem Sinus: fast senkrechte Enden – sieht aus wie ein „C“, nicht wie eine Welle
      const a = side * bulge * Math.sqrt(Math.sin(Math.PI * u));
      arc.push([p[0] + n[0] * a, p[1] + n[1] * a]);
    }
    d += pathD(arc);
  }
  const tailStart = (count - 1) * step + c + gap * 0.5;
  if (total - tailStart > 0.05 * s) {
    const tail = rs.filter((_, i) => ds[i] > tailStart);
    d += pathD([at(tailStart).p, ...tail]);
  }
  return d;
}

/** Linie in der gewählten Art (Skating, Pass, Shot …) mit Pfeilspitze. */
export function lineMarkup(obj, ctx) {
  const { s } = ctx;
  const color = obj.color || '#1D1D1F';
  const base = sampleCurve(obj.points ?? []);
  if (base.length < 2) return '';
  const total = polylineLength(base);
  const w = 0.17 * s;
  const shot = obj.style === 'shot';
  const arrowLen = (shot ? 1.05 : 0.85) * s;
  const arrowHalf = (shot ? 0.62 : 0.4) * s;
  const hasArrow = obj.style !== 'stop' && total > arrowLen * 1.2;
  const body = hasArrow ? trimEnd(base, arrowLen * 0.8) : base;

  const stroke = (d, width = w, extra = '') =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${f(width)}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;

  const hitWidth = (ctx.coarse ? 1.6 : 1.1) * s;
  let out = `<path class="hit" d="${pathD(base)}" fill="none" stroke="transparent" stroke-width="${f(hitWidth)}" stroke-linecap="round"/>`;

  switch (obj.style) {
    case 'pass':
      out += stroke(pathD(body), w, ` stroke-dasharray="${f(0.42 * s)} ${f(0.5 * s)}"`);
      break;
    case 'puck':
      out += stroke(pathD(wave(body, 0.26 * s, 1.0 * s, 'sine')), w * 0.9);
      break;
    case 'backward':
      // Rückwärts: einzelne C-Cuts, abwechselnd links und rechts, zum Schluss ein kurzer Strich
      out += stroke(cCuts(body, s), w * 0.9);
      break;
    case 'backpuck': {
      // Rückwärts mit Puck: C-Cuts und eine gleichmäßige Punktreihe auf der Mitte
      out += stroke(cCuts(body, s), w * 0.9);
      const rs = resample(body, 0.5 * s);
      out += rs.slice(1, -1).map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.15 * s)}" fill="${color}" `
        + `stroke="#FFFFFF" stroke-width="${f(0.05 * s)}"/>`).join('');
      break;
    }
    case 'shot': {
      const rs = resample(body, 0.1);
      const ns = normals(rs);
      out += stroke(pathD(offset(rs, ns, 0.2 * s)), w * 0.7) + stroke(pathD(offset(rs, ns, -0.2 * s)), w * 0.7);
      break;
    }
    case 'stop': {
      out += stroke(pathD(body), w);
      const end = base[base.length - 1];
      const dir = endDirection(base, 0.4 * s);
      const n = [-dir[1], dir[0]];
      const half = 0.55 * s;
      for (const back of [0, 0.32 * s]) {
        const c = [end[0] - dir[0] * back, end[1] - dir[1] * back];
        out += stroke(`M${f(c[0] + n[0] * half)} ${f(c[1] + n[1] * half)}L${f(c[0] - n[0] * half)} ${f(c[1] - n[1] * half)}`, w);
      }
      break;
    }
    case 'lateral': {
      out += stroke(pathD(body), w);
      const rs = resample(body, 0.7 * s);
      const ns = normals(rs);
      const half = 0.3 * s;
      let ticks = '';
      for (let i = 1; i < rs.length - 1; i++) {
        const [x, y] = rs[i];
        const [nx, ny] = ns[i];
        ticks += `M${f(x + nx * half)} ${f(y + ny * half)}L${f(x - nx * half)} ${f(y - ny * half)}`;
      }
      if (ticks) out += stroke(ticks, w * 0.8);
      break;
    }
    // ── Goalie-Bewegungen ──
    case 'tpush': {
      // T-Push: Querbalken am Start (das „T“)
      out += stroke(pathD(body), w);
      const start = base[0];
      const d = startDirection(base, 0.4 * s);
      const half = 0.55 * s;
      out += stroke(`M${f(start[0] - d[1] * half)} ${f(start[1] + d[0] * half)}L${f(start[0] + d[1] * half)} ${f(start[1] - d[0] * half)}`, w);
      break;
    }
    case 'shuffle':
      // Shuffle: kurze Schritte als Punktlinie
      out += stroke(pathD(body), w * 1.35, ` stroke-dasharray="0.001 ${f(0.42 * s)}"`);
      break;
    case 'bfslide': {
      // Butterfly Slide: dünne Linie mit „V“-Zeichen in Bewegungsrichtung
      out += stroke(pathD(body), w * 0.7);
      const rs = resample(body, 0.9 * s);
      const ns = normals(rs);
      let marks = '';
      for (let i = 1; i < rs.length - 1; i++) {
        const [x, y] = rs[i];
        const [nx, ny] = ns[i];
        const [dx, dy] = [ny, -nx];
        const a = 0.32 * s;
        marks += `M${f(x - dx * a + nx * a)} ${f(y - dy * a + ny * a)}L${f(x)} ${f(y)}L${f(x - dx * a - nx * a)} ${f(y - dy * a - ny * a)}`;
      }
      if (marks) out += stroke(marks, w * 0.8);
      break;
    }
    case 'backside':
      // Backside Push: Strich-Punkt
      out += stroke(pathD(body), w, ` stroke-dasharray="${f(0.8 * s)} ${f(0.28 * s)} 0.001 ${f(0.28 * s)}"`);
      break;
    case 'kneeshuffle': {
      // Knee Shuffle: dünne Linie mit kleinen Kreisen (Knie)
      out += stroke(pathD(body), w * 0.6);
      const rs = resample(body, 0.65 * s);
      out += rs.slice(1, -1).map(([x, y]) =>
        `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.17 * s)}" fill="#FFFFFF" stroke="${color}" stroke-width="${f(w * 0.7)}"/>`).join('');
      break;
    }
    case 'recovery': {
      // Recovery: offener Kreis am Start (aus der Butterfly hoch)
      out += stroke(pathD(body), w);
      const [x, y] = base[0];
      out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.32 * s)}" fill="#FFFFFF" stroke="${color}" stroke-width="${f(w)}"/>`;
      break;
    }
    default:
      out += stroke(pathD(body), w);
  }

  if (hasArrow) {
    const tip = base[base.length - 1];
    const dir = endDirection(base, arrowLen);
    const b = [tip[0] - dir[0] * arrowLen, tip[1] - dir[1] * arrowLen];
    const n = [-dir[1], dir[0]];
    out += `<path d="M${f(tip[0])} ${f(tip[1])}L${f(b[0] + n[0] * arrowHalf)} ${f(b[1] + n[1] * arrowHalf)}`
         + `L${f(b[0] - n[0] * arrowHalf)} ${f(b[1] - n[1] * arrowHalf)}Z" fill="${color}" stroke="${color}" `
         + `stroke-width="${f(w * 0.5)}" stroke-linejoin="round"/>`;
  }
  return out;
}

export function objectMarkup(obj, ctx) {
  if (obj.type === 'line') return `<g class="obj obj--line" data-id="${esc(obj.id)}">${lineMarkup(obj, ctx)}</g>`;
  if (obj.type === 'ink') return `<g class="obj obj--line obj--ink" data-id="${esc(obj.id)}">${inkMarkup(obj, ctx)}</g>`;
  if (obj.type === 'text') {
    return `<g class="obj obj--text" data-id="${esc(obj.id)}" transform="translate(${f(obj.x)} ${f(obj.y)})">${textMarkup(obj, ctx)}</g>`;
  }
  const rot = ROTATABLE.has(obj.type) && obj.rot ? ` rotate(${f(obj.rot)})` : '';
  const hit = (ctx.coarse ? 1.5 : 1.2) * objectRadius(obj, ctx.s);
  if (obj.type === 'miniboard') {
    // Tippfläche folgt der Bande – ein Kreis würde bei langen Banden alles daneben verdecken
    const len = obj.len ?? BOARD_PIECE;
    const m = (ctx.coarse ? 0.9 : 0.6) * ctx.s;
    return `<g class="obj" data-id="${esc(obj.id)}" transform="translate(${f(obj.x)} ${f(obj.y)})${rot}">`
         + `<rect class="hit" x="${f(-len / 2 - 0.2)}" y="${f(-m)}" width="${f(len + 0.4)}" height="${f(2 * m)}" fill="transparent"/>${shapeMarkup(obj, ctx)}</g>`;
  }
  return `<g class="obj" data-id="${esc(obj.id)}" transform="translate(${f(obj.x)} ${f(obj.y)})${rot}">`
       + `<circle class="hit" r="${f(hit)}" fill="transparent"/>${shapeMarkup(obj, ctx)}</g>`;
}

/** Linien (auch Freihand) unter den Spielern und Objekten zeichnen. */
export const isStroke = (obj) => obj.type === 'line' || obj.type === 'ink';
export function objectsMarkup(objects, ctx) {
  const lines = objects.filter(isStroke);
  const others = objects.filter((o) => !isStroke(o));
  // Ein fehlerhaftes Element darf nie den ganzen Drill blockieren
  const safe = (o) => {
    try { return objectMarkup(o, ctx); } catch (err) { console.error(err); return ''; }
  };
  return [...lines, ...others].map(safe).join('');
}

/** Auswahl-Rahmen und Anfasser (Punkte einer Linie, Dreh-Griff). */
/** Winkel des Dreh-Griffs gegenüber „oben“: beim Goalie sitzt er auf der Pfeilspitze (Blickrichtung). */
export const handleOffset = (obj) => (obj.type === 'goalie' ? 90 : 0);

export function selectionMarkup(obj, ctx) {
  const { s } = ctx;
  const grab = (ctx.coarse ? 1.2 : 0.85) * s;
  const handle = (attrs, x, y) => `<g class="handle" ${attrs}>`
    + `<circle cx="${f(x)}" cy="${f(y)}" r="${f(grab)}" fill="transparent"/>`
    + `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.32 * s)}" fill="#FFFFFF" stroke="${SELECTION_COLOR}" stroke-width="${f(0.1 * s)}"/></g>`;

  if (obj.type === 'ink') return inkSelectionMarkup(obj, ctx);
  if (obj.type === 'line') {
    const glow = `<path d="${pathD(sampleCurve(obj.points))}" fill="none" stroke="#4DA3FF" stroke-opacity="0.35" `
               + `stroke-width="${f(0.6 * s)}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
    return glow + obj.points.map(([x, y], i) =>
      handle(`data-handle="point" data-index="${i}" data-for="${esc(obj.id)}"`, x, y)).join('');
  }

  if (obj.type === 'text') {
    const { w, h } = textBox(obj, s);
    const m = 0.3 * s;
    return `<g transform="translate(${f(obj.x)} ${f(obj.y)})"><rect${upright(ctx)} x="${f(-w / 2 - m)}" y="${f(-h / 2 - m)}" `
         + `width="${f(w + 2 * m)}" height="${f(h + 2 * m)}" rx="${f(0.3 * s)}" fill="none" stroke="${SELECTION_COLOR}" `
         + `stroke-width="${f(0.08 * s)}" stroke-dasharray="${f(0.3 * s)} ${f(0.2 * s)}" pointer-events="none"/></g>`;
  }
  if (obj.type === 'miniboard') {
    // Griffe an beiden Enden: ziehen ändert Länge und Richtung
    const m = 0.6 * s;
    const len = obj.len ?? BOARD_PIECE;
    return `<rect transform="translate(${f(obj.x)} ${f(obj.y)}) rotate(${f(obj.rot || 0)})" x="${f(-len / 2 - m)}" y="${f(-m)}" `
         + `width="${f(len + 2 * m)}" height="${f(2 * m)}" rx="${f(0.3 * s)}" fill="none" stroke="${SELECTION_COLOR}" `
         + `stroke-width="${f(0.08 * s)}" stroke-dasharray="${f(0.3 * s)} ${f(0.2 * s)}" pointer-events="none"/>`
         + boardEnds(obj).map(([x, y], i) => handle(`data-handle="board" data-index="${i}" data-for="${esc(obj.id)}"`, x, y)).join('');
  }
  const r = objectRadius(obj, s) + 0.3 * s;
  let out = `<circle cx="${f(obj.x)}" cy="${f(obj.y)}" r="${f(r)}" fill="none" stroke="${SELECTION_COLOR}" `
          + `stroke-width="${f(0.08 * s)}" stroke-dasharray="${f(0.3 * s)} ${f(0.2 * s)}" pointer-events="none"/>`;
  if (ROTATABLE.has(obj.type)) {
    const len = r + 1.3 * s;
    const a = (((obj.rot || 0) - 90 + handleOffset(obj)) * Math.PI) / 180;
    const hx = obj.x + Math.cos(a) * len;
    const hy = obj.y + Math.sin(a) * len;
    out += `<line x1="${f(obj.x)}" y1="${f(obj.y)}" x2="${f(hx)}" y2="${f(hy)}" stroke="${SELECTION_COLOR}" `
         + `stroke-width="${f(0.06 * s)}" pointer-events="none"/>`
         + handle(`data-handle="rotate" data-for="${esc(obj.id)}"`, hx, hy);
  }
  return out;
}

/** Fertiges SVG eines Drill-Schritts (Vorschaubilder, später PDF). */
/** images: drill.images – für Hintergrundbilder (z. B. aus CoachThem). */
export function stepSvg(step, idSuffix = 'thumb', images = null) {
  const view = surfaceView(step.surface, step.orientation);
  const transform = view.transform ? ` transform="${view.transform}"` : '';
  const [x, y, w, h] = view.crop;
  const clipId = `crop-${idSuffix}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view.viewBox.map(f).join(' ')}" preserveAspectRatio="xMidYMid meet">`
       + `<g${transform}><defs><clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath></defs>`
       + `<g clip-path="url(#${clipId})">${rinkMarkup(step.surface, idSuffix)}${backgroundMarkup(step, images)}${objectsMarkup(step.objects, view)}</g></g></svg>`;
}
