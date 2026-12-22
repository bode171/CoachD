// Hintergrundbilder für Drills (z. B. ein Drill-Bild aus CoachThem).
// Das Bild liegt einmal im Drill (drill.images), eine Progression verweist nur darauf:
// step.background = { imageId, w, h, opacity }. Importierte Zeichnungen bleiben Bilder.

import { RINK, surfaceView } from './rink.js';
import { uid } from './model.js';

const MAX_SIDE = 2400;
export const IMAGE_TYPES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'heic', 'heif'];
export const isImageFile = (file) => (file.type ?? '').startsWith('image/')
  || IMAGE_TYPES.some((ext) => String(file.name ?? '').toLowerCase().endsWith(`.${ext}`));

/** Bilddatei laden, auf höchstens maxSide px verkleinern, als JPEG auf weißem Grund. */
export async function loadImageFile(file, maxSide = MAX_SIDE) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    g.fillStyle = '#FFFFFF';
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    return { src: canvas.toDataURL('image/jpeg', 0.88), w, h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Bild aus einer PDF ({ width, height, rgba } oder { jpeg }) → wie loadImageFile. */
export async function imageFromPixels(raw) {
  if (!raw) return null;
  if (raw.jpeg) return loadImageFile(new Blob([raw.jpeg], { type: 'image/jpeg' }));
  const src = document.createElement('canvas');
  src.width = raw.width;
  src.height = raw.height;
  src.getContext('2d').putImageData(new ImageData(raw.rgba, raw.width, raw.height), 0, 0);
  const scale = Math.min(1, MAX_SIDE / Math.max(raw.width, raw.height));
  const w = Math.max(1, Math.round(raw.width * scale));
  const h = Math.max(1, Math.round(raw.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#FFFFFF';
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h);
  return { src: canvas.toDataURL('image/jpeg', 0.88), w, h };
}

/** Bild im Drill ablegen und als Hintergrund der Progression setzen. */
export function attachBackground(drill, step, image) {
  const imageId = uid();
  drill.images = { ...(drill.images ?? {}), [imageId]: image.src };
  step.background = { imageId, w: image.w, h: image.h, opacity: 1 };
}

/** Bilder entfernen, auf die keine Progression mehr verweist. */
export function pruneImages(drill) {
  if (!drill.images) return;
  const used = new Set(drill.steps.map((s) => s.background?.imageId).filter(Boolean));
  for (const id of Object.keys(drill.images)) if (!used.has(id)) delete drill.images[id];
  if (!Object.keys(drill.images).length) delete drill.images;
}

/**
 * Hintergrundbild aufrecht in die Fläche einpassen (Modell-Koordinaten).
 * Leere Fläche: ganze Fläche; sonst der sichtbare Ausschnitt.
 */
export function backgroundMarkup(step, images) {
  const bg = step?.background;
  const src = bg ? images?.[bg.imageId] : null;
  if (!src) return '';
  const view = surfaceView(step.surface, step.orientation);
  const [x, y, w, h] = step.surface === 'blank' ? [0, 0, RINK.length, RINK.width] : view.crop;
  const portrait = Boolean(view.transform);
  // Rechteck in Ansichts-Koordinaten (Hochformat ist um 90° gedreht)
  const vw = portrait ? h : w;
  const vh = portrait ? w : h;
  const vx = portrait ? y : x;
  const vy = portrait ? RINK.length - x - w : y;
  const s = Math.min(vw / bg.w, vh / bg.h);
  const dw = bg.w * s;
  const dh = bg.h * s;
  const r = (n) => Math.round(n * 1000) / 1000;
  const img = `<image class="drill-bg" href="${src}" x="${r(vx + (vw - dw) / 2)}" y="${r(vy + (vh - dh) / 2)}" width="${r(dw)}" height="${r(dh)}" `
    + `preserveAspectRatio="none" opacity="${bg.opacity ?? 1}" pointer-events="none"/>`;
  return portrait ? `<g transform="matrix(0 1 -1 0 ${RINK.length} 0)">${img}</g>` : img;
}
