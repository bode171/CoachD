// Seiten für den PDF-Export: immer DIN A4, als SVG in Punkt (1/72 Zoll).
// Dieselben Seiten dienen als Vorschau und als Vorlage für das PDF.

import { surfaceLabel } from '../drill/model.js';
import { stepSvg } from '../drill/render.js';
import { COLS, ROWS } from './arrange.js';
import { GOAL_RATIO, goalSvg, targetsOf, targetsText } from '../drill/targets.js';
import { surfaceView } from '../drill/rink.js';
import { addMinutes, totalMinutes } from '../plan/model.js';
import { branding } from '../branding.js';
import { esc } from '../ui.js';

export const A4 = { short: 595.28, long: 841.89 };
export const LOGO_SRC = 'assets/logo/coachd-logo.png';
const LOGO_RATIO = 1440 / 810;
// Helvetica und Arial haben dieselben Zeichenbreiten – so passt die Vorschau zum PDF.
export const PDF_FONT = 'Helvetica, Arial, sans-serif';
const MARGIN = 28;
const HEADER_H = 50;
const HEADING_H = 14; // Zeile für die eigene Überschrift (Branding)
const headerHeight = () => HEADER_H + (branding().heading.trim() ? HEADING_H : 0);
const FOOTER_H = 18;
const C = { text: '#1D1D1F', gray: '#6E6E73', light: '#86868B', accent: '#0A64D6', line: '#D2D2D7', soft: '#F5F5F7' };
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

// ── Text messen und umbrechen ──
let measureCtx = null;
function measure(text, size, bold = false) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  measureCtx.font = `${bold ? 'bold ' : ''}${size}px ${PDF_FONT}`;
  return measureCtx.measureText(text).width;
}

