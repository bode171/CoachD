// Eisfläche nach IIHF (60 × 30 m) und die Ausschnitte für die einzelnen Flächen.

import { f } from './geometry.js';

export const RINK = {
  length: 60,
  width: 30,
  corner: 8.5,
  goalLine: 4,
  blueLine: 22.86,     // Abstand von der Bande
  circleR: 4.5,
  spotX: 10,           // Bullypunkte im Drittel: 6 m vor der Torlinie
  spotY: [8, 22],      // 7 m seitlich der Mitte
  neutralSpotX: 24.36, // 1,5 m hinter der blauen Linie
};

const COLORS = {
  ice: '#FFFFFF',
  boards: '#2C2C30',
  red: '#D6303A',
  blue: '#2F63C4',
  crease: '#DCEBFF',
};

// Ausschnitt je Fläche: [x, y, Breite, Höhe] in Eis-Koordinaten (mit etwas Rand)
const CROPS = {
  full: [-1, -1, 62, 32],
  half: [29, -1, 32, 32],
  offensive: [36, -1, 25, 32],
  defensive: [-1, -1, 25, 32],
  neutral: [19, -1, 22, 32],
  corner: [43, 14, 18, 17],
  blank: [-1, -1, 62, 32],
  // Goalie (rechtes Tor)
  crease: [43, 4, 18, 22],     // Torraum + Slot
  netfront: [49.5, 8.5, 11.5, 13],
  hybrid: [45, -1, 16, 32],    // Torlinie bis Bullykreise, ganze Breite (Post Play, Wraparounds)
  // Tor-Frontansicht: eigenes Koordinatensystem, Eis bei y = 0, Pfosten bei x = ±0,915, Latte bei y = −1,22
  goalfront: [-1.6, -1.6, 3.2, 2.0],
};

const FRONT_SCALE = 0.16;

/**
 * Ansicht einer Fläche.
 * s = Symbolgröße: in Zonen-Ansichten werden Spieler/Linien in Metern kleiner,
 * damit sie auf dem Bildschirm etwa gleich groß bleiben.
 * Hochformat: Eis um 90° gedreht, das Angriffsdrittel liegt oben.
 */
export function surfaceView(surface, orientation) {
  const crop = CROPS[surface] ?? CROPS.full;
  const [x, y, w, h] = crop;
  if (surface === 'goalfront') {
    return { crop, s: FRONT_SCALE, viewRot: 0, viewBox: [x, y, w, h], transform: '', fixedOrientation: true };
  }
  const s = Math.min(1, Math.max(0.5, Math.max(w, h) / 62));
  if (orientation === 'portrait') {
    return { crop, s, viewRot: -90, viewBox: [y, RINK.length - x - w, h, w], transform: `matrix(0 -1 1 0 0 ${RINK.length})` };
  }
  return { crop, s, viewRot: 0, viewBox: [x, y, w, h], transform: '' };
}

export const gridStep = (s) => (s >= 0.8 ? 1 : s >= 0.4 ? 0.5 : 0.1);

/** Tor von vorne, wie der Schütze es sieht – für Schussziele. */
function goalFrontMarkup(idSuffix) {
  const meshId = `mesh-${idSuffix}`;
  return `<defs><pattern id="${meshId}" patternUnits="userSpaceOnUse" width="0.08" height="0.08">`
    + `<path d="M0 0L0.08 0.08M0.08 0L0 0.08" stroke="#B9BEC7" stroke-width="0.006"/></pattern></defs>`
    + `<rect x="-1.6" y="-1.6" width="3.2" height="2" fill="${COLORS.ice}"/>`
    + `<rect x="-1.6" y="0" width="3.2" height="0.4" fill="#F2F7FD"/>`
    + `<path d="M-1.45 0H1.45Q1.25 0.3 0 0.32Q-1.25 0.3 -1.45 0Z" fill="${COLORS.crease}" stroke="${COLORS.red}" stroke-width="0.012"/>`
    + `<line x1="-1.6" y1="0" x2="1.6" y2="0" stroke="#C7CCD4" stroke-width="0.012"/>`
    // Netz hinten (etwas kleiner = weiter weg) und Seitennetze
    + `<path d="M-0.915 -1.22L-0.78 -1.02V-0.02H0.78V-1.02L0.915 -1.22Z" fill="url(#${meshId})"/>`
    + `<path d="M-0.78 -1.02H0.78M-0.78 -0.02L-0.915 0M0.78 -0.02L0.915 0" stroke="#B9BEC7" stroke-width="0.01" fill="none"/>`
    // Hilfslinie hoch/tief
    + `<line x1="-0.88" y1="-0.61" x2="0.88" y2="-0.61" stroke="#8E8E93" stroke-width="0.008" stroke-dasharray="0.04 0.04"/>`
    // Pfosten und Latte
    + `<path d="M-0.915 0V-1.22H0.915V0" fill="none" stroke="${COLORS.red}" stroke-width="0.06" stroke-linejoin="round"/>`;
}

export function gridMarkup(view, id = 'grid') {
  const g = gridStep(view.s);
  const [x, y, w, h] = view.crop;
  return `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" x="${-g / 2}" y="${-g / 2}" width="${g}" height="${g}">`
       + `<circle cx="${g / 2}" cy="${g / 2}" r="${f(0.07 * view.s)}" fill="#8E8E93" fill-opacity="0.6"/></pattern></defs>`
       + `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id})" pointer-events="none"/>`;
}

