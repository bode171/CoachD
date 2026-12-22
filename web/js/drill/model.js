// Datenmodell eines Drills. Dasselbe Format landet später in den .drill-Dateien.
//
// Koordinaten in Metern auf einer IIHF-Eisfläche: x = Länge 0…60, y = Breite 0…30.
// „Hoch“/„Quer“ ändert nur die Ansicht, nie die gespeicherten Koordinaten.

export const SCHEMA = 2; // 2: Tags und Teams als IDs

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const SURFACES = [
  { id: 'full', label: 'Full Ice', group: 'full' },
  { id: 'half', label: 'Half Ice', group: 'half' },
  { id: 'offensive', label: 'Offensive Zone', group: 'zone' },
  { id: 'defensive', label: 'Defensive Zone', group: 'zone' },
  { id: 'neutral', label: 'Neutral Zone', group: 'zone' },
  { id: 'corner', label: 'Ecke', group: 'zone' },
  { id: 'blank', label: 'Leere Fläche', group: 'blank' },
  { id: 'crease', label: 'Crease-Zoom', group: 'goalie' },
  { id: 'netfront', label: 'Net Front', group: 'goalie' },
  { id: 'hybrid', label: 'Hybrid', group: 'goalie' },
  { id: 'goalfront', label: 'Tor-Frontansicht', group: 'goalie' },
];

export const isGoalieSurface = (id) => SURFACES.find((s) => s.id === id)?.group === 'goalie';

export const PLAYERS = [
  // Dreier-Reihen im Werkzeug-Feld
  { role: 'F', label: 'Forward (ohne Nummer)' },
  { role: 'D', label: 'Defense (ohne Nummer)' },
  { role: 'G', label: 'Goalie' },
  { role: 'F1', label: 'Forward 1' },
  { role: 'F2', label: 'Forward 2' },
  { role: 'F3', label: 'Forward 3' },
  { role: 'D1', label: 'Defense 1' },
  { role: 'D2', label: 'Defense 2' },
  { role: 'C', label: 'Coach' },
  { role: 'X', label: 'Gegner X' },
  { role: 'O', label: 'Partner O' },
];

export const OBJECTS = [
  { type: 'puck', label: 'Puck' },
  { type: 'pucks', label: 'Puck-Haufen' },
  { type: 'cone', label: 'Hütchen' },
  { type: 'goal', label: 'Tor' },
  { type: 'minigoal', label: 'Mini-Tor' },
  { type: 'miniboard', label: 'Mini-Bande' },
  { type: 'tire', label: 'Reifen' },
  { type: 'hurdle', label: 'Hindernis' },
];

/** Textfeld-Größen (Höhe der Schrift in Symbol-Einheiten, ca. Meter auf der ganzen Eisfläche). */
export const TEXT_SIZES = [
  { id: 1, label: 'Klein', h: 0.8 },
  { id: 2, label: 'Normal', h: 1.05 },
  { id: 3, label: 'Mittel', h: 1.4 },
  { id: 4, label: 'Groß', h: 1.9, bold: true },
  { id: 5, label: 'Überschrift', h: 2.6, bold: true },
];
export const DEFAULT_TEXT_SIZE = 3;

export const LINE_STYLES = [
  { id: 'skate', label: 'Skating', group: 'team' },
  { id: 'puck', label: 'Skating mit Puck', group: 'team' },
  { id: 'pass', label: 'Pass', group: 'team' },
  { id: 'shot', label: 'Shot', group: 'team' },
  { id: 'backward', label: 'Backwards', group: 'team' },
  { id: 'backpuck', label: 'Backwards mit Puck', group: 'team' },
  { id: 'stop', label: 'Stop', group: 'team' },
  { id: 'lateral', label: 'Lateral', group: 'team' },
  { id: 'tpush', label: 'T-Push', group: 'goalie' },
  { id: 'shuffle', label: 'Shuffle', group: 'goalie' },
  { id: 'bfslide', label: 'Butterfly Slide', group: 'goalie' },
  { id: 'backside', label: 'Backside Push', group: 'goalie' },
  { id: 'kneeshuffle', label: 'Knee Shuffle', group: 'goalie' },
  { id: 'recovery', label: 'Recovery', group: 'goalie' },
];

export const GOALIE_LINE_COLOR = '#1F8A70';

// Goalie-Positionen: kurzes Kürzel im Symbol, voller Name im Tooltip
export const GOALIE_POSITIONS = [
  { kind: 'stance', short: 'ST', label: 'Stance' },
  { kind: 'butterfly', short: 'BF', label: 'Butterfly' },
  { kind: 'halfbutterfly', short: '½B', label: '1/2 Butterfly' },
  { kind: 'rvh', short: 'RVH', label: 'RVH' },
  { kind: 'vh', short: 'VH', label: 'VH' },
  { kind: 'setpoint', short: 'SP', label: 'Set Point' },
  { kind: 'tracking', short: 'TR', label: 'Tracking/Vision' },
  { kind: 'r180', short: '180', label: '180' },
  { kind: 'r360', short: '360', label: '360' },
];