function fitWidth(text, size, bold, width) {
  if (measure(text, size, bold) <= width) return text;
  let t = text;
  while (t.length > 1 && measure(`${t}…`, size, bold) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function wrap(text, size, width, bold = false) {
  const lines = [];
  for (const para of String(text ?? '').split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (let word of words) {
      while (measure(word, size, bold) > width && word.length > 1) {
        // sehr lange Wörter hart trennen
        let cut = word.length - 1;
        while (cut > 1 && measure(word.slice(0, cut), size, bold) > width) cut -= 1;
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const next = line ? `${line} ${word}` : word;
      if (measure(next, size, bold) <= width) line = next;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const textEl = (x, y, str, { size = 10, bold = false, color = C.text, anchor = 'start' } = {}) =>
  `<text x="${r(x)}" y="${r(y)}" font-size="${size}"${bold ? ' font-weight="700"' : ''} fill="${color}"`
  + `${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}>${esc(str)}</text>`;
const r = (n) => Math.round(n * 100) / 100;

/** Höhe des kleinen Tors mit den Schusszielen. */
const goalHeight = (size) => (size >= 10 ? 60 : 44);

/**
 * Abschnitte (Beschreibung, Coaching Points, Notiz) in eine Spalte setzen.
 * Liefert { svg, height }; was nicht passt, wird mit „…“ gekürzt.
 */
function sections(list, x, y, width, maxHeight, size) {
  const lh = size * 1.32;
  const labelSize = Math.max(7, size - 2);
  let svg = '';
  let cy = y;
  const bottom = y + maxHeight;
  for (const sec of list) {
    if (sec.targets && cy + labelSize + 4 + goalHeight(size) > bottom + 0.5) continue;
    if (cy + labelSize + 4 + lh > bottom + 0.5) break;
    cy += labelSize;
    svg += textEl(x, cy, sec.label.toUpperCase(), { size: labelSize, bold: true, color: C.light });
    cy += 4;
    if (sec.targets) {
      const gh = goalHeight(size);
      const gw = gh * GOAL_RATIO;
      svg += goalSvg(sec.targets).replace('<svg ', `<svg x="${r(x)}" y="${r(cy)}" width="${r(gw)}" height="${r(gh)}" `);
      // Legende daneben, soweit Platz ist – die Nummern im Tor sagen schon alles
      if (width - gw > 60) {
        wrap(targetsText(sec.targets), size, width - gw - 8).slice(0, Math.floor(gh / lh))
          .forEach((line, i) => { svg += textEl(x + gw + 8, cy + lh * (i + 0.78), line, { size }); });
      }
      cy += gh + 8;
      continue;
    }
    const items = sec.bullets
      ? sec.text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).map((s) => ({ lines: wrap(s, size, width - 10), bullet: true }))
      : [{ lines: wrap(sec.text, size, width), bullet: false }];
    let stop = false;
    for (const item of items) {
      for (let i = 0; i < item.lines.length; i += 1) {
        const last = cy + lh * 2 > bottom + 0.5;
        if (cy + lh > bottom + 0.5) { stop = true; break; }
        let line = item.lines[i];
        const moreFollows = i < item.lines.length - 1 || item !== items[items.length - 1];
        if (last && moreFollows) { line = fitWidth(`${line} …`, size, false, width - (item.bullet ? 10 : 0)); stop = true; }
        cy += lh;
        if (item.bullet && i === 0) svg += textEl(x, cy - lh * 0.22, '•', { size, color: C.accent });
        svg += textEl(x + (item.bullet ? 10 : 0), cy - lh * 0.22, line, { size });
        if (stop) break;
      }
      if (stop) break;
    }
    cy += 8;
    if (stop) break;
  }
  return { svg, height: cy - y };
}

/** Natürliche Höhe der Abschnitte (ohne Kürzen). */
function sectionsHeight(list, width, size) {
  const lh = size * 1.32;
  const labelSize = Math.max(7, size - 2);
  let h = 0;
  for (const sec of list) {
    if (sec.targets) { h += labelSize + 4 + goalHeight(size) + 8; continue; }
    const lines = sec.bullets
      ? sec.text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).reduce((n, s) => n + wrap(s, size, width - 10).length, 0)
      : wrap(sec.text, size, width).length;
    h += labelSize + 4 + lines * lh + 8;
  }
  return h;
}

function blockSections(block) {
  const d = block.drill;
  const list = [];
  if (block.targets?.length) list.push({ label: 'Schussziele', targets: block.targets });
  if (d?.description?.trim()) list.push({ label: 'Beschreibung', text: d.description.trim() });
  if (d?.coachingPoints?.trim()) list.push({ label: 'Coaching Points', text: d.coachingPoints.trim(), bullets: true });
  if (block.note?.trim()) list.push({ label: 'Notiz', text: block.note.trim() });
  return list;
}

// ── Zeichnungen ──
const stepAspect = (step) => {
  const vb = surfaceView(step.surface, step.orientation).viewBox;
  return vb[2] / vb[3];
};

/** Alle Progressions eines Drills möglichst groß in ein Rechteck setzen. */
function drawSteps(steps, x, y, w, h, idPrefix, align = 'center', images = null) {
  if (!steps.length || w <= 0 || h <= 0) return { svg: '', width: 0, height: 0 };
  const gap = 10;
  let best = null;
  for (let cols = 1; cols <= steps.length; cols += 1) {
    const rows = Math.ceil(steps.length / cols);
    const cw = (w - gap * (cols - 1)) / cols;
    const ch = (h - gap * (rows - 1)) / rows;
    const scale = Math.min(...steps.map((s) => Math.min(cw / stepAspect(s), ch)));
    if (!best || scale > best.scale) best = { cols, rows, cw, ch, scale };
  }
  const { cols, rows, cw, ch } = best;
  const cellH = Math.min(ch, best.scale * 1.0001);
  const maxW = Math.max(...steps.map((s) => Math.min(cw, cellH * stepAspect(s))));
  const usedW = Math.min(w, cols * maxW + gap * (cols - 1));
  const usedH = rows * cellH + gap * (rows - 1);
  const ox = align === 'start' ? x : x + (w - usedW) / 2;
  let svg = '';
  steps.forEach((step, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const a = stepAspect(step);
    const dw = Math.min(maxW, cellH * a);
    const dh = dw / a;
    const dx = ox + col * (maxW + gap) + (maxW - dw) / 2;
    const dy = y + row * (cellH + gap) + (cellH - dh) / 2;
    svg += `<rect x="${r(dx)}" y="${r(dy)}" width="${r(dw)}" height="${r(dh)}" fill="#FFFFFF" stroke="${C.line}" stroke-width="0.6" rx="3"/>`;
    svg += stepSvg(step, `${idPrefix}-${i}`, images).replace('<svg ', `<svg x="${r(dx)}" y="${r(dy)}" width="${r(dw)}" height="${r(dh)}" `);
    if (steps.length > 1) {
      svg += `<circle cx="${r(dx + 9)}" cy="${r(dy + 9)}" r="6.5" fill="${C.accent}"/>`
        + textEl(dx + 9, dy + 12, String(i + 1), { size: 8, bold: true, color: '#FFFFFF', anchor: 'middle' });
    }
  });
  return { svg, width: usedW, height: usedH };
}

// ── Kopf- und Fußzeile ──
function formatDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '')) return '';
  const d = new Date(`${iso}T00:00`);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
}

function header(doc, W) {
  const { heading, logo } = branding();
  const extra = headerHeight() - HEADER_H;
  let svg;
  let tx;
  if (logo) {
    // Eigenes Logo: so groß wie möglich in die Kopfzeile, links bündig
    const k = Math.min(130 / logo.w, (34 + extra) / logo.h);
    const top = MARGIN - 7 + (34 + extra - logo.h * k) / 2;
    svg = `<image href="${logo.src}" x="${MARGIN}" y="${r(top)}" width="${r(logo.w * k)}" height="${r(logo.h * k)}"/>`;
    tx = MARGIN + logo.w * k + 12;
  } else {
    const logoH = 30;
    const logoW = logoH * LOGO_RATIO;
    svg = `<image href="${LOGO_SRC}" x="${MARGIN - 4}" y="${r(MARGIN - 6 + extra / 2)}" width="${r(logoW)}" height="${logoH}"/>`;
    tx = MARGIN + logoW + 12;
  }
  if (extra) svg += textEl(tx, MARGIN + 4, fitWidth(heading.trim(), 11, true, W - tx - MARGIN), { size: 11, bold: true, color: C.accent });
  svg += textEl(tx, MARGIN + 9 + extra, fitWidth(doc.title || 'Ohne Namen', 16, true, W - tx - MARGIN), { size: 16, bold: true });
  if (doc.subtitle) svg += textEl(tx, MARGIN + 23 + extra, fitWidth(doc.subtitle, 9, false, W - tx - MARGIN), { size: 9, color: C.gray });
  svg += `<line x1="${MARGIN}" y1="${MARGIN + headerHeight() - 16}" x2="${r(W - MARGIN)}" y2="${MARGIN + headerHeight() - 16}" stroke="${C.line}" stroke-width="0.6"/>`;
  return svg;
}

/** Kopfzeile allein – Vorschau in den Einstellungen. */
export function headerPreview() {
  const H = MARGIN + headerHeight() - 8;
  return pageSvg(A4.short, H, header({ title: 'Name des Plans', subtitle: 'Datum  ·  Team  ·  60 Min.' }, A4.short));
}

function footer(W, H, pageNo, pageCount) {
  const y = H - MARGIN + 10;
  return textEl(MARGIN, y, 'Erstellt mit CoachD', { size: 7.5, color: C.light })
    + textEl(W - MARGIN, y, `Seite ${pageNo} von ${pageCount}`, { size: 7.5, color: C.light, anchor: 'end' });
}

// ── Drill-Blöcke ──
function titleRow(block, x, y, w, size) {
  const right = [block.time ? `${block.time} Uhr` : '', block.minutes ? `${block.minutes} Min.` : ''].filter(Boolean).join(' · ');
  const rightW = right ? measure(right, size - 1, true) + 12 : 0;
  let svg = '';
  let nx = x;
  if (block.index) {
    svg += `<circle cx="${r(x + size * 0.75)}" cy="${r(y - size * 0.35)}" r="${r(size * 0.75)}" fill="${C.accent}"/>`
      + textEl(x + size * 0.75, y, String(block.index), { size: size * 0.8, bold: true, color: '#FFFFFF', anchor: 'middle' });
    nx += size * 1.5 + 8;
  }
  const name = block.drill ? (block.drill.name || 'Ohne Namen') : 'Drill gelöscht';
  svg += textEl(nx, y, fitWidth(name, size, true, w - (nx - x) - rightW), { size, bold: true, color: block.drill ? C.text : C.light });
  if (right) svg += textEl(x + w, y, right, { size: size - 1, bold: true, color: C.accent, anchor: 'end' });
  return svg;
}

function metaLine(block) {
  const d = block.drill;
  if (!d) return 'Dieser Drill ist nicht mehr in der Bibliothek.';
  const surfaces = [...new Set(d.steps.map((s) => surfaceLabel(s.surface, s)))];
  return [surfaces.join(', '), d.steps.length > 1 ? `${d.steps.length} Progressions` : '', d.ageGroup].filter(Boolean).join(' · ');
}

/** Ein Drill pro Seite: große Zeichnung oben, Texte darunter in zwei Spalten. */
function largeBlock(block, x, y, w, h, id) {
  // Einzelner Drill: Name und Fläche stehen schon in der Kopfzeile
  const head = block.bare ? 4 : 42;
  let svg = '';
  if (!block.bare) {
    svg += titleRow(block, x, y + 14, w, 15);
    svg += textEl(x + (block.index ? 15 * 1.5 + 8 : 0), y + 30, metaLine(block), { size: 9, color: C.gray });
  }
  const top = y + head;
  const avail = h - head;
  const list = blockSections(block);
  const size = 10;
  const gap = 18;
  const twoCols = list.length > 1;
  const colW = twoCols ? (w - gap) / 2 : w;
  const left = twoCols ? list.filter((s) => s.label !== 'Coaching Points') : list;
  const right = twoCols ? list.filter((s) => s.label === 'Coaching Points') : [];
  const cols = right.length ? [left, right] : [list];
  const cw = right.length ? colW : w;
  const natural = list.length ? Math.max(...cols.map((c) => sectionsHeight(c, cw, size))) : 0;
  const steps = block.drill?.steps ?? [];
  const minDraw = avail * 0.55;
  const drawH = list.length ? Math.max(minDraw, avail - natural - 14) : avail;
  const drawn = drawSteps(steps, x, top, w, drawH, id, 'center', block.drill?.images);
  svg += drawn.svg;
  if (list.length) {
    const ty = top + (steps.length ? drawn.height : 0) + 14;
    const th = y + h - ty;
    cols.forEach((c, i) => { svg += sections(c, x + i * (cw + gap), ty, cw, th, size).svg; });
  }
  return svg;
}

/** Größe der Zeichnung (Höhe der Zellen) für ein Rechteck – zum Vergleichen der Varianten. */
function drawScale(steps, w, h) {
  if (!steps.length || w <= 0 || h <= 0) return 0;
  let best = 0;
  for (let cols = 1; cols <= steps.length; cols += 1) {
    const rows = Math.ceil(steps.length / cols);
    const cw = (w - 10 * (cols - 1)) / cols;
    const ch = (h - 10 * (rows - 1)) / rows;
    const s = Math.min(...steps.map((st) => Math.min(cw / stepAspect(st), ch) * stepAspect(st) * Math.min(cw / stepAspect(st), ch)));
    best = Math.max(best, s);
  }
  return best;
}

/** Mehrspaltig (ab 4 pro Seite): Zeichnung, rechts daneben das kleine Tor, darunter die Texte. */
function narrowBody(block, x, y, w, h, id) {
  const steps = block.drill?.steps ?? [];
  const list = blockSections({ ...block, targets: null });
  const size = w > 220 ? 8.5 : 7.5;
  const gw = block.targets?.length ? w * 0.27 : 0;
  const gh = gw / GOAL_RATIO;
  const right = list.filter((s) => s.label === 'Coaching Points');
  const left = list.filter((s) => s.label !== 'Coaching Points');
  const cols = left.length && right.length && w > 220 ? [left, right] : [list];
  const cw = (w - 12 * (cols.length - 1)) / cols.length;
  const textH = list.length ? Math.max(...cols.map((c) => sectionsHeight(c, cw, size))) + 8 : 0;
  const drawn = drawSteps(steps, x, y, w - (gw ? gw + 8 : 0), Math.max(h * 0.5, h - textH), id, gw ? 'start' : 'center', block.drill?.images);
  let svg = drawn.svg;
  if (gw) {
    svg += goalSvg(block.targets).replace('<svg ', `<svg x="${r(x + w - gw)}" y="${r(y + Math.max(0, (drawn.height - gh) / 2))}" width="${r(gw)}" height="${r(gh)}" `);
  }
  const ty = y + Math.max(drawn.height, gh) + 8;
  cols.forEach((c, i) => { svg += sections(c, x + i * (cw + 12), ty, cw, y + h - ty, size).svg; });
  return svg;
}

/**
 * Kompakt (2–3 pro Seite). Je nach Fläche wird die Zeichnung größer, wenn sie
 * links neben den Texten steht (hohe Flächen) oder über die volle Breite darüber (breite Flächen).
 */
function compactBlock(block, x, y, w, h, id) {
  const titleSize = w > 300 ? 12.5 : w > 220 ? 10.5 : 8.5; // schmale Spalten: Name soll ganz draufpassen
  let svg = titleRow(block, x, y + 13, w, titleSize);
  svg += textEl(x + (block.index ? titleSize * 1.5 + 8 : 0), y + 26, metaLine(block), { size: 8, color: C.gray });
  const top = y + 34;
  const bodyH = h - 34;
  const steps = block.drill?.steps ?? [];
  if (w <= 400) return svg + narrowBody(block, x, top, w, bodyH, id);
  const list = blockSections(block);
  const size = 8.5;
  if (!list.length) {
    svg += drawSteps(steps, x, top, w, bodyH, id, 'center', block.drill?.images).svg;
    return svg;
  }
  // Variante „darüber“: Texte in zwei Spalten unter der Zeichnung
  const gap = 16;
  const left = list.filter((s) => s.label !== 'Coaching Points');
  const right = list.filter((s) => s.label === 'Coaching Points');
  const cols = left.length && right.length ? [left, right] : [list];
  const cw = cols.length > 1 ? (w - gap) / 2 : w;
  const textH = Math.max(...cols.map((c) => sectionsHeight(c, cw, size)));
  const stackedDrawH = Math.max(bodyH * 0.5, bodyH - textH - 8);
  const stacked = drawScale(steps, w, stackedDrawH);
  const side = drawScale(steps, w * 0.62, bodyH);
  if (steps.length && stacked > side * 1.08) {
    const drawn = drawSteps(steps, x, top, w, stackedDrawH, id, 'center', block.drill?.images);
    svg += drawn.svg;
    const ty = top + drawn.height + 10;
    cols.forEach((c, i) => { svg += sections(c, x + i * (cw + gap), ty, cw, y + h - ty, size).svg; });
    return svg;
  }
  const drawn = drawSteps(steps, x, top, w * 0.62, bodyH, id, 'start', block.drill?.images);
  svg += drawn.svg;
  const tx = x + (steps.length ? drawn.width + 16 : 0);
  svg += sections(list, tx, top - 2, x + w - tx, bodyH + 2, size).svg;
  return svg;
}

// ── Seiten bauen ──
const pageSvg = (W, H, body) => `<svg xmlns="http://www.w3.org/2000/svg" class="pdf-page" viewBox="0 0 ${r(W)} ${r(H)}" `
  + `width="${r(W)}" height="${r(H)}" font-family="${PDF_FONT}"><rect width="${r(W)}" height="${r(H)}" fill="#FFFFFF"/>${body}</svg>`;

/** Ein Drill pro Seite: das Format, in dem die Zeichnung(en) am größten werden. */
function orientationFor(block) {
  const steps = block.drill?.steps ?? [];
  if (!steps.length) return 'portrait';
  const list = blockSections(block);
  const area = (W, H) => {
    const w = W - 2 * MARGIN;
    const h = H - 2 * MARGIN - headerHeight() - FOOTER_H - 42;
    const cw = list.length > 1 ? (w - 18) / 2 : w;
    const leftH = sectionsHeight(list.filter((s) => s.label !== 'Coaching Points'), cw, 10);
    const rightH = sectionsHeight(list.filter((s) => s.label === 'Coaching Points'), cw, 10);
    const textH = list.length ? Math.min(h * 0.45, Math.max(leftH, rightH)) + 14 : 0;
    return drawScale(steps, w, h - textH);
  };
  return area(A4.long, A4.short) > area(A4.short, A4.long) ? 'landscape' : 'portrait';
}

export function autoPerPage(count) {
  if (count <= 3) return 1;
  if (count <= 8) return 2;
  return 3;
}

/** „Alles auf 1 Seite“: so viele Drills passen lesbar auf ein Blatt. */
export const MAX_PER_PAGE = 12;

/**
 * doc: { title, subtitle, notes, blocks: [{ index, time, minutes, drill, note, targets }] }
 * perPage: 1 bis MAX_PER_PAGE; ab 4 stehen die Drills in zwei, ab 9 in drei Spalten. Liefert [{ width, height, svg, area }].
 * boxes: selbst angeordnet (Map Block-ID → Platz, siehe arrange.js), dann immer Hochformat.
 */
export function buildPages(doc, perPage, boxes = null) {
  const raw = [];
  const blocks = doc.blocks;
  if (!blocks.length) {
    raw.push({ orient: 'portrait', blocks: [] });
  } else if (boxes) {
    const count = Math.max(...[...boxes.values()].map((b) => b.p)) + 1;
    for (let p = 0; p < count; p += 1) raw.push({ orient: 'portrait', blocks: blocks.filter((b) => boxes.get(b.id).p === p) });
  } else if (perPage === 1) {
    blocks.forEach((b) => raw.push({ orient: orientationFor(b), blocks: [b] }));
  } else {
    for (let i = 0; i < blocks.length; i += perPage) raw.push({ orient: 'portrait', blocks: blocks.slice(i, i + perPage) });
  }

  return raw.map((pg, p) => {
    const W = pg.orient === 'landscape' ? A4.long : A4.short;
    const H = pg.orient === 'landscape' ? A4.short : A4.long;
    let body = header(doc, W);
    let top = MARGIN + headerHeight();
    const bottom = H - MARGIN - FOOTER_H;
    const cw = W - 2 * MARGIN;
    if (p === 0 && doc.notes?.trim()) {
      const noteLines = wrap(doc.notes.trim(), 9, cw - 20).slice(0, 4);
      const nh = 12 + noteLines.length * 12;
      body += `<rect x="${MARGIN}" y="${r(top - 4)}" width="${r(cw)}" height="${r(nh)}" rx="4" fill="${C.soft}"/>`;
      noteLines.forEach((line, i) => { body += textEl(MARGIN + 10, top + 9 + i * 12, line, { size: 9, color: C.gray }); });
      top += nh + 10;
    }
    // Raster für „Selbst anordnen“: rechts und unten gehört je ein Abstand zum Platz
    const area = { x: MARGIN, y: top, w: cw + 18, h: bottom - top + 16, gap: 18, vgap: 16 };
    if (!pg.blocks.length) {
      body += textEl(W / 2, top + 60, 'Noch keine Drills im Plan.', { size: 12, color: C.light, anchor: 'middle' });
    } else if (boxes) {
      pg.blocks.forEach((b, i) => {
        const box = boxes.get(b.id);
        const x = area.x + (box.x / COLS) * area.w;
        const y = area.y + (box.y / ROWS) * area.h;
        const w = (box.w / COLS) * area.w - area.gap;
        const h = (box.h / ROWS) * area.h - area.vgap;
        if (box.y > 0) body += `<line x1="${r(x)}" y1="${r(y - 7)}" x2="${r(x + w)}" y2="${r(y - 7)}" stroke="${C.line}" stroke-width="0.6"/>`;
        body += (box.w === COLS && box.h >= 18 ? largeBlock : compactBlock)(b, x, y, w, h, `pdf${p}-${i}`);
      });
    } else if (perPage === 1 || doc.blocks.length === 1) {
      body += largeBlock(pg.blocks[0], MARGIN, top, cw, bottom - top, `pdf${p}-0`);
    } else {
      const cols = perPage <= 3 ? 1 : perPage <= 8 ? 2 : 3;
      const gap = 18;
      const colW = (cw - gap * (cols - 1)) / cols;
      const slot = (bottom - top) / Math.ceil(perPage / cols);
      pg.blocks.forEach((b, i) => {
        const by = top + Math.floor(i / cols) * slot;
        if (i >= cols && i % cols === 0) body += `<line x1="${MARGIN}" y1="${r(by - 7)}" x2="${r(W - MARGIN)}" y2="${r(by - 7)}" stroke="${C.line}" stroke-width="0.6"/>`;
        body += compactBlock(b, MARGIN + (i % cols) * (colW + gap), by, colW, slot - 16, `pdf${p}-${i}`);
      });
    }
    body += footer(W, H, p + 1, raw.length);
    return { width: W, height: H, svg: pageSvg(W, H, body), area };
  });
}

// ── Inhalte aus Plan bzw. Drill ──
export function planDoc(plan, drillsById, teamName) {
  const total = totalMinutes(plan);
  const end = plan.startTime ? addMinutes(plan.startTime, total) : '';
  const subtitle = [
    plan.isTemplate ? 'Vorlage' : formatDate(plan.date),
    teamName,
    plan.startTime ? `${plan.startTime}–${end} Uhr` : '',
    plan.iceTime ? `${total} von ${plan.iceTime} Min. Eiszeit` : `${total} Min.`,
    `${plan.items.length} ${plan.items.length === 1 ? 'Drill' : 'Drills'}`,
  ].filter(Boolean).join('  ·  ');
  let at = 0;
  const blocks = plan.items.map((item, i) => {
    const block = {
      id: item.id,
      box: item.box ?? null,
      index: i + 1,
      time: plan.startTime ? addMinutes(plan.startTime, at) : '',
      minutes: Number(item.minutes) || 0,
      drill: drillsById.get(item.drillId) ?? null,
      note: item.note ?? '',
      targets: targetsOf(item, drillsById.get(item.drillId)),
    };
    at += block.minutes;
    return block;
  });
  return { title: plan.name || 'Ohne Namen', subtitle, notes: plan.notes ?? '', blocks };
}

export function drillDoc(drill) {
  const surfaces = [...new Set(drill.steps.map((s) => surfaceLabel(s.surface, s)))];
  const subtitle = ['Drill', surfaces.join(', '), drill.duration ? `${drill.duration} Min.` : '', drill.ageGroup].filter(Boolean).join('  ·  ');
  return { title: drill.name || 'Ohne Namen', subtitle, notes: '', blocks: [{ index: null, time: '', minutes: 0, drill, note: '', targets: targetsOf(null, drill), bare: true }] };
}
