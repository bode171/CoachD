// Überträgt eine angezeigte SVG-Seite als Vektorgrafik in PDF-Zeichenbefehle.
// Die Seite muss im Dokument stehen (nicht display:none), damit der Browser
// Lage, Stil und Textposition jedes Elements liefern kann.

import { num, pdfString } from './writer.js';

const SKIP = new Set(['defs', 'clipPath', 'pattern', 'marker', 'mask', 'title', 'desc', 'style', 'script', 'linearGradient', 'radialGradient', 'symbol', 'metadata']);
const PATTERN_FILL = [230, 233, 238]; // Tornetz u. ä.: als helle Fläche
const K = 0.5522847498; // Kreis als Bézier

// ── Matrizen [a b c d e f] ──
const mul = (A, B) => [
  A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
];
const apply = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
const fromDom = (m) => [m.a, m.b, m.c, m.d, m.e, m.f];
const scaleOf = (M) => Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;

// ── Pfad-Daten → absolute Befehle M/L/C/Z ──
function arcToCubics(x1, y1, rx, ry, phi, large, sweep, x2, y2) {
  if (rx === 0 || ry === 0) return [['L', x2, y2]];
  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = large === sweep ? -1 : 1;
  const sq = Math.max(0, (rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p) / (rx * rx * y1p * y1p + ry * ry * x1p * x1p));
  const coef = sign * Math.sqrt(sq);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  let t1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const out = [];
  const step = dt / segs;
  const alpha = (4 / 3) * Math.tan(step / 4);
  const point = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const deriv = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  for (let i = 0; i < segs; i += 1) {
    const a = t1;
    const b = t1 + step;
    const [px, py] = point(a);
    const [qx, qy] = point(b);
    const [dax, day] = deriv(a);
    const [dbx, dby] = deriv(b);
    out.push(['C', px + alpha * dax, py + alpha * day, qx - alpha * dbx, qy - alpha * dby, qx, qy]);
    t1 = b;
  }
  return out;
}