export const SHOT_MARKERS = [
  { kind: 'rebound', short: 'R', label: 'Rebound' },
  { kind: 'screen', short: 'S', label: 'Screen' },
  { kind: 'tip', short: 'T', label: 'Tip' },
];

export const SHOT_TARGETS = [
  { kind: 'gh', short: 'GH', label: 'Glove high' },
  { kind: 'gl', short: 'GL', label: 'Glove low' },
  { kind: 'bh', short: 'BH', label: 'Blocker high' },
  { kind: 'bl', short: 'BL', label: 'Blocker low' },
  { kind: 'fh', short: '5H', label: '5-Hole' },
  { kind: 'ss', short: 'SS', label: 'Short Side' },
  { kind: 'fs', short: 'FS', label: 'Far Side' },
];

export const GOALIE_FOCUS = [
  'Skating', 'Positioning', 'Rebound Control', 'Tracking', 'Post Play', 'Butterfly', 'Recovery', 'Puckhandling',
];

export const defaultGoalie = () => ({ focus: [], shots: null, work: null, rest: null });

export const LINE_COLORS = [
  { id: '#1D1D1F', label: 'Schwarz' },
  { id: '#0A64D6', label: 'Blau' },
  { id: '#D70015', label: 'Rot' },
  { id: '#1F8A70', label: 'Grün' },
];

/** Grundfarben der Spieler-Symbole (erster Buchstabe der Rolle); obj.color geht vor. */
export const PLAYER_COLORS = { F: '#0A64D6', D: '#003E92', G: '#1F8A70', C: '#1D1D1F', X: '#D70015', O: '#E07A00' };

/** Mini-Bande: eine Länge am Stück (m) und größte ziehbare Länge (Diagonale der Eisfläche). */
export const BOARD_PIECE = 2.5;
export const BOARD_MAX = 67.5;

export const AGE_GROUPS = ['U9', 'U11', 'U13', 'U15', 'U17', 'U20', 'Senioren', 'Alle'];

export function newStep(copyFrom) {
  if (copyFrom) return { ...structuredClone(copyFrom), id: uid() };
  return { id: uid(), surface: 'full', orientation: 'landscape', objects: [] };
}

export function newDrill() {
  const now = new Date().toISOString();
  return {
    id: uid(),
    schema: SCHEMA,
    name: 'Neuer Drill',
    description: '',
    coachingPoints: '',
    duration: 10,
    ageGroup: '',
    tags: [],
    teams: [],
    goalie: defaultGoalie(),
    steps: [newStep()],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * type: player | goalie | shooter | marker | target | puck | pucks | cone | goal | minigoal | miniboard
 *       | tire | hurdle | line
 * kind: Rolle (F1 …), Goalie-Position, Marker-/Ziel-Art, Schützen-Nummer bzw. Linienart
 */
export function newObject(type, kind, x = 0, y = 0) {
  const obj = { id: uid(), type };
  if (type === 'line') {
    obj.style = kind;
    obj.color = LINE_STYLES.find((l) => l.id === kind)?.group === 'goalie' ? GOALIE_LINE_COLOR : '#1D1D1F';
    obj.points = [];
    return obj;
  }
  obj.x = x;
  obj.y = y;
  obj.rot = 0;
  if (type === 'text') {
    obj.text = kind ?? 'Text';
    obj.size = DEFAULT_TEXT_SIZE;
    obj.box = false;
    obj.color = '#1D1D1F';
  }
  if (type === 'player') obj.role = kind;
  if (type === 'goalie' || type === 'marker' || type === 'target') obj.kind = kind;
  if (type === 'shooter') obj.n = kind ?? 1;
  if (type === 'miniboard') obj.len = BOARD_PIECE;
  return obj;
}

/** Ältere Drills um neue Felder ergänzen. */
export function upgradeDrill(drill) {
  drill.goalie ??= defaultGoalie();
  drill.tags ??= [];
  drill.teams ??= [];
  return drill;
}

/** Schüsse eines Drills: höchste Zahl aus Shot-Linien bzw. Schützen in einem Schritt. */
export function countShots(drill) {
  return Math.max(0, ...drill.steps.map((step) => Math.max(
    step.objects.filter((o) => o.type === 'line' && o.style === 'shot').length,
    step.objects.filter((o) => o.type === 'shooter').length,
  )));
}

/** Name der Fläche; mit step: leere Fläche mit Hintergrundbild heißt „Bild“. */
export function surfaceLabel(id, step) {
  if (id === 'blank' && step?.background) return 'Bild';
  return SURFACES.find((s) => s.id === id)?.label ?? id;
}
