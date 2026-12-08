// PDF-Export: Vorschau aller Seiten, Layout umstellen, dann sichern oder teilen
// (iPad: Teilen-Menü mit Drucken/AirPrint, „In Dateien sichern“, Mail …).

import { icon } from '../icons.js';
import { esc, toast } from '../ui.js';
import { LOGO_SRC, autoPerPage, buildPages } from './layout.js';
import { svgToPdf } from './svg-to-pdf.js';
import { PdfWriter } from './writer.js';

let logoCache = null;

/** Logo als JPEG auf weißem Grund (PDF kann JPEG direkt übernehmen). */
async function logoJpeg() {
  logoCache ??= (async () => {
    const img = new Image();
    img.src = LOGO_SRC;
    await img.decode();
    const w = 720;
    const h = Math.round((w * img.naturalHeight) / img.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    g.fillStyle = '#FFFFFF';
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
  })();
  try {
    return await logoCache;
  } catch (err) {
    logoCache = null;
    throw err;
  }
}

/** Bild-URL → JPEG-Bytes (JPEG-Daten direkt, alles andere über eine Zeichenfläche). */
async function jpegFromUrl(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (url.startsWith('data:image/jpeg;base64,')) {
    const bin = atob(url.slice(url.indexOf(',') + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { bytes, width, height };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, width, height);
  g.drawImage(img, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
}

/** Seiten (SVG im Dokument) → PDF-Datei. */
export async function pagesToPdf(sheets, title) {
  const pdf = new PdfWriter({ title });
  const images = new Map();
  try {
    const logo = await logoJpeg();
    images.set(LOGO_SRC, pdf.addJpeg(logo.bytes, logo.width, logo.height));
  } catch (err) {
    console.warn('Logo fehlt im PDF', err);
  }
  // Hintergrundbilder der Drills (Data-URLs) als JPEG einbinden
  for (const href of new Set(sheets.flatMap((s) => [...s.querySelectorAll('image')].map((i) => i.getAttribute('href'))))) {
    if (!href?.startsWith('data:image/') || images.has(href)) continue;
    try {
      const img = await jpegFromUrl(href);
      images.set(href, pdf.addJpeg(img.bytes, img.width, img.height));
    } catch (err) {
      console.warn('Bild fehlt im PDF', err);
    }
  }
  for (const svg of sheets) {
    const height = svg.viewBox.baseVal.height;
    pdf.addPage(svg.viewBox.baseVal.width, height, svgToPdf(svg, { pdf, images, pageHeight: height }));
  }
  return pdf.toBlob();
}

const safeName = (text) => String(text).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'CoachD';

const LAYOUTS = [['auto', 'Automatisch'], ['1', '1 pro Seite'], ['2', '2 pro Seite'], ['3', '3 pro Seite']];

/**
 * doc: Inhalt aus planDoc/drillDoc; fileName ohne Endung.
 * allowLayout: Auswahl 1/2/3 pro Seite anbieten (bei Plans).
 */
export function openPdfExport({ doc, fileName, allowLayout = false, onClose = null, title = 'PDF-Export' }) {
  let layout = 'auto';
  const canShare = typeof navigator.canShare === 'function'
    && navigator.canShare({ files: [new File([''], 'test.pdf', { type: 'application/pdf' })] });

  const overlay = document.createElement('div');
  overlay.className = 'dialog-backdrop pdf-export';
  overlay.innerHTML = `<div class="pdf-export__panel" role="dialog" aria-modal="true" aria-labelledby="pdf-title">
    <header class="pdf-export__bar">
      <div class="pdf-export__titles"><h2 class="pdf-export__title" id="pdf-title">${esc(title)}</h2>
        <div class="pdf-export__info" data-pdf="info"></div></div>
      ${allowLayout ? `<div class="pdf-export__layouts" role="group" aria-label="Layout">${LAYOUTS.map(([v, l]) =>
        `<button type="button" class="chip" data-layout="${v}" aria-pressed="${v === layout}">${esc(l)}</button>`).join('')}</div>` : ''}
      <div class="pdf-export__actions">
        <button type="button" class="btn btn--secondary" data-pdf="close">Schließen</button>
        ${canShare ? `<button type="button" class="btn btn--secondary" data-pdf="share">${icon('share', 16)}<span>Teilen …</span></button>` : ''}
        <button type="button" class="btn btn--primary" data-pdf="save">${icon('pdf', 16)}<span>PDF sichern</span></button>
      </div>
    </header>
    <div class="pdf-export__pages" data-pdf="pages"></div>
  </div>`;
  document.body.append(overlay);
  const pagesEl = overlay.querySelector('[data-pdf="pages"]');
  const infoEl = overlay.querySelector('[data-pdf="info"]');

  function render() {
    const perPage = layout === 'auto' ? autoPerPage(doc.blocks.length) : Number(layout);
    const pages = buildPages(doc, perPage);
    pagesEl.innerHTML = pages.map((p) => `<div class="pdf-sheet${p.width > p.height ? ' is-landscape' : ''}">${p.svg}</div>`).join('');
    const auto = layout === 'auto' && allowLayout ? ` (${perPage} pro Seite)` : '';
    infoEl.textContent = `DIN A4 · ${pages.length} ${pages.length === 1 ? 'Seite' : 'Seiten'}${auto}`;
  }

  let busy = false;
  async function makeFile() {
    const sheets = [...pagesEl.querySelectorAll('svg.pdf-page')];
    const blob = await pagesToPdf(sheets, doc.title);
    return new File([blob], `${safeName(fileName)}.pdf`, { type: 'application/pdf' });
  }
  async function run(kind) {
    if (busy) return;
    busy = true;
    overlay.classList.add('is-busy');
    try {
      const file = await makeFile();
      if (kind === 'share') {
        try {
          await navigator.share({ files: [file], title: doc.title });
        } catch (err) {
          if (err?.name !== 'AbortError') throw err;
        }
      } else {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        toast(`„${file.name}“ gesichert`);
      }
    } catch (err) {
      console.error(err);
      toast('Das PDF konnte nicht erstellt werden.');
    } finally {
      busy = false;
      overlay.classList.remove('is-busy');
    }
  }

  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
  };
  document.addEventListener('keydown', onKey, true);
  overlay.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-layout]');
    if (chip) {
      layout = chip.dataset.layout;
      for (const c of overlay.querySelectorAll('[data-layout]')) c.setAttribute('aria-pressed', String(c === chip));
      render();
      return;
    }
    const btn = event.target.closest('[data-pdf]');
    if (!btn) return;
    if (btn.dataset.pdf === 'close') close();
    else if (btn.dataset.pdf === 'save') run('save');
    else if (btn.dataset.pdf === 'share') run('share');
  });

  render();
  overlay.querySelector('[data-pdf="save"]').focus();
  return { close, overlay };
}
