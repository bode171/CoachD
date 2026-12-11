// CoachThem-Plan (PDF) lesen: Kopf (Titel, Datum, Uhrzeit, Dauer) und pro Drill
// Name, Minuten, Beschreibung, Coaching Points („Key Points“) und die Zeichnung als Bild.
// Aufbau der CoachThem-PDF: blauer Balken je Drill (Name links, „10 mins“ rechts),
// darunter links die Zeichnung, rechts der Text; Spieler-Symbole stehen als Zeichen
// der Schrift „ice_hockey“ im Text.

import { openPdf, PdfError } from './pdf/reader.js';

// Zeichen der Symbol-Schrift → Text
const SYMBOLS = { ',': 'X', ')': 'C', D: 'D', F: 'F', e: 'O' };
const KEY_POINTS = /^(key points|coaching points|wichtige punkte|schlüsselpunkte)$/i;
const DESCRIPTION = /^(description|beschreibung)$/i;
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  mär: 3, mai: 5, okt: 10, dez: 12 };

const isSymbolFont = (font) => /ice_?hockey/i.test(font);

/** Textstücke einer Seite zu Zeilen (gleiche Grundlinie) zusammensetzen. */
function buildLines(texts) {
  const sorted = texts.filter((t) => t.text.length).sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const t of sorted) {
    const line = lines.find((l) => Math.abs(l.y - t.y) < Math.max(l.size, t.size) * 0.4);
    if (line) {
      line.parts.push(t);
      if (!isSymbolFont(t.font)) line.size = Math.max(line.size, t.size);
    } else lines.push({ y: t.y, size: t.size, parts: [t] });
  }
  for (const l of lines) {
    l.parts.sort((a, b) => a.x - b.x);
    let text = '';
    let prev = null;
    let bold = 0;
    let letters = 0;
    for (const p of l.parts) {
      const symbol = isSymbolFont(p.font);
      // Symbole vorläufig mit \uE000 markieren
      const piece = symbol ? `\uE000${SYMBOLS[p.text] ?? '•'}` : p.text;
      if (prev) {
        const gap = p.x - (prev.x + prev.w);
        if (!/\s$/.test(text) && !/^\s/.test(piece) && gap > l.size * 0.15) text += ' ';
      }
      text += piece;
      if (!symbol) {
        letters += p.text.trim().length;
        if (/bold/i.test(p.font)) bold += p.text.trim().length;
      }
      prev = { x: p.x, w: p.w, symbol };
    }
    // Symbol vor einer Zahl oder einem Apostroph: „X1“, „C's“
    l.text = text.replace(/\s+/g, ' ').replace(/\uE000(\S)\s*(?=[\d'’])/g, '$1').replace(/\uE000/g, '').trim();
    l.symbols = l.parts.some((p) => isSymbolFont(p.font));
    l.x = l.parts[0].x;
    const last = l.parts.at(-1);
    l.right = last.x + last.w;
    l.bold = letters > 0 && bold / letters > 0.6;
    // Breite des ersten Worts (für die Frage: Umbruch oder neue Zeile?)
    let firstEnd = l.x;
    for (const p of l.parts) {
      if (p.x > l.x && /^\s/.test(p.text)) break;
      firstEnd = p.x + p.w;
      if (/\s$/.test(p.text)) break;
    }
    l.firstWord = firstEnd - l.x;
  }
  return lines.filter((l) => l.text);
}

const isBar = (f, page) => f.w > page.width * 0.6 && f.h > 12 && f.h < 50
  && f.color[2] > f.color[0] + 0.2 && f.color[2] > 0.4;
const isBullet = (f) => f.w > 1 && f.w < 6 && f.h > 1 && f.h < 6 && Math.abs(f.w - f.h) < 1;

function parseHeader(lines) {
  const out = { title: '', date: '', startTime: '', duration: null };
  const title = [...lines].sort((a, b) => b.size - a.size)[0];
  if (title) out.title = title.text;
  const all = lines.map((l) => l.text).join(' ');
  const d = /Date:\s*([A-Za-zÄÖÜäöü]{3})[a-zä]*\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(all)
    ?? /Date:\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(all);
  if (d) {
    const month = MONTHS[d[1].toLowerCase()] ?? Number(d[2] && /^\d+$/.test(d[1]) ? d[2] : NaN);
    const day = /^\d+$/.test(d[1]) ? Number(d[1]) : Number(d[2]);
    if (month && day) out.date = `${d[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const t = /Time:\s*(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(all);
  if (t) {
    let h = Number(t[1]) % (t[3] ? 12 : 24);
    if (t[3]?.toLowerCase() === 'pm') h += 12;
    out.startTime = `${String(h).padStart(2, '0')}:${t[2]}`;
  }
  const dur = /Duration:\s*(\d+)\s*min/i.exec(all);
  if (dur) out.duration = Number(dur[1]);
  return out;
}

/** Zeilen eines Drills → Beschreibung und Coaching Points. */
function parseBody(entries, columnRight) {
  const description = [];
  const points = [];
  let target = description;
  let item = null;
  let prev = null;
  for (const { line, bullet } of entries) {
    if (DESCRIPTION.test(line.text)) {
      target = description;
      item = null;
      prev = null;
      continue;
    }
    if (KEY_POINTS.test(line.text)) {
      target = points;
      item = null;
      prev = null;
      continue;
    }
    const numbered = /^\d+[.)]\s/.test(line.text);
    const gap = prev ? line.y - prev.y : Infinity;
    let wrapped = false;
    if (prev && item && !bullet && !numbered) {
      if (item.bullet) {
        // Folgezeile eines Aufzählungspunkts: eingerückt hinter dem Punkt
        wrapped = line.x > item.bulletX + 5 && gap < line.size * 2.2;
      } else {
        // Umbruch: erstes Wort hätte nicht mehr in die vorige Zeile gepasst,
        // und der Abstand ist der enge Zeilenabstand (Symbole machen Zeilen höher)
        const full = prev.right + line.size * 0.3 + line.firstWord > columnRight - 1;
        const tight = gap < line.size * 1.5 || ((prev.symbols || line.symbols) && gap < line.size * 1.75);
        wrapped = full && tight && Math.abs(line.x - item.textX) < line.size * 2.5;
      }
    }
    if (wrapped && item) item.text += ` ${line.text}`;
    else {
      item = { text: line.text, bullet: Boolean(bullet), bulletX: bullet?.x ?? 0, textX: line.x };
      target.push(item);
    }
    prev = line;
  }
  const fmt = (list, mark) => list.map((it) => (it.bullet && mark ? `• ${it.text}` : it.text)).join('\n');
  return { description: fmt(description, true), coachingPoints: fmt(points, false) };
}

/**
 * Einzelner CoachThem-Drill (PDF): groß der Titel, darunter die Zeichnung über die ganze Breite,
 * dann „Description“ und „Key Points“ – ohne blauen Balken und ohne Plan-Kopf.
 */
function parseSingleDrill(doc, pages) {
  const first = pages[0];
  const images = first.images.filter((img) => img.w >= 60 && img.h >= 40).sort((a, b) => b.w * b.h - a.w * a.h);
  const image = images[0] ?? null;
  const firstLines = buildLines(first.texts);
  const top = image?.y ?? first.height;
  const title = firstLines.filter((l) => l.y < top).sort((a, b) => b.size - a.size)[0];
  if (!title) return null;
  const entries = [];
  pages.forEach((page, pi) => {
    const pageBullets = page.fills.filter(isBullet);
    for (const l of buildLines(page.texts)) {
      if (/^\d+\s*\/\s*\d+$/.test(l.text) && l.y > page.height * 0.85) continue; // Seitenzahl
      if (pi === 0 && (l === title || l.y < (image ? image.y + image.h : title.y))) continue;
      const bullet = pageBullets.find((b) => b.x < l.x && l.x - b.x < 25
        && Math.abs(b.y + b.h / 2 - (l.y - l.size * 0.3)) < l.size * 0.6);
      entries.push({ line: l, bullet });
    }
  });
  // Ohne Zeichnung und ohne „Description“/„Key Points“ ist es kein CoachThem-Drill
  if (!image && !entries.some((e) => DESCRIPTION.test(e.line.text) || KEY_POINTS.test(e.line.text))) return null;
  const columnRight = Math.max(...entries.map((e) => e.line.right), 0);
  return {
    single: true,
    title: title.text,
    date: '',
    startTime: '',
    duration: null,
    drills: [{
      name: title.text,
      minutes: null,
      ...parseBody(entries, columnRight),
      image: image ? { load: () => doc.image(image.ref), w: image.pixelWidth, h: image.pixelHeight } : null,
    }],
  };
}

/**
 * CoachThem-PDF lesen: Plan (blaue Balken je Drill) oder einzelner Drill.
 * Bilder bleiben als Verweise ({ doc, ref }) zum späteren Umwandeln.
 */
export async function parseCoachThemPdf(bytes) {
  const doc = await openPdf(bytes);
  const pages = [];
  for (let i = 0; i < doc.pages().length; i++) pages.push(await doc.readPage(i));
  if (!pages.some((page) => page.fills.some((f) => isBar(f, page)))) {
    const single = pages.length ? parseSingleDrill(doc, pages) : null;
    if (single) return single;
    throw new PdfError('In der PDF wurde kein CoachThem-Plan oder -Drill erkannt.');
  }

  // Alle Inhalte in eine Folge bringen: pro Seite von oben nach unten
  const events = [];
  let header = null;
  pages.forEach((page, pi) => {
    const bars = page.fills.filter((f) => isBar(f, page)).sort((a, b) => a.y - b.y);
    const bullets = page.fills.filter(isBullet);
    const lines = buildLines(page.texts)
      .filter((l) => !(/^\d+\s*\/\s*\d+$/.test(l.text) && l.y > page.height * 0.85)); // Seitenzahl
    if (pi === 0) {
      const top = bars[0]?.y ?? page.height;
      header = parseHeader(lines.filter((l) => l.y < top));
    }
    const firstBar = bars[0]?.y ?? Infinity;
    for (const bar of bars) {
      const inBar = lines.filter((l) => l.y > bar.y && l.y < bar.y + bar.h + 2);
      events.push({ kind: 'bar', page: pi, y: bar.y, bottom: bar.y + bar.h, text: inBar.map((l) => l.text).join(' ') });
    }
    for (const l of lines) {
      if (bars.some((b) => l.y > b.y && l.y < b.y + b.h + 2)) continue;
      if (pi === 0 && l.y < firstBar) continue; // Kopf
      const bullet = bullets.find((b) => b.x < l.x && l.x - b.x < 25
        && Math.abs(b.y + b.h / 2 - (l.y - l.size * 0.3)) < l.size * 0.6);
      events.push({ kind: 'line', page: pi, y: l.y, line: l, bullet });
    }
    for (const img of page.images) {
      if (pi === 0 && img.y + img.h <= firstBar) continue; // Logo
      if (img.w < 60 || img.h < 40) continue;
      events.push({ kind: 'image', page: pi, y: img.y, image: img });
    }
  });
  events.sort((a, b) => a.page - b.page || a.y - b.y || (a.kind === 'bar' ? -1 : 1));

  const drills = [];
  let current = null;
  for (const ev of events) {
    if (ev.kind === 'bar') {
      const m = /^(.*?)\s+(\d+)\s*mins?\.?$/i.exec(ev.text);
      current = { name: (m ? m[1] : ev.text).trim() || 'Drill', minutes: m ? Number(m[2]) : null, lines: [], image: null };
      drills.push(current);
    } else if (!current) continue;
    else if (ev.kind === 'line') current.lines.push({ line: ev.line, bullet: ev.bullet });
    else if (ev.kind === 'image') {
      const area = ev.image.w * ev.image.h;
      if (!current.image || area > current.image.w * current.image.h) current.image = ev.image;
    }
  }
  if (!drills.length || !header) {
    throw new PdfError('In der PDF wurde kein CoachThem-Plan oder -Drill erkannt.');
  }
  const columnRight = Math.max(...drills.flatMap((d) => d.lines.map((e) => e.line.right)), 0);
  return {
    ...header,
    drills: drills.map((d) => ({
      name: d.name,
      minutes: d.minutes,
      ...parseBody(d.lines, columnRight),
      image: d.image ? { load: () => doc.image(d.image.ref), w: d.image.pixelWidth, h: d.image.pixelHeight } : null,
    })),
  };
}

/** Sieht die Datei nach PDF aus? */
export const isPdfFile = (file) => /\.pdf$/i.test(file?.name ?? '') || file?.type === 'application/pdf';