// Tor von oben (1,83 m breit, 1,12 m tief): Öffnung zeigt nach +x, Pfosten auf x = 0.
// Das Netz hat hinten zwei runde Bögen mit einer leichten Delle in der Mitte.
const GOAL_OUTLINE = [
  ['M', 0, -0.915],
  ['C', -0.3, -0.97, -0.95, -0.98, -1.06, -0.55],
  ['C', -1.12, -0.3, -1.02, -0.1, -0.93, 0],
  ['C', -1.02, 0.1, -1.12, 0.3, -1.06, 0.55],
  ['C', -0.95, 0.98, -0.3, 0.97, 0, 0.915],
];

/** Tor von oben. scale 1 = Normalgröße, Mini-Tor z. B. 0.55. */
export function goalShape(strokeWidth = 0.12, scale = 1) {
  const d = GOAL_OUTLINE.map(([cmd, ...nums]) => cmd + nums.map((n) => f(n * scale)).join(' ')).join('');
  const post = f(0.915 * scale);
  const sw = f(strokeWidth);
  return `<path d="${d}" fill="rgba(214,48,58,0.08)" stroke="${COLORS.red}" stroke-width="${sw}" stroke-linejoin="round"/>`
       + `<line x1="0" y1="${-post}" x2="0" y2="${post}" stroke="${COLORS.red}" stroke-width="${f(strokeWidth * 0.5)}"/>`
       + `<circle cx="0" cy="${-post}" r="${f(strokeWidth * 0.75)}" fill="${COLORS.red}"/>`
       + `<circle cx="0" cy="${post}" r="${f(strokeWidth * 0.75)}" fill="${COLORS.red}"/>`;
}

function endZone() {
  const { goalLine } = RINK;
  const r = 1.83;
  const side = 1.22;
  const straight = goalLine + 1.37;
  return [
    // Trapez hinter dem Tor
    `<path d="M${goalLine} ${15 - 3.35}L0 ${15 - 4.27}M${goalLine} ${15 + 3.35}L0 ${15 + 4.27}" stroke="${COLORS.red}" stroke-width="0.06" fill="none"/>`,
    // Torlinie
    `<line x1="${goalLine}" y1="0" x2="${goalLine}" y2="30" stroke="${COLORS.red}" stroke-width="0.08"/>`,
    // Torraum (Crease)
    `<path d="M${goalLine} ${15 - side}L${straight} ${15 - side}A${r} ${r} 0 0 1 ${straight} ${15 + side}L${goalLine} ${15 + side}Z" `
      + `fill="${COLORS.crease}" stroke="${COLORS.red}" stroke-width="0.06"/>`,
    `<g transform="translate(${goalLine} 15)">${goalShape()}</g>`,
  ].join('');
}

function faceoffCircle(cx, cy) {
  const { circleR: r } = RINK;
  const hy = Math.sqrt(r * r - 0.9 * 0.9);
  const hashes = [-0.9, 0.9].map((dx) =>
    `M${f(cx + dx)} ${f(cy - hy)}V${f(cy - hy - 0.6)}M${f(cx + dx)} ${f(cy + hy)}V${f(cy + hy + 0.6)}`).join('');
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${COLORS.red}" stroke-width="0.08"/>`
       + `<path d="${hashes}" stroke="${COLORS.red}" stroke-width="0.08" fill="none"/>`
       + `<circle cx="${cx}" cy="${cy}" r="0.3" fill="${COLORS.red}"/>`;
}

/** Markierungen der Eisfläche in Eis-Koordinaten. idSuffix macht die clipPath-ID eindeutig. */
export function rinkMarkup(surface, idSuffix = 'r') {
  const { length: L, width: W, corner, blueLine, spotX, spotY, neutralSpotX } = RINK;
  if (surface === 'goalfront') return goalFrontMarkup(idSuffix);
  if (surface === 'blank') {
    return `<rect x="0" y="0" width="${L}" height="${W}" rx="1.2" fill="${COLORS.ice}" stroke="#D2D2D7" stroke-width="0.12"/>`;
  }
  const clipId = `rink-clip-${idSuffix}`;
  const markings = [
    // blaue Linien und rote Mittellinie
    `<rect x="${blueLine - 0.15}" y="0" width="0.3" height="${W}" fill="${COLORS.blue}"/>`,
    `<rect x="${L - blueLine - 0.15}" y="0" width="0.3" height="${W}" fill="${COLORS.blue}"/>`,
    `<rect x="${L / 2 - 0.15}" y="0" width="0.3" height="${W}" fill="${COLORS.red}"/>`,
    // Mittelkreis
    `<circle cx="${L / 2}" cy="${W / 2}" r="${RINK.circleR}" fill="none" stroke="${COLORS.blue}" stroke-width="0.08"/>`,
    `<circle cx="${L / 2}" cy="${W / 2}" r="0.15" fill="${COLORS.blue}"/>`,
    // Bullykreise in den Dritteln
    ...spotY.flatMap((y) => [faceoffCircle(spotX, y), faceoffCircle(L - spotX, y)]),
    // Bullypunkte im Mitteldrittel
    ...spotY.flatMap((y) => [neutralSpotX, L - neutralSpotX].map((x) =>
      `<circle cx="${x}" cy="${y}" r="0.3" fill="${COLORS.red}"/>`)),
    // Torräume, Tore, Torlinien (rechte Seite gespiegelt)
    endZone(),
    `<g transform="translate(${L} 0) scale(-1 1)">${endZone()}</g>`,
  ].join('');

  return `<defs><clipPath id="${clipId}"><rect x="0" y="0" width="${L}" height="${W}" rx="${corner}"/></clipPath></defs>`
       + `<rect x="0" y="0" width="${L}" height="${W}" rx="${corner}" fill="${COLORS.ice}"/>`
       + `<g clip-path="url(#${clipId})">${markings}</g>`
       + `<rect x="0" y="0" width="${L}" height="${W}" rx="${corner}" fill="none" stroke="${COLORS.boards}" stroke-width="0.3"/>`;
}
