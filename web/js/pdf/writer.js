// Kleiner PDF-Schreiber (PDF 1.4) ohne Fremdbibliothek:
// Vektorpfade, Schriften Helvetica/Helvetica-Bold (in jedem PDF-Leser eingebaut),
// Transparenz und JPEG-Bilder. Inhalte werden – wenn möglich – komprimiert.

/** Unicode → WinAnsi (Windows-1252), damit Umlaute, „“, –, … und • stimmen. */
const WIN_ANSI_EXTRA = {
  0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91,
  0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98,
  0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F,
};
const FALLBACK = { 0x2248: '~', 0x2212: '-', 0x00A0: ' ', 0x2009: ' ', 0x202F: ' ', 0x2192: '->', 0x2190: '<-' };

export function toWinAnsi(text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code < 0x80 || (code >= 0xA0 && code <= 0xFF)) out += String.fromCharCode(code);
    else if (WIN_ANSI_EXTRA[code]) out += String.fromCharCode(WIN_ANSI_EXTRA[code]);
    else out += FALLBACK[code] ?? '?';
  }
  return out;
}

/** Text für einen PDF-String ( … ) – Klammern und Backslash maskieren. */
export const pdfString = (text) => `(${toWinAnsi(text).replace(/[\\()]/g, (c) => `\\${c}`).replace(/\r?\n/g, ' ')})`;

/** Zahl kurz und ohne Exponent. */
export function num(n) {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

function latin1Bytes(str) {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) bytes[i] = str.charCodeAt(i) & 0xFF;
  return bytes;
}

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** Titel für die Dokument-Infos als UTF-16 (Hex), damit alle Zeichen ankommen. */
function utf16Hex(text) {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i += 1) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

export class PdfWriter {
  constructor({ title = 'CoachD' } = {}) {
    this.title = title;
    this.pages = [];
    this.alphas = new Map(); // "fill/stroke" → Name
    this.images = []; // { name, bytes, width, height }
  }

  /** Transparenz als Grafikzustand; liefert den Namen (z. B. GS1). */
  alpha(fill = 1, stroke = 1) {
    const key = `${num(fill)}/${num(stroke)}`;
    if (!this.alphas.has(key)) this.alphas.set(key, { name: `GS${this.alphas.size + 1}`, fill, stroke });
    return this.alphas.get(key).name;
  }

  /** JPEG-Bild einbinden; liefert den Namen (z. B. Im1). */
  addJpeg(bytes, width, height) {
    const name = `Im${this.images.length + 1}`;
    this.images.push({ name, bytes, width, height });
    return name;
  }

  /** content: PDF-Zeichenbefehle als Text (nur Zeichen < 256). */
  addPage(width, height, content) {
    this.pages.push({ width, height, content });
  }

  async toBlob() {
    const chunks = [];
    const offsets = [];
    let length = 0;
    const push = (part) => {
      const bytes = typeof part === 'string' ? latin1Bytes(part) : part;
      chunks.push(bytes);
      length += bytes.length;
    };
    let nextId = 1;
    const reserve = () => nextId++;
    const objects = []; // { id, parts }
    const obj = (id, ...parts) => objects.push({ id, parts });
    const stream = async (id, dict, raw, compress = true) => {
      const packed = compress ? await deflate(raw) : null;
      const data = packed ?? raw;
      obj(id, `<< ${dict}${packed ? ' /Filter /FlateDecode' : ''} /Length ${data.length} >>\nstream\n`, data, '\nendstream');
    };

    const catalogId = reserve();
    const pagesId = reserve();
    const fontId = reserve();
    const fontBoldId = reserve();
    const infoId = reserve();
    const gsIds = [...this.alphas.values()].map((a) => ({ ...a, id: reserve() }));
    const imgIds = this.images.map((img) => ({ ...img, id: reserve() }));

    const resources = `<< /Font << /F1 ${fontId} 0 R /F2 ${fontBoldId} 0 R >>`
      + (gsIds.length ? ` /ExtGState << ${gsIds.map((g) => `/${g.name} ${g.id} 0 R`).join(' ')} >>` : '')
      + (imgIds.length ? ` /XObject << ${imgIds.map((i) => `/${i.name} ${i.id} 0 R`).join(' ')} >>` : '')
      + ' >>';

    const pageIds = [];
    for (const page of this.pages) {
      const pageId = reserve();
      const contentId = reserve();
      pageIds.push(pageId);
      obj(pageId, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] `
        + `/Resources ${resources} /Contents ${contentId} 0 R >>`);
      await stream(contentId, '', latin1Bytes(page.content));
    }

    obj(catalogId, `<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    obj(pagesId, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
    obj(fontId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(fontBoldId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    obj(infoId, `<< /Title ${utf16Hex(this.title)} /Producer (CoachD) /Creator (CoachD) >>`);
    for (const g of gsIds) obj(g.id, `<< /Type /ExtGState /ca ${num(g.fill)} /CA ${num(g.stroke)} >>`);
    for (const img of imgIds) {
      await stream(img.id, `/Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} `
        + '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', img.bytes, false);
    }

    objects.sort((a, b) => a.id - b.id);
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    for (const o of objects) {
      offsets[o.id] = length;
      push(`${o.id} 0 obj\n`);
      for (const part of o.parts) push(part);
      push('\nendobj\n');
    }
    const xref = length;
    let table = `xref\n0 ${nextId}\n0000000000 65535 f \n`;
    for (let id = 1; id < nextId; id += 1) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${nextId} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(chunks, { type: 'application/pdf' });
  }
}
