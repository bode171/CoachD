// PDF-Export: Vorschau aller Seiten, Layout umstellen, dann drucken, sichern oder teilen
// (iPad: Teilen-Menü mit Drucken/AirPrint, „In Dateien sichern“, Mail …).

import { brandingFields, mountBranding } from '../branding-form.js';
import { icon } from '../icons.js';
import { canEdit } from '../license.js';
import { canShareFile, isIos, saveFile, shareFile } from '../save-file.js';
import { esc, toast } from '../ui.js';
import * as store from '../store.js';
import { arrangeLayer, mountArrange, savedBoxes, slotBoxes } from './arrange.js';
import { LOGO_SRC, MAX_PER_PAGE, autoPerPage, buildPages } from './layout.js';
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
  const hrefs = new Set(sheets.flatMap((s) => [...s.querySelectorAll('image')].map((i) => i.getAttribute('href'))));
  if (hrefs.has(LOGO_SRC)) try {
    const logo = await logoJpeg();
    images.set(LOGO_SRC, pdf.addJpeg(logo.bytes, logo.width, logo.height));
  } catch (err) {
    console.warn('Logo fehlt im PDF', err);
  }
  // Hintergrundbilder der Drills und eigenes Logo (Data-URLs) als JPEG einbinden
  for (const href of hrefs) {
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

const LAYOUTS = [['auto', 'Automatisch'], ['1', '1 pro Seite'], ['2', '2 pro Seite'], ['3', '3 pro Seite'],
  ['4', '4 pro Seite'], ['6', '6 pro Seite'], ['all', 'Alles auf 1 Seite']];
const LAYOUT_KEY = 'pdfLayout'; // zuletzt gewähltes Layout

/**
 * doc: Inhalt aus planDoc/drillDoc; fileName ohne Endung.
 * allowLayout: Auswahl „… pro Seite“ anbieten (bei Plans).
 * onArrange(boxes | null): „Selbst anordnen“ anbieten; bekommt die Plätze zum Speichern (null = zurückgesetzt).
 * print: über das Drucken-Symbol geöffnet – „Drucken“ ist dann der Haupt-Knopf.
 */
export function openPdfExport({ doc, fileName, allowLayout = false, onArrange = null, onClose = null, print = false, title = print ? 'Drucken' : 'PDF-Export' }) {
  let boxes = allowLayout ? savedBoxes(doc.blocks) : null; // selbst angeordnete Plätze
  const boxHistory = [];
  let layout = boxes ? 'custom' : 'auto';
  const layouts = boxes || (onArrange && doc.blocks.length) ? [...LAYOUTS, ['custom', 'Selbst anordnen']] : LAYOUTS;
  // Auf dem iPad ist „Sichern“ schon das Teilen-Menü
  const canShare = !isIos() && canShareFile(new File([''], 'test.pdf', { type: 'application/pdf' }));

  const overlay = document.createElement('div');
  overlay.className = 'dialog-backdrop pdf-export';
  overlay.innerHTML = `<div class="pdf-export__panel" role="dialog" aria-modal="true" aria-labelledby="pdf-title">
    <header class="pdf-export__bar">
      <div class="pdf-export__titles"><h2 class="pdf-export__title" id="pdf-title">${esc(title)}</h2>
        <div class="pdf-export__info" data-pdf="info"></div></div>
      ${allowLayout ? `<div class="pdf-export__layouts" role="group" aria-label="Layout">${layouts.map(([v, l]) =>
        `<button type="button" class="chip" data-layout="${v}" aria-pressed="${v === layout}">${esc(l)}</button>`).join('')}</div>` : ''}
      <div class="pdf-export__actions">
        <button type="button" class="btn btn--secondary" data-pdf="close">Schließen</button>
        ${canShare ? `<button type="button" class="btn btn--secondary" data-pdf="share">${icon('share', 16)}<span>Teilen …</span></button>` : ''}
        <button type="button" class="btn btn--${print ? 'primary' : 'secondary'}" data-pdf="print">${icon('print', 16)}<span>Drucken …</span></button>
        <button type="button" class="btn btn--${print ? 'secondary' : 'primary'}" data-pdf="save">${icon('pdf', 16)}<span>${isIos() ? 'Sichern / Teilen …' : 'PDF sichern …'}</span></button>
      </div>
    </header>
    ${canEdit() ? `<section class="pdf-export__branding" aria-label="Branding"><h3 class="pdf-export__branding-title">Dein Branding</h3>${brandingFields()}</section>` : ''}
    ${onArrange ? `<section class="pdf-export__arrange" data-pdf="arrange" aria-label="Selbst anordnen" hidden>
      <p>Drill ziehen zum Verschieben, auf einen anderen ziehen zum Tauschen. Ecke unten rechts: Größe ändern.</p>
      <button type="button" class="btn btn--secondary btn--sm" data-arrange-do="undo">${icon('undo', 16)}<span>Rückgängig</span></button>
      <button type="button" class="btn btn--secondary btn--sm" data-arrange-do="reset">Zurücksetzen</button></section>` : ''}
    <div class="pdf-export__pages" data-pdf="pages"></div>
  </div>`;
  const pageStyle = document.createElement('style');
  overlay.prepend(pageStyle);
  document.body.append(overlay);
  const pagesEl = overlay.querySelector('[data-pdf="pages"]');
  const infoEl = overlay.querySelector('[data-pdf="info"]');

  function perPageOf(value) {
    const count = doc.blocks.length;
    return value === 'auto' ? autoPerPage(count) : value === 'all' ? Math.max(1, Math.min(count, MAX_PER_PAGE)) : Number(value);
  }

  function render() {
    const custom = layout === 'custom';
    const editing = custom && Boolean(onArrange);
    const perPage = custom ? 0 : perPageOf(layout);
    const pages = buildPages(doc, perPage, custom ? boxes : null);
    pagesEl.innerHTML = pages.map((p, i) => `<div class="pdf-sheet${p.width > p.height ? ' is-landscape' : ''}">${p.svg}${editing ? arrangeLayer(p, i, boxes, doc.blocks) : ''}</div>`).join('')
      + (editing ? `<div class="arrange-new" data-page="${pages.length}">Hierher ziehen für eine neue Seite</div>` : '');
    if (onArrange) {
      overlay.querySelector('[data-pdf="arrange"]').hidden = !custom;
      overlay.querySelector('[data-arrange-do="undo"]').disabled = !boxHistory.length;
    }
    const landscape = pages.filter((p) => p.width > p.height).length;
    pageStyle.textContent = `@page { size: A4 ${landscape === pages.length ? 'landscape' : 'portrait'}; margin: 0; }`;
    overlay.classList.toggle('is-print-mixed', landscape > 0 && landscape < pages.length);
    const auto = layout === 'auto' && allowLayout ? ` (${perPage} pro Seite)` : '';
    infoEl.textContent = `DIN A4 · ${pages.length} ${pages.length === 1 ? 'Seite' : 'Seiten'}${auto}`;
  }

  let layoutChosen = false;
  function setLayout(value) {
    layoutChosen = true;
    // Beim ersten Mal geht es von dem aus, was gerade zu sehen ist
    if (value === 'custom' && !boxes) boxes = slotBoxes(doc.blocks.map((b) => b.id), perPageOf(layout));
    layout = value;
    for (const c of overlay.querySelectorAll('[data-layout]')) c.setAttribute('aria-pressed', String(c.dataset.layout === value));
    render();
  }

  let brandTimer = null;
  /** Ausstehende Branding-Änderung sofort zeichnen, Scroll-Position behalten. */
  function refresh() {
    clearTimeout(brandTimer);
    brandTimer = null;
    const top = pagesEl.scrollTop;
    render();
    pagesEl.scrollTop = top;
  }

  function setBoxes(next, focusId = null) {
    boxes = next;
    onArrange(next);
    refresh();
    if (focusId) pagesEl.querySelector(`[data-arrange="${CSS.escape(focusId)}"]`)?.focus({ preventScroll: true });
  }
  if (onArrange) {
    mountArrange(pagesEl, { getBoxes: () => boxes, onChange: (next, id) => { boxHistory.push(boxes); setBoxes(next, id); } });
  }

  let busy = false;
  const pdfName = `${safeName(fileName)}.pdf`;
  async function makeFile() {
    const sheets = [...pagesEl.querySelectorAll('svg.pdf-page')];
    const blob = await pagesToPdf(sheets, doc.title);
    return new File([blob], pdfName, { type: 'application/pdf' });
  }
  async function run(kind) {
    if (busy) return;
    busy = true;
    if (brandTimer) refresh();
    overlay.classList.add('is-busy');
    try {
      if (kind === 'print') await printPages();
      else if (kind === 'share') await shareFile(await makeFile());
      else await saveFile(pdfName, makeFile, { kind: 'pdf', description: 'PDF', accept: { 'application/pdf': ['.pdf'] } });
    } catch (err) {
      console.error(err);
      toast(kind === 'print' ? 'Drucken ist nicht möglich.' : 'Das PDF konnte nicht gesichert werden.');
    } finally {
      busy = false;
      overlay.classList.remove('is-busy');
    }
  }

  /** Windows: Druckfenster mit genau diesen Seiten. iPad: Teilen-Menü, dort „Drucken“ (AirPrint). */
  async function printPages() {
    if (isIos()) { await shareFile(await makeFile()); return; }
    await Promise.all([...pagesEl.querySelectorAll('image')].map(async (el) => {
      const img = new Image();
      img.src = el.getAttribute('href');
      await img.decode().catch(() => {});
    }));
    window.print();
  }

  const close = () => {
    clearTimeout(brandTimer);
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
      setLayout(chip.dataset.layout);
      if (layout === 'custom') return; // die Anordnung gehört zum Plan, nicht zur Voreinstellung
      store.meta.set(LAYOUT_KEY, layout).catch(console.error);
      return;
    }
    const arrange = event.target.closest('[data-arrange-do]')?.dataset.arrangeDo;
    if (arrange === 'undo' && boxHistory.length) setBoxes(boxHistory.pop());
    if (arrange === 'reset') {
      boxHistory.length = 0;
      boxes = null;
      onArrange(null);
      setLayout('auto');
    }
    const btn = event.target.closest('button[data-pdf]');
    if (!btn) return;
    if (btn.dataset.pdf === 'close') close();
    else run(btn.dataset.pdf);
  });

  render();
  if (allowLayout && layout !== 'custom') {
    store.meta.get(LAYOUT_KEY).then((saved) => {
      if (!layoutChosen && overlay.isConnected && saved !== layout && LAYOUTS.some(([v]) => v === saved)) setLayout(saved);
    }).catch(console.error);
  }
  if (canEdit()) {
    // Beim Tippen erst nach einer kurzen Pause neu zeichnen (lange Pläne)
    let first = true;
    mountBranding(overlay, () => {
      if (first) { first = false; return; }
      clearTimeout(brandTimer);
      brandTimer = setTimeout(refresh, 150);
    });
  }
  overlay.querySelector(`[data-pdf="${print ? 'print' : 'save'}"]`).focus();
  return { close, overlay };
}