export function parsePath(d) {
  const tokens = String(d).match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  const out = [];
  let i = 0;
  let cmd = '';
  let x = 0; let y = 0; let sx = 0; let sy = 0;
  let lastCtrl = null; // für S/T
  let lastCmd = '';
  const n = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    switch (C) {
      case 'M': {
        x = ox + n(); y = oy + n(); sx = x; sy = y;
        out.push(['M', x, y]);
        cmd = rel ? 'l' : 'L'; // weitere Paare sind Linien
        lastCtrl = null;
        break;
      }
      case 'L': x = ox + n(); y = oy + n(); out.push(['L', x, y]); lastCtrl = null; break;
      case 'H': x = (rel ? x : 0) + n(); out.push(['L', x, y]); lastCtrl = null; break;
      case 'V': y = (rel ? y : 0) + n(); out.push(['L', x, y]); lastCtrl = null; break;
      case 'C': {
        const c = [ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()];
        out.push(['C', ...c]);
        lastCtrl = ['C', c[2], c[3]]; x = c[4]; y = c[5];
        break;
      }
      case 'S': {
        const [rx1, ry1] = lastCtrl?.[0] === 'C' && /[CS]/.test(lastCmd) ? [2 * x - lastCtrl[1], 2 * y - lastCtrl[2]] : [x, y];
        const c = [ox + n(), oy + n(), ox + n(), oy + n()];
        out.push(['C', rx1, ry1, ...c]);
        lastCtrl = ['C', c[0], c[1]]; x = c[2]; y = c[3];
        break;
      }
      case 'Q': {
        const qx = ox + n(); const qy = oy + n(); const ex = ox + n(); const ey = oy + n();
        out.push(['C', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
        lastCtrl = ['Q', qx, qy]; x = ex; y = ey;
        break;
      }
      case 'T': {
        const [qx, qy] = lastCtrl?.[0] === 'Q' && /[QT]/.test(lastCmd) ? [2 * x - lastCtrl[1], 2 * y - lastCtrl[2]] : [x, y];
        const ex = ox + n(); const ey = oy + n();
        out.push(['C', x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
        lastCtrl = ['Q', qx, qy]; x = ex; y = ey;
        break;
      }
      case 'A': {
        const rx = n(); const ry = n(); const rot = (n() * Math.PI) / 180; const large = n() ? 1 : 0; const sweep = n() ? 1 : 0;
        const ex = ox + n(); const ey = oy + n();
        out.push(...arcToCubics(x, y, rx, ry, rot, large, sweep, ex, ey));
        x = ex; y = ey; lastCtrl = null;
        break;
      }
      case 'Z': out.push(['Z']); x = sx; y = sy; lastCtrl = null; break;
      default: i = tokens.length; break;
    }
    lastCmd = C;
  }
  return out;
}

const ellipseCmds = (cx, cy, rx, ry) => [
  ['M', cx + rx, cy],
  ['C', cx + rx, cy + K * ry, cx + K * rx, cy + ry, cx, cy + ry],
  ['C', cx - K * rx, cy + ry, cx - rx, cy + K * ry, cx - rx, cy],
  ['C', cx - rx, cy - K * ry, cx - K * rx, cy - ry, cx, cy - ry],
  ['C', cx + K * rx, cy - ry, cx + rx, cy - K * ry, cx + rx, cy],
  ['Z'],
];

function rectCmds(x, y, w, h, rx, ry) {
  if (w <= 0 || h <= 0) return [];
  if (!rx && !ry) return [['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']];
  rx = Math.min(rx || ry, w / 2); ry = Math.min(ry || rx, h / 2);
  const kx = K * rx; const ky = K * ry;
  return [
    ['M', x + rx, y], ['L', x + w - rx, y],
    ['C', x + w - rx + kx, y, x + w, y + ry - ky, x + w, y + ry], ['L', x + w, y + h - ry],
    ['C', x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h], ['L', x + rx, y + h],
    ['C', x + rx - kx, y + h, x, y + h - ry + ky, x, y + h - ry], ['L', x, y + ry],
    ['C', x, y + ry - ky, x + rx - kx, y, x + rx, y], ['Z'],
  ];
}

const attr = (el, name) => Number(el.getAttribute(name)) || 0;

/** Geometrie eines Elements als Befehle in seinem eigenen Koordinatensystem. */
function geometry(el) {
  switch (el.localName) {
    case 'path': return parsePath(el.getAttribute('d'));
    case 'rect': return rectCmds(attr(el, 'x'), attr(el, 'y'), attr(el, 'width'), attr(el, 'height'), attr(el, 'rx'), attr(el, 'ry'));
    case 'circle': return ellipseCmds(attr(el, 'cx'), attr(el, 'cy'), attr(el, 'r'), attr(el, 'r'));
    case 'ellipse': return ellipseCmds(attr(el, 'cx'), attr(el, 'cy'), attr(el, 'rx'), attr(el, 'ry'));
    case 'line': return [['M', attr(el, 'x1'), attr(el, 'y1')], ['L', attr(el, 'x2'), attr(el, 'y2')]];
    case 'polyline':
    case 'polygon': {
      const nums = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
      const cmds = [];
      for (let i = 0; i + 1 < nums.length; i += 2) cmds.push([i ? 'L' : 'M', nums[i], nums[i + 1]]);
      if (el.localName === 'polygon' && cmds.length) cmds.push(['Z']);
      return cmds;
    }
    default: return null;
  }
}

function pathOps(cmds, M) {
  let s = '';
  for (const c of cmds) {
    if (c[0] === 'Z') { s += 'h\n'; continue; }
    const pts = [];
    for (let i = 1; i < c.length; i += 2) pts.push(...apply(M, c[i], c[i + 1]));
    const p = pts.map(num).join(' ');
    s += c[0] === 'M' ? `${p} m\n` : c[0] === 'L' ? `${p} l\n` : `${p} c\n`;
  }
  return s;
}

/** CSS-Farbe → [r, g, b, a] (0–255, a 0–1) oder null. */
function parseColor(value) {
  if (!value || value === 'none' || value === 'transparent') return null;
  if (value.startsWith('url(')) return [...PATTERN_FILL, 1];
  const m = value.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  const hex = value.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  return null;
}
const rgb = (c) => c.slice(0, 3).map((v) => num(v / 255)).join(' ');

/**
 * root: das <svg> der Seite (viewBox 0 0 Breite Höhe in pt).
 * images: Map href → Bildname im PDF.
 * Liefert die Zeichenbefehle als Text.
 */
export function svgToPdf(root, { pdf, images = new Map(), pageHeight }) {
  const rootCtm = root.getScreenCTM();
  const base = mul([1, 0, 0, -1, 0, pageHeight], fromDom(rootCtm.inverse()));
  const ctmOf = (el) => mul(base, fromDom(el.getScreenCTM()));
  let out = '';

  function clipFor(el, M) {
    const ref = el.getAttribute('clip-path');
    const id = ref?.match(/url\(["']?#([^"')]+)["']?\)/)?.[1];
    const clip = id ? root.querySelector(`[id="${CSS.escape(id)}"]`) : null;
    if (!clip) return '';
    let s = '';
    for (const child of clip.children) {
      const g = geometry(child);
      if (!g) continue;
      const own = child.transform?.baseVal?.consolidate?.();
      s += pathOps(g, own ? mul(M, fromDom(own.matrix)) : M);
    }
    return s ? `${s}W n\n` : '';
  }

  function paint(el, M, opacity) {
    const cmds = geometry(el);
    if (!cmds?.length) return;
    const cs = getComputedStyle(el);
    const fill = parseColor(cs.fill);
    const stroke = parseColor(cs.stroke);
    const sw = parseFloat(cs.strokeWidth) || 0;
    const doFill = fill && el.localName !== 'line' && el.localName !== 'polyline';
    const doStroke = stroke && sw > 0;
    if (!doFill && !doStroke) return;
    const fa = doFill ? fill[3] * (parseFloat(cs.fillOpacity) || 0) * opacity : 1;
    const sa = doStroke ? stroke[3] * (parseFloat(cs.strokeOpacity) || 0) * opacity : 1;
    if ((!doFill || fa <= 0) && (!doStroke || sa <= 0)) return;
    let s = 'q\n';
    if (fa < 1 || sa < 1) s += `/${pdf.alpha(Math.max(0, fa), Math.max(0, sa))} gs\n`;
    if (doFill) s += `${rgb(fill)} rg\n`;
    if (doStroke) {
      const k = scaleOf(M);
      s += `${rgb(stroke)} RG\n${num(sw * k)} w\n`;
      s += `${{ round: 1, square: 2 }[cs.strokeLinecap] ?? 0} J\n`;
      s += `${{ round: 1, bevel: 2 }[cs.strokeLinejoin] ?? 0} j\n`;
      const dash = cs.strokeDasharray && cs.strokeDasharray !== 'none'
        ? cs.strokeDasharray.split(/[\s,]+/).map(parseFloat).filter((v) => v >= 0) : [];
      if (dash.length && dash.some((v) => v > 0)) s += `[${dash.map((v) => num(v * k)).join(' ')}] 0 d\n`;
    }
    s += pathOps(cmds, M);
    const evenOdd = cs.fillRule === 'evenodd';
    const fillOp = evenOdd ? 'f*' : 'f';
    const both = evenOdd ? 'B*' : 'B';
    s += doFill && doStroke ? both : doFill ? fillOp : 'S';
    out += `${s}\nQ\n`;
  }

  function text(el, M, opacity) {
    const content = el.textContent;
    if (!content?.trim() || el.getNumberOfChars() === 0) return;
    const cs = getComputedStyle(el);
    const fill = parseColor(cs.fill) ?? [0, 0, 0, 1];
    const size = parseFloat(cs.fontSize) || 10;
    const bold = Number(cs.fontWeight) >= 600 || cs.fontWeight === 'bold';
    const start = el.getStartPositionOfChar(0);
    const T = mul(M, [size, 0, 0, -size, start.x, start.y]);
    const fa = fill[3] * (parseFloat(cs.fillOpacity) || 1) * opacity;
    let s = 'q\n';
    if (fa < 1) s += `/${pdf.alpha(fa, 1)} gs\n`;
    s += `${rgb(fill)} rg\nBT\n/${bold ? 'F2' : 'F1'} 1 Tf\n${T.map(num).join(' ')} Tm\n${pdfString(content)} Tj\nET\nQ\n`;
    out += s;
  }

  function image(el, M, opacity) {
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
    const name = images.get(href);
    if (!name) return;
    const x = attr(el, 'x'); const y = attr(el, 'y'); const w = attr(el, 'width'); const h = attr(el, 'height');
    const alpha = opacity < 1 ? `/${pdf.alpha(opacity, opacity)} gs\n` : '';
    out += `q\n${alpha}${mul(M, [w, 0, 0, -h, x, y + h]).map(num).join(' ')} cm\n/${name} Do\nQ\n`;
  }

  function walk(el, opacity) {
    if (SKIP.has(el.localName)) return;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    const own = parseFloat(cs.opacity);
    const op = opacity * (Number.isFinite(own) ? own : 1);
    if (op <= 0) return;
    const M = ctmOf(el);
    const clip = clipFor(el, M);
    let nestedClip = '';
    if (el.localName === 'svg' && el !== root && el.viewBox?.baseVal?.width) {
      const vb = el.viewBox.baseVal;
      nestedClip = `${pathOps(rectCmds(vb.x, vb.y, vb.width, vb.height), M)}W n\n`;
    }
    const wrap = clip || nestedClip;
    if (wrap) out += `q\n${nestedClip}${clip}`;
    if (el.localName === 'text') { if (cs.visibility !== 'hidden') text(el, M, op); }
    else if (el.localName === 'image') { if (cs.visibility !== 'hidden') image(el, M, op); }
    else if (geometry(el)) { if (cs.visibility !== 'hidden') paint(el, M, op); }
    else for (const child of el.children) walk(child, op);
    if (wrap) out += 'Q\n';
  }

  walk(root, 1);
  return out;
}
