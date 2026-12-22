// Drill-Editor: Eisfläche wählen, Spieler/Objekte setzen, Linien zeichnen.
// Bedienung einheitlich über Pointer Events: Maus (Windows), Finger und Apple Pencil (iPad).

import { icon } from '../icons.js';
import * as store from '../store.js';
import * as tax from '../taxonomy.js';
import { confirmDialog, esc, formDialog, toast } from '../ui.js';
import { createDocSession } from '../doc-session.js';
import { openPdfExport } from '../pdf/export.js';
import { drillDoc } from '../pdf/layout.js';
import { shareDrill } from '../exchange.js';
import { attachBackground, backgroundMarkup, loadImageFile, pruneImages } from './background.js';
import { dist, f, polylineLength, sampleCurve, simplify } from './geometry.js';
import {
  AGE_GROUPS, BOARD_MAX, BOARD_PIECE, GOALIE_FOCUS, GOALIE_LINE_COLOR, GOALIE_POSITIONS, LINE_COLORS, LINE_STYLES, OBJECTS, PLAYERS, PLAYER_COLORS, SHOT_MARKERS, SHOT_TARGETS,
  SURFACES, TEXT_SIZES, countShots, isGoalieSurface, newObject, newStep, surfaceLabel, uid, upgradeDrill,
} from './model.js';
import {
  ROTATABLE, boardEnds, handleOffset, isStroke, lineMarkup, objectLabel, objectMarkup, objectRadius, objectsMarkup, selectionMarkup, textBox,
} from './render.js';
import {
  CONVERT_STYLES, convertButtons, inkMarkup, inkToLinePoints, suggestStyle,
} from './ink.js';
import { RINK, gridMarkup, gridStep, rinkMarkup, surfaceView } from './rink.js';

const HISTORY_LIMIT = 100;
const HOLD_MS = 500; // so lange stillhalten, dann wird der Strich gerade
const HOLD_PX = 8; // Zittern, das noch als Stillhalten gilt
const PALM_GUARD_MS = 1500; // Finger-Eingaben kurz nach dem Pencil ignorieren (Handballen)
const coarsePointer = () => window.matchMedia('(pointer: coarse)').matches;

const HINTS = {
  select: 'Antippen zum Auswählen, ziehen zum Verschieben. Mit dem Pencil zeichnest du direkt frei, zwei Finger zoomen.',
  ink: 'Freihand zeichnen – mit dem Pencil folgt die Strichstärke dem Druck. Am Ende kurz stillhalten: Der Strich wird gerade.',
  player: 'Auf die Eisfläche tippen, um den Spieler zu setzen – gleich weiterziehen zum Platzieren.',
  object: 'Auf die Eisfläche tippen, um das Objekt zu setzen.',
  board: 'Mini-Banden von A nach B ziehen – so lang du willst. Tippen setzt ein einzelnes Teil.',
  goalie: 'Goalie-Position setzen. Die Spitze zeigt die Blickrichtung – am runden Griff drehen.',
  shooter: 'Schützen setzen – sie werden automatisch durchnummeriert (Schussreihenfolge).',
  marker: 'Marker für Rebound, Screen oder Tip setzen.',
  target: 'Schussziel setzen – am besten in der Tor-Frontansicht.',
  line: 'Linie mit Maus, Finger oder Pencil ziehen. Kurz stillhalten macht sie ganz gerade.',
  text: 'Auf die Eisfläche tippen, um ein Textfeld zu setzen. Doppelt antippen zum Bearbeiten.',
};

// Werkzeug-Arten, die beim Antippen ein Objekt setzen
const PLACE_TOOLS = new Set(['player', 'object', 'goalie', 'shooter', 'marker', 'target', 'text']);

export function editorSkeleton() {
  return '<div class="editor-host" data-editor><p class="editor-loading">Drill wird geladen …</p></div>';
}

// ── Bausteine des Layouts ───────────────────────────────────────────────

const iconButton = (name, title, action, extraClass = '') =>
  `<button type="button" class="icon-btn ${extraClass}" data-ed="${action}" title="${esc(title)}" aria-label="${esc(title)}">${icon(name, 20)}</button>`;

const TOOL_CTX = { s: 1, viewRot: 0 };

function symbolPreview(obj) {
  return `<svg class="tool__svg" viewBox="-1.5 -1.5 3 3" aria-hidden="true">${objectMarkup({ ...obj, id: 'tool' }, TOOL_CTX)}</svg>`;
}

function linePreview(style, color = '#1D1D1F') {
  const obj = { id: 'tool', type: 'line', style, color, points: [[0.35, 0], [4.65, 0]] };
  return `<svg class="tool__svg tool__svg--line" viewBox="0 -1 5 2" aria-hidden="true">${lineMarkup(obj, { s: 0.8, viewRot: 0 })}</svg>`;
}

const symbolTool = (tool, title, obj) =>
  `<button type="button" class="tool" data-tool="${tool}" title="${esc(title)}" aria-label="${esc(title)}">${symbolPreview(obj)}</button>`;

const lineTools = (group) => LINE_STYLES.filter((l) => l.group === group).map((l) =>
  `<button type="button" class="tool tool--row" data-tool="line:${l.id}">${linePreview(l.id)}<span>${esc(l.label)}</span></button>`).join('');

function toolsHtml() {
  const players = PLAYERS.map((p) => symbolTool(`player:${p.role}`, p.label, newObject('player', p.role))).join('');
  const objects = OBJECTS.map((o) => symbolTool(`object:${o.type}`, o.label, newObject(o.type))).join('');
  const positions = GOALIE_POSITIONS.map((g) => symbolTool(`goalie:${g.kind}`, g.label, newObject('goalie', g.kind))).join('');
  const shots = symbolTool('shooter', 'Schütze (nummeriert)', newObject('shooter', 1))
    + SHOT_MARKERS.map((m) => symbolTool(`marker:${m.kind}`, m.label, newObject('marker', m.kind))).join('');
  const targets = SHOT_TARGETS.map((t) => symbolTool(`target:${t.kind}`, t.label, newObject('target', t.kind))).join('');

  return `<button type="button" class="tool tool--row tool--select" data-tool="select">${icon('cursor', 20)}<span>Auswahl</span></button>`
    + `<button type="button" class="tool tool--row tool--select" data-tool="ink" title="Freihand (P)">${icon('pencil', 20)}<span>Freihand</span></button>`
    + `<button type="button" class="tool tool--row tool--select" data-tool="text" title="Textfeld (T)">${icon('text', 20)}<span>Text</span></button>`
    + `<div class="tools__colors" data-slot="tool-colors" role="group" aria-label="Farbe"></div>`
    + `<div class="segmented segmented--block" role="group" aria-label="Werkzeuge">`
    + `<button type="button" data-ed="palette" data-value="team">Team</button>`
    + `<button type="button" data-ed="palette" data-value="goalie">Goalie</button></div>`
    + `<div class="palette" data-palette="team">`
    + `<h3 class="tools__title">Spieler</h3><div class="tools__grid">${players}</div>`
    + `<h3 class="tools__title">Objekte</h3><div class="tools__grid">${objects}</div>`
    + `<h3 class="tools__title">Linien</h3><div class="tools__list">${lineTools('team')}</div></div>`
    + `<div class="palette" data-palette="goalie">`
    + `<h3 class="tools__title">Positionen</h3><div class="tools__grid">${positions}</div>`
    + `<h3 class="tools__title">Schuss-Ablauf</h3><div class="tools__grid">${shots}</div>`
    + `<h3 class="tools__title">Schussziele</h3><div class="tools__grid">${targets}</div>`
    + `<h3 class="tools__title">Goalie-Linien</h3><div class="tools__list">${lineTools('goalie')}</div></div>`;
}

function goalieFieldsHtml(drill) {
  const g = drill.goalie;
  const focus = GOALIE_FOCUS.map((name) =>
    `<button type="button" class="chip" data-ed="focus" data-value="${esc(name)}" aria-pressed="${g.focus.includes(name)}">${esc(name)}</button>`).join('');
  return `<div class="field"><span class="field__label">Fokus</span><div class="chips chips--wrap">${focus}</div></div>`
    + field('Anzahl Schüsse', `<input class="input" type="number" min="0" max="500" inputmode="numeric" data-goalie="shots" value="${esc(g.shots ?? '')}" placeholder="automatisch">`)
    + `<div class="field-row">`
    + field('Belastung (Sek.)', `<input class="input" type="number" min="0" max="600" inputmode="numeric" data-goalie="work" value="${esc(g.work ?? '')}">`)
    + field('Pause (Sek.)', `<input class="input" type="number" min="0" max="600" inputmode="numeric" data-goalie="rest" value="${esc(g.rest ?? '')}">`)
    + `</div><p class="field__hint" data-slot="shots-hint"></p>`;
}

const swatchesHtml = (action, current, disabled = false) => LINE_COLORS.map((c) =>
  `<button type="button" class="swatch" style="background:${c.id}" data-ed="${action}" data-value="${c.id}" aria-pressed="${current === c.id}" `
  + `title="${esc(c.label)}" aria-label="${esc(c.label)}"${disabled ? ' disabled' : ''}></button>`).join('');

/** Farb-Gruppe eines Elements oder Werkzeugs: F, D, X … einzeln; Linien, Freihand und Text zusammen. */
function colorKey(kind, arg) {
  if (kind === 'player') return arg[0];
  if (kind === 'line') return LINE_STYLES.find((l) => l.id === arg)?.group === 'goalie' ? 'goalie-line' : 'pen';
  return kind === 'ink' || kind === 'text' ? 'pen' : null;
}
const objColorKey = (obj) => colorKey(obj.type, obj.role ?? obj.style);
const defaultColor = (key) => PLAYER_COLORS[key] ?? (key === 'goalie-line' ? GOALIE_LINE_COLOR : '#1D1D1F');

const field = (label, control, extraClass = '') =>
  `<label class="field ${extraClass}"><span class="field__label">${esc(label)}</span>${control}</label>`;

function drillFieldsHtml(drill) {
  const ages = ['<option value="">–</option>', ...AGE_GROUPS.map((a) =>
    `<option value="${esc(a)}"${drill.ageGroup === a ? ' selected' : ''}>${esc(a)}</option>`)].join('');
  return field('Name', `<input class="input" data-field="name" value="${esc(drill.name)}" autocomplete="off">`)
    + `<div class="field-row">`
    + field('Dauer (Min.)', `<input class="input" type="number" min="1" max="180" inputmode="numeric" data-field="duration" value="${esc(drill.duration ?? '')}">`)
    + field('Altersklasse', `<select class="input" data-field="ageGroup">${ages}</select>`)
    + `</div>`
    + `<div class="field"><span class="field__label">Tags</span><div class="tag-picker" data-slot="tag-picker"></div></div>`
    + `<div class="field"><span class="field__label">Teams</span><div data-slot="team-picker"></div></div>`
    + field('Beschreibung', `<textarea class="input textarea" rows="4" data-field="description">${esc(drill.description)}</textarea>`)
    + field('Coaching Points', `<textarea class="input textarea" rows="4" data-field="coachingPoints" placeholder="Ein Punkt pro Zeile">${esc(drill.coachingPoints)}</textarea>`);
}

/** Vorschaubild einer Fläche für den Flächen-Reiter (immer quer). */
function surfaceThumb(id) {
  const view = surfaceView(id, 'landscape');
  const [x, y, w, h] = view.crop;
  const clip = `pick-clip-${id}`;
  return `<svg class="surface-tile__img" viewBox="${view.viewBox.map(f).join(' ')}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">`
       + `<defs><clipPath id="${clip}"><rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}"/></clipPath></defs>`
       + `<g clip-path="url(#${clip})">${rinkMarkup(id, `pick-${id}`)}</g></svg>`;
}

function surfaceMenuHtml() {
  const tiles = (list) => list.map((s) =>
    `<button type="button" class="surface-tile" data-ed="surface" data-value="${s.id}" role="menuitemradio">`
    + `<span class="surface-tile__frame">${surfaceThumb(s.id)}</span><span class="surface-tile__label">${esc(s.label)}</span></button>`).join('');
  return `<div class="surface-menu" data-slot="surface-menu" role="menu" aria-label="Eisfläche wählen" hidden>`
    + `<h3 class="surface-menu__title">Eisfläche</h3><div class="surface-menu__grid">${tiles(SURFACES.filter((s) => s.group !== 'goalie'))}</div>`
    + `<h3 class="surface-menu__title">Goalie</h3><div class="surface-menu__grid">${tiles(SURFACES.filter((s) => s.group === 'goalie'))}</div></div>`;
}

function layoutHtml(drill) {
  return `<div class="editor">
    <header class="editor__top">
      <button type="button" class="btn btn--ghost editor__back" data-ed="back">${icon('chevron-left', 18)}<span>Drills</span></button>
      <div class="editor__heading"><div class="editor__title" data-slot="title"></div><div class="editor__status" data-slot="status">Gesichert</div></div>
      <div class="editor__actions">
        ${iconButton('undo', 'Rückgängig (Strg+Z)', 'undo')}
        ${iconButton('redo', 'Wiederholen (Strg+Y)', 'redo')}
        <span class="editor__divider"></span>
        ${iconButton('share', 'Teilen / als .drill-Datei exportieren', 'share')}
        ${iconButton('print', 'Drucken (Strg+P)', 'print')}
        ${iconButton('pdf', 'Als PDF sichern', 'pdf')}
        ${iconButton('trash', 'Drill löschen', 'delete-drill', 'icon-btn--danger')}
        ${iconButton('sidebar', 'Details ein-/ausblenden', 'toggle-inspector', 'editor__inspector-toggle')}
        <button type="button" class="btn btn--secondary btn--sm" data-ed="save-as" title="Sichern als … (Strg+Umschalt+S)">Sichern als …</button>
        <button type="button" class="btn btn--primary" data-ed="save" title="Sichern (Strg+S)">Sichern</button>
      </div>
    </header>
    <div class="editor__body">
      <aside class="editor__tools" aria-label="Werkzeuge">${toolsHtml()}</aside>
      <section class="editor__stage">
        <div class="stage__bar">
          <div class="steps" data-slot="steps" aria-label="Progressions"></div>
          <div class="stage__controls">
            <div class="stage__selection" data-slot="selection-actions"></div>
            <div class="surface-picker">
              <button type="button" class="surface-picker__btn" data-ed="surface-menu" aria-haspopup="menu" aria-expanded="false" title="Eisfläche wählen">
                ${icon('drills', 16)}<span data-slot="surface-label"></span>${icon('chevron-down', 16)}</button>
              ${surfaceMenuHtml()}
            </div>
            <div class="segmented" role="group" aria-label="Ausrichtung">
              <button type="button" data-ed="orient" data-value="landscape">Quer</button>
              <button type="button" data-ed="orient" data-value="portrait">Hoch</button>
            </div>
            <button type="button" class="toggle" data-ed="grid" aria-pressed="false">${icon('grid', 16)}<span>Raster</span></button>
          </div>
        </div>
        <div class="stage__canvas">
          <svg class="canvas" data-canvas xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Zeichenfläche">
            <g data-layer="view">
              <defs><clipPath id="editor-crop"><rect data-crop/></clipPath></defs>
              <g clip-path="url(#editor-crop)"><g data-layer="rink"/><g data-layer="grid"/><g data-layer="objects"/><g data-layer="preview"/></g>
              <g data-layer="selection"/>
            </g>
          </svg>
          <button type="button" class="delete-cross" data-ed="delete" data-slot="cross" title="Löschen (Entf)" aria-label="Element löschen" hidden>${icon('close', 14)}</button>
          <div class="convert-bar" data-slot="convert" hidden></div>
          <button type="button" class="zoom-reset" data-ed="zoom-reset" hidden></button>
        </div>
        <p class="stage__hint" data-slot="hint"></p>
      </section>
      <aside class="editor__inspector" aria-label="Details">
        <section class="inspector__section"><h2 class="inspector__title">Auswahl</h2><div data-slot="selection"></div></section>
        <section class="inspector__section"><h2 class="inspector__title">Drill</h2>${drillFieldsHtml(drill)}</section>
        <section class="inspector__section"><h2 class="inspector__title">Hintergrundbild</h2><div data-slot="background"></div></section>
        <section class="inspector__section"><h2 class="inspector__title">Goalie</h2>${goalieFieldsHtml(drill)}</section>
      </aside>
    </div>
  </div>`;
}

// ── Editor ──────────────────────────────────────────────────────────────

export async function mountEditor(root, drillId) {
  const host = root.querySelector('[data-editor]');
  const taxo = await tax.load(); // wandelt dabei auch alte Text-Tags um
  const stored = drillId ? await store.drills.get(drillId) : null;
  const drill = stored ? upgradeDrill(stored) : null;
  if (!drill) {
    host.innerHTML = '<div class="editor-missing"><h1 class="page__title">Drill nicht gefunden</h1>'
      + '<p class="page__subtitle">Vielleicht wurde er gelöscht.</p><a class="btn btn--primary" href="#/drills">Zu den Drills</a></div>';
    return undefined;
  }

  // ── Sichern (erst mit „Sichern“, vorher nur Notfall-Entwurf) ──
  let deleted = false;
  const session = createDocSession({
    kind: 'drill',
    id: drill.id,
    // „drill“ statt „state.drill“: label wird schon beim Entwurf-Dialog gebraucht, bevor state existiert
    label: () => drill.name || 'Ohne Namen',
    getData: () => structuredClone(state.drill),
    save: () => save(),
    onStatus: (dirty) => {
      const status = host.querySelector('[data-slot="status"]');
      if (status) {
        status.textContent = dirty ? 'Nicht gesichert' : 'Gesichert';
        status.classList.toggle('is-dirty', dirty);
      }
      const btn = host.querySelector('[data-ed="save"]');
      if (btn) btn.disabled = !dirty;
    },
  });
  const draft = await session.takeDraft(drill.updatedAt);
  if (draft) Object.assign(drill, upgradeDrill(draft), { id: drill.id });

  const state = {
    drill,
    stepIndex: 0,
    tool: 'select',
    palette: isGoalieSurface(drill.steps[0]?.surface) ? 'goalie' : 'team',
    selectedId: null,
    grid: false,
    undo: [],
    redo: [],
    drag: null,
    crossFor: null, // angetipptes Element – bekommt das Lösch-Kreuz auch, wenn noch ein Werkzeug aktiv ist
    colors: {}, // gewählte Farbe je Farb-Gruppe (colorKey)
    zoom: null, // { k, cx, cy } – Ausschnitt-Vergrößerung (zwei Finger, Strg+Mausrad)
  };

  host.innerHTML = layoutHtml(drill);
  const $ = (sel) => host.querySelector(sel);
  const editorEl = $('.editor');
  const svg = $('[data-canvas]');
  const layer = (name) => $(`[data-layer="${name}"]`);
  const viewLayer = layer('view');
  const slots = {
    title: $('[data-slot="title"]'),
    status: $('[data-slot="status"]'),
    steps: $('[data-slot="steps"]'),
    hint: $('[data-slot="hint"]'),
    selection: $('[data-slot="selection"]'),
    toolColors: $('[data-slot="tool-colors"]'),
    selectionActions: $('[data-slot="selection-actions"]'),
    'surface-label': $('[data-slot="surface-label"]'),
    'surface-menu': $('[data-slot="surface-menu"]'),
    convert: $('[data-slot="convert"]'),
    zoom: $('[data-ed="zoom-reset"]'),
    cross: $('[data-slot="cross"]'),
  };

  const step = () => state.drill.steps[state.stepIndex];
  const findObj = (id) => step().objects.find((o) => o.id === id);
  const selected = () => (state.selectedId ? findObj(state.selectedId) : null);
  let ctx = null;

  // ── Speichern ─────────────────────────────────────────────────────────
  async function save() {
    if (deleted) return;
    state.drill.updatedAt = new Date().toISOString();
    pruneImages(state.drill);
    try {
      await store.drills.put(state.drill);
      await session.markSaved();
      toast('Drill gesichert');
    } catch (err) {
      console.error(err);
      toast('Sichern fehlgeschlagen');
    }
  }
  const scheduleSave = () => session.markDirty();

  /** Kopie unter neuem Namen – das Original bleibt, wie es zuletzt gesichert war. */
  async function saveAs() {
    const result = await formDialog({
      title: 'Drill sichern als …',
      body: `<div class="field"><label class="field__label" for="dlg-name">Name</label>`
        + `<input class="input" id="dlg-name" name="name" value="${esc(state.drill.name || '')}" autocomplete="off"></div>`
        + '<p class="dialog__text">Das Original bleibt so, wie es zuletzt gesichert wurde.</p>',
      confirmLabel: 'Sichern',
    });
    if (!result) return;
    const now = new Date().toISOString();
    const copy = {
      ...structuredClone(state.drill), id: uid(), createdAt: now, updatedAt: now,
      name: (result.values.name ?? '').trim() || state.drill.name || 'Ohne Namen',
    };
    await store.drills.put(copy);
    await session.markSaved();
    toast(`„${copy.name}“ gesichert`);
    location.hash = `#/drill/${encodeURIComponent(copy.id)}`;
  }

  // ── Verlauf (Rückgängig/Wiederholen) ─────────────────────────────────
  const snapshot = () => JSON.stringify({ steps: state.drill.steps, stepIndex: state.stepIndex });
  function commit(before) {
    if (before === snapshot()) return;
    state.undo.push(before);
    if (state.undo.length > HISTORY_LIMIT) state.undo.shift();
    state.redo.length = 0;
    renderAll();
    scheduleSave();
  }
  function mutate(fn) {
    const before = snapshot();
    fn();
    commit(before);
  }
  function restore(snap) {
    const data = JSON.parse(snap);
    state.drill.steps = data.steps;
    state.stepIndex = Math.min(data.stepIndex, data.steps.length - 1);
    if (!selected()) state.selectedId = null;
    renderAll();
    scheduleSave();
  }
  function undo() {
    if (!state.undo.length) return;
    state.redo.push(snapshot());
    restore(state.undo.pop());
  }
  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshot());
    restore(state.redo.pop());
  }

  // ── Zeichnen ──────────────────────────────────────────────────────────
  function renderView() {
    ctx = surfaceView(step().surface, step().orientation);
    ctx.coarse = coarsePointer();
    const zoomKey = `${state.stepIndex}|${step().surface}|${step().orientation}`;
    if (zoomKey !== state.zoomKey) { state.zoom = null; state.zoomKey = zoomKey; }
    applyViewBox();
    if (ctx.transform) viewLayer.setAttribute('transform', ctx.transform);
    else viewLayer.removeAttribute('transform');
    const [cx, cy, cw, ch] = ctx.crop;
    const cropRect = $('[data-crop]');
    cropRect.setAttribute('x', cx);
    cropRect.setAttribute('y', cy);
    cropRect.setAttribute('width', cw);
    cropRect.setAttribute('height', ch);
    layer('rink').innerHTML = rinkMarkup(step().surface, 'editor') + backgroundMarkup(step(), state.drill.images);
    layer('grid').innerHTML = state.grid ? gridMarkup(ctx, 'editor-grid') : '';
  }
  // ── Zoom (zwei Finger, Strg+Mausrad) ─────────────────────────────────
  const MAX_ZOOM = 5;
  function applyViewBox() {
    const [vx, vy, vw, vh] = ctx.viewBox;
    let box = ctx.viewBox;
    if (state.zoom && state.zoom.k > 1.001) {
      const w = vw / state.zoom.k;
      const h = vh / state.zoom.k;
      const x = Math.min(vx + vw - w, Math.max(vx, state.zoom.cx - w / 2));
      const y = Math.min(vy + vh - h, Math.max(vy, state.zoom.cy - h / 2));
      state.zoom.cx = x + w / 2;
      state.zoom.cy = y + h / 2;
      box = [x, y, w, h];
    } else {
      state.zoom = null;
    }
    svg.setAttribute('viewBox', box.map(f).join(' '));
    renderZoomButton();
    renderCross();
  }
  function renderZoomButton() {
    slots.zoom.hidden = !state.zoom;
    if (state.zoom) slots.zoom.textContent = `${Math.round(state.zoom.k * 100)} % · Zurücksetzen`;
  }
  /** Bildschirmpunkt → Koordinaten der aktuellen viewBox. */
  function clientToBox(clientX, clientY) {
    const r = svg.getBoundingClientRect();
    const b = svg.viewBox.baseVal;
    const scale = Math.min(r.width / b.width, r.height / b.height);
    return [
      b.x + (clientX - r.left - (r.width - b.width * scale) / 2) / scale,
      b.y + (clientY - r.top - (r.height - b.height * scale) / 2) / scale,
    ];
  }
  /** Vergrößern auf k, sodass der Punkt `anchor` (viewBox) unter dem Bildschirmpunkt `client` liegt. */
  function zoomAt(k, anchor, client) {
    const kk = Math.min(MAX_ZOOM, Math.max(1, k));
    const r = svg.getBoundingClientRect();
    const [, , vw, vh] = ctx.viewBox;
    const s0 = Math.min(r.width / vw, r.height / vh);
    const scale = s0 * kk;
    const x = anchor[0] - (client[0] - r.left - (r.width - vw * s0) / 2) / scale;
    const y = anchor[1] - (client[1] - r.top - (r.height - vh * s0) / 2) / scale;
    state.zoom = { k: kk, cx: x + vw / kk / 2, cy: y + vh / kk / 2 };
    applyViewBox();
  }
  function resetZoom() {
    state.zoom = null;
    applyViewBox();
  }

  const renderObjects = () => { layer('objects').innerHTML = objectsMarkup(step().objects, ctx); };
  const renderSelection = () => {
    const obj = selected();
    layer('selection').innerHTML = obj ? selectionMarkup(obj, ctx) : '';
    renderCross();
  };

  /**
   * Lösch-Kreuz neben dem ausgewählten Element. Frisch gesetzte Elemente bekommen es erst beim Antippen,
   * damit es beim schnellen Setzen mehrerer Spieler nicht im Weg ist.
   */
  function renderCross() {
    const obj = selected();
    const show = obj && !state.drag && (state.tool === 'select' || state.crossFor === obj.id);
    slots.cross.hidden = !show;
    if (!show) return;
    const m = layer('selection').getScreenCTM();
    if (!m) { slots.cross.hidden = true; return; }
    const box = svg.getBoundingClientRect();
    const scale = Math.hypot(m.a, m.b);
    const toScreen = ([x, y]) => [m.a * x + m.c * y + m.e - box.left, m.b * x + m.d * y + m.f - box.top];
    const gap = ctx.coarse ? 26 : 19; // Abstand Element–Mitte des Kreuzes
    let spots;
    if (isStroke(obj) || obj.type === 'miniboard') {
      // Neben der Mitte der Linie bzw. Bande, auf der oberen Seite zuerst
      const path = (obj.type === 'miniboard' ? boardEnds(obj) : obj.type === 'line' ? sampleCurve(obj.points) : obj.points).map(toScreen);
      const half = polylineLength(path) / 2;
      let i = 1;
      let run = dist(path[0], path[1]);
      while (i < path.length - 1 && run < half) { i += 1; run += dist(path[i - 1], path[i]); }
      const [p, q] = [path[i - 1], path[i]];
      const d = dist(p, q) || 1;
      const t = Math.min(1, Math.max(0, 1 - (run - half) / d));
      const mid = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      let n = [(q[1] - p[1]) / d, -(q[0] - p[0]) / d];
      if (n[1] > 0.01 || (Math.abs(n[1]) <= 0.01 && n[0] < 0)) n = [-n[0], -n[1]];
      const off = 0.6 * ctx.s * scale + gap;
      spots = [1, -1].map((k) => [mid[0] + k * n[0] * off, mid[1] + k * n[1] * off]);
    } else {
      const c = toScreen([obj.x, obj.y]);
      const text = obj.type === 'text' ? textBox(obj, ctx.s) : null;
      const r = ((objectRadius(obj, ctx.s) + 0.3 * ctx.s) * scale + gap) * Math.SQRT1_2;
      const [ox, oy] = text ? [(text.w * scale) / 2 + gap * 0.8, (text.h * scale) / 2 + gap * 0.8] : [r, r];
      // Dreh-Griff frei lassen
      const rot = ROTATABLE.has(obj.type) ? (((obj.rot || 0) - 90 + handleOffset(obj)) * Math.PI) / 180 : null;
      const grip = rot === null ? null : [m.a * Math.cos(rot) + m.c * Math.sin(rot), m.b * Math.cos(rot) + m.d * Math.sin(rot)];
      spots = [[1, -1], [-1, -1], [1, 1], [-1, 1]]
        .filter(([sx, sy]) => !grip || (grip[0] * sx + grip[1] * sy) / (Math.hypot(...grip) * Math.SQRT2) < 0.8)
        .map(([sx, sy]) => [c[0] + sx * ox, c[1] + sy * oy]);
    }
    const inside = ([x, y]) => x > 16 && y > 16 && x < box.width - 16 && y < box.height - 16;
    // Möglichst kein anderes Element verdecken
    const free = (spot) => step().objects.every((o) => o === obj || isStroke(o)
      || dist(toScreen([o.x, o.y]), spot) > objectRadius(o, ctx.s) * scale * (o.type === 'miniboard' ? 0 : 1) + 14);
    const spot = spots.find((p) => inside(p) && free(p)) ?? spots.find(inside) ?? spots[0];
    slots.cross.style.left = `${Math.min(box.width - 16, Math.max(16, spot[0]))}px`;
    slots.cross.style.top = `${Math.min(box.height - 16, Math.max(16, spot[1]))}px`;
  }

  function renderSteps() {
    const tabs = state.drill.steps.map((_, i) =>
      `<button type="button" class="step-tab" data-ed="step" data-index="${i}" aria-pressed="${i === state.stepIndex}">Schritt ${i + 1}</button>`);
    const remove = state.drill.steps.length > 1
      ? `<button type="button" class="icon-btn icon-btn--sm" data-ed="remove-step" title="Schritt ${state.stepIndex + 1} entfernen" aria-label="Schritt entfernen">${icon('trash', 16)}</button>`
      : '';
    slots.steps.innerHTML = tabs.join('')
      + `<button type="button" class="step-tab step-tab--add" data-ed="add-step" title="Progression hinzufügen (Kopie dieses Schritts)">${icon('plus', 14)}<span>Schritt</span></button>${remove}`;
  }

  /** Farbe des nächsten Elements (Werkzeug) bzw. des ausgewählten (Werkzeug „Auswahl“). */
  const toolColor = (key) => state.colors[key] ?? defaultColor(key);
  function activeColorKey() {
    const [kind, arg] = state.tool.split(':');
    if (kind !== 'select') return colorKey(kind, arg);
    return selected() ? objColorKey(selected()) : null;
  }
  function renderToolColors() {
    const key = activeColorKey();
    const current = key && (state.tool === 'select' ? selected().color || defaultColor(key) : toolColor(key));
    slots.toolColors.innerHTML = swatchesHtml('tool-color', current, !key);
    // Werkzeug-Symbole zeigen, in welcher Farbe gezeichnet wird
    for (const b of host.querySelectorAll('[data-tool^="player:"], [data-tool^="line:"]')) {
      const [kind, arg] = b.dataset.tool.split(':');
      const color = toolColor(colorKey(kind, arg));
      if (b.dataset.color === color) continue;
      b.dataset.color = color;
      b.querySelector('svg').outerHTML = kind === 'line' ? linePreview(arg, color) : symbolPreview({ ...newObject('player', arg), color });
    }
  }
  function pickToolColor(value) {
    const key = activeColorKey();
    if (!key) return;
    if (state.tool === 'select') {
      mutate(() => { selected().color = value; });
      return;
    }
    state.colors[key] = value;
    renderToolColors();
  }

  function renderChrome() {
    slots.title.textContent = state.drill.name || 'Ohne Namen';
    slots['surface-label'].textContent = surfaceLabel(step().surface);
    for (const t of host.querySelectorAll('.surface-tile')) t.setAttribute('aria-checked', String(t.dataset.value === step().surface));
    for (const b of host.querySelectorAll('[data-ed="orient"]')) {
      b.setAttribute('aria-pressed', String(!ctx.fixedOrientation && b.dataset.value === step().orientation));
      b.disabled = Boolean(ctx.fixedOrientation);
    }
    $('.editor__tools').dataset.activePalette = state.palette;
    for (const b of host.querySelectorAll('[data-ed="palette"]')) b.setAttribute('aria-pressed', String(b.dataset.value === state.palette));
    const autoShots = countShots(state.drill);
    $('[data-goalie="shots"]').placeholder = autoShots ? `automatisch: ${autoShots}` : 'automatisch';
    $('[data-slot="shots-hint"]').textContent = autoShots
      ? `Gezählt aus Shot-Linien und Schützen: ${autoShots}. Leer lassen = automatisch.`
      : 'Leer lassen = automatisch aus Shot-Linien und Schützen.';
    $('[data-ed="grid"]').setAttribute('aria-pressed', String(state.grid));
    for (const b of host.querySelectorAll('button[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === state.tool));
    $('[data-ed="undo"]').disabled = !state.undo.length;
    $('[data-ed="redo"]').disabled = !state.redo.length;
    svg.dataset.tool = state.tool.split(':')[0];
    slots.hint.textContent = HINTS[state.tool === 'object:miniboard' ? 'board' : state.tool.split(':')[0]];
    const sel = selected();
    renderToolColors();
    slots.convert.hidden = !(sel?.type === 'ink');
    if (sel?.type === 'ink') {
      slots.convert.innerHTML = `<span class="convert-bar__label">Umwandeln</span>${convertButtons(suggestStyle(sel.points, step().surface, ctx.s))}`;
    }
    slots.selectionActions.innerHTML = selected()
      ? iconButton('copy', 'Duplizieren (Strg+D)', 'duplicate') + iconButton('trash', 'Auswahl löschen (Entf)', 'delete', 'icon-btn--danger')
      : '';
    renderSteps();
  }

  function renderSelectionPanel() {
    const obj = selected();
    if (!obj) {
      slots.selection.innerHTML = '<p class="inspector__empty">Nichts ausgewählt. Tippe ein Element auf der Eisfläche an, um es zu bearbeiten.</p>';
      return;
    }
    let html = `<h3 class="inspector__head">${esc(objectLabel(obj))}</h3>`;
    const swatches = objColorKey(obj) ? swatchesHtml('color', obj.color || defaultColor(objColorKey(obj))) : '';
    const kindSelect = (label, list) => field(label, `<select class="input" data-prop="kind">${list.map((k) =>
      `<option value="${k.kind}"${k.kind === obj.kind ? ' selected' : ''}>${esc(k.label)}</option>`).join('')}</select>`);
    if (obj.type === 'player') {
      html += field('Beschriftung', `<input class="input" data-prop="label" maxlength="3" value="${esc(obj.label || obj.role)}" autocomplete="off">`)
            + `<div class="field"><span class="field__label">Farbe</span><div class="swatches">${swatches}</div></div>`;
    }
    if (obj.type === 'goalie') html += kindSelect('Position', GOALIE_POSITIONS);
    if (obj.type === 'marker') html += kindSelect('Art', SHOT_MARKERS);
    if (obj.type === 'target') html += kindSelect('Ziel', SHOT_TARGETS);
    if (obj.type === 'shooter') {
      html += field('Nummer (Schussreihenfolge)', `<input class="input" type="number" min="1" max="99" inputmode="numeric" data-prop="n" value="${esc(obj.n)}">`);
    }
    if (obj.type === 'miniboard') {
      html += field('Länge (m)', `<input class="input" type="number" min="${BOARD_PIECE}" max="${BOARD_MAX}" step="${BOARD_PIECE}" inputmode="decimal" data-prop="len" value="${esc(obj.len ?? BOARD_PIECE)}">`);
    }
    if (obj.type === 'line') {
      const optionsFor = (group) => LINE_STYLES.filter((l) => l.group === group)
        .map((l) => `<option value="${l.id}"${l.id === obj.style ? ' selected' : ''}>${esc(l.label)}</option>`).join('');
      const styles = `<optgroup label="Team">${optionsFor('team')}</optgroup><optgroup label="Goalie">${optionsFor('goalie')}</optgroup>`;
      html += field('Linienart', `<select class="input" data-prop="style">${styles}</select>`)
            + `<div class="field"><span class="field__label">Farbe</span><div class="swatches">${swatches}</div></div>`;
    }
    if (obj.type === 'text') {
      const sizes = TEXT_SIZES.map((t) => `<button type="button" class="chip" data-ed="text-size" data-value="${t.id}" `
        + `aria-pressed="${(obj.size ?? 3) === t.id}">${esc(t.label)}</button>`).join('');
      html += field('Text', `<textarea class="input textarea" rows="3" data-prop="text">${esc(obj.text)}</textarea>`)
            + `<div class="field"><span class="field__label">Größe</span><div class="chips chips--wrap">${sizes}</div></div>`
            + `<label class="check-row"><input type="checkbox" data-prop="box"${obj.box ? ' checked' : ''}><span>Weißer Kasten</span></label>`
            + `<div class="field"><span class="field__label">Farbe</span><div class="swatches">${swatches}</div></div>`;
    }
    if (obj.type === 'ink') {
      html += `<div class="field"><span class="field__label">Farbe</span><div class="swatches">${swatches}</div></div>`
            + `<div class="field"><span class="field__label">In saubere Linie umwandeln</span>`
            + `<div class="convert">${convertButtons(suggestStyle(obj.points, step().surface, ctx.s))}</div>`
            + `<span class="field__hint">Die Linie wird geglättet und bekommt eine Pfeilspitze. Der Vorschlag ist markiert.</span></div>`;
    }
    if (obj.type === 'goalie') {
      // Blickrichtung als Kompass: Pfeile zeigen in Bildschirm-Richtung, auch im Hochformat
      const viewRot = ctx?.viewRot || 0;
      const screen = ((((obj.rot || 0) + viewRot) % 360) + 360) % 360;
      const cells = [225, 270, 315, 180, null, 0, 135, 90, 45];
      const names = { 0: 'rechts', 45: 'rechts unten', 90: 'unten', 135: 'links unten', 180: 'links', 225: 'links oben', 270: 'oben', 315: 'rechts oben' };
      const btns = cells.map((deg) => deg === null
        ? `<span class="compass__center" aria-hidden="true"></span>`
        : `<button type="button" class="compass__btn" data-ed="facing" data-value="${deg - viewRot}" aria-pressed="${screen === deg}" `
          + `title="Blick nach ${names[deg]}" aria-label="Blick nach ${names[deg]}">`
          + `<svg viewBox="-12 -12 24 24" width="20" height="20" aria-hidden="true"><path transform="rotate(${deg})" d="M-7 0H6M1-5l5 5-5 5" `
          + `fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`).join('');
      html += `<div class="field"><span class="field__label">Blickrichtung</span><div class="compass">${btns}</div>`
            + `<span class="field__hint">Oder den Griff an der Pfeilspitze ziehen.</span></div>`;
    }
    if (ROTATABLE.has(obj.type)) {
      html += `<div class="field"><span class="field__label">Drehung</span><div class="rotate-row">`
            + `<button type="button" class="btn btn--secondary btn--sm" data-ed="rotate" data-delta="-15">−15°</button>`
            + `<span class="rotate-row__value">${Math.round(obj.rot || 0)}°</span>`
            + `<button type="button" class="btn btn--secondary btn--sm" data-ed="rotate" data-delta="15">+15°</button></div></div>`;
    }
    html += `<div class="inspector__actions">`
          + `<button type="button" class="btn btn--secondary btn--sm" data-ed="duplicate">${icon('copy', 16)}<span>Duplizieren</span></button>`
          + `<button type="button" class="btn btn--destructive-soft btn--sm" data-ed="delete">${icon('trash', 16)}<span>Löschen</span></button></div>`;
    slots.selection.innerHTML = html;
  }

  // ── Tags & Teams ─────────────────────────────────────────────────────
  const tagPicker = { open: false, query: '' };
  const tagSlot = $('[data-slot="tag-picker"]');
  const teamSlot = $('[data-slot="team-picker"]');
  const tagById = (id) => taxo.tags.find((t) => t.id === id);

  function renderTagPicker() {
    const chosen = (state.drill.tags ?? []).map(tagById).filter(Boolean);
    const pills = chosen.map((t) => `<span class="tag-pill tag-pill--edit" style="--tag:${esc(tax.tagColor(t, taxo.groups))}">${esc(t.name)}`
      + `<button type="button" data-ed="untag" data-value="${esc(t.id)}" title="„${esc(t.name)}“ entfernen" aria-label="${esc(t.name)} entfernen">${icon('close', 12)}</button></span>`).join('');
    tagSlot.innerHTML = `<div class="tag-picker__chosen">${pills}`
      + `<button type="button" class="tag-picker__add" data-ed="tag-menu" aria-expanded="${tagPicker.open}">${icon(tagPicker.open ? 'check' : 'plus', 14)}`
      + `<span>${tagPicker.open ? 'Fertig' : 'Tag'}</span></button></div>`
      + (tagPicker.open
        ? '<div class="tag-picker__panel"><label class="search search--sm">'
          + `${icon('search', 14)}<span class="visually-hidden">Tags suchen</span><input type="search" data-tagsearch placeholder="Suchen oder neu anlegen" `
          + `autocomplete="off" spellcheck="false" value="${esc(tagPicker.query)}"></label><div class="tag-picker__options" data-slot="tag-options"></div></div>`
        : '');
    if (tagPicker.open) renderTagOptions();
  }

  function renderTagOptions() {
    const box = tagSlot.querySelector('[data-slot="tag-options"]');
    if (!box) return;
    const q = tagPicker.query.trim().toLowerCase();
    const chosen = new Set(state.drill.tags ?? []);
    const option = (t) => `<button type="button" class="tag-option" data-ed="toggle-tag" data-value="${esc(t.id)}" aria-pressed="${chosen.has(t.id)}" `
      + `style="--tag:${esc(tax.tagColor(t, taxo.groups))}"><span class="tag-option__dot"></span><span>${esc(t.name)}</span>${chosen.has(t.id) ? icon('check', 14) : ''}</button>`;
    const blocks = [...taxo.groups.map((g) => ({ name: g.name, list: taxo.tags.filter((t) => t.groupId === g.id) })),
      { name: 'Ohne Gruppe', list: taxo.tags.filter((t) => !taxo.groups.some((g) => g.id === t.groupId)) }]
      .map((b) => ({ ...b, list: b.list.filter((t) => !q || t.name.toLowerCase().includes(q)) }))
      .filter((b) => b.list.length);
    const exact = q && taxo.tags.some((t) => t.name.toLowerCase() === q);
    box.innerHTML = blocks.map((b) => `<div class="tag-option-group"><div class="tag-option-group__name">${esc(b.name)}</div>${b.list.map(option).join('')}</div>`).join('')
      + (q && !exact ? `<button type="button" class="tag-option tag-option--create" data-ed="create-tag">${icon('plus', 14)}<span>„${esc(tagPicker.query.trim())}“ als neuen Tag anlegen</span></button>` : '')
      + (!blocks.length && !q ? '<p class="tag-picker__empty">Noch keine Tags. Tipp einen Namen ein, um einen anzulegen.</p>' : '');
  }

  function renderTeamPicker() {
    if (!taxo.teams.length) {
      teamSlot.innerHTML = '<p class="field__hint field__hint--flat">Noch keine Teams. Leg sie unter <a href="#/tags">Tags &amp; Teams</a> an.</p>';
      return;
    }
    const chosen = new Set(state.drill.teams ?? []);
    teamSlot.innerHTML = `<div class="chips chips--wrap">${taxo.teams.map((t) =>
      `<button type="button" class="chip chip--tag" data-ed="toggle-team" data-value="${esc(t.id)}" aria-pressed="${chosen.has(t.id)}" style="--tag:${esc(t.color)}">`
      + `<span class="chip__dot"></span>${esc(t.name)}</button>`).join('')}</div>`;
  }

  function toggleId(listKey, id) {
    const list = state.drill[listKey] ?? [];
    state.drill[listKey] = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
    scheduleSave();
  }

  async function createTagFromQuery() {
    const name = tagPicker.query.trim();
    if (!name) return;
    const tag = await tax.createTag(name);
    if (!taxo.tags.some((t) => t.id === tag.id)) taxo.tags.push(tag);
    if (!(state.drill.tags ?? []).includes(tag.id)) toggleId('tags', tag.id);
    tagPicker.query = '';
    renderTagPicker();
    tagSlot.querySelector('[data-tagsearch]')?.focus();
    toast(`Tag „${tag.name}“ angelegt`);
  }

  function renderAll() {
    renderView();
    renderObjects();
    renderSelection();
    renderChrome();
    renderSelectionPanel();
    renderBackgroundPanel();
  }

  // ── Hintergrundbild (z. B. Drill-Bild aus CoachThem) ──
  function renderBackgroundPanel() {
    const slot = $('[data-slot="background"]');
    if (!slot) return;
    const bg = step().background;
    const label = state.drill.steps.length > 1 ? ` (Progression ${state.stepIndex + 1})` : '';
    slot.innerHTML = bg
      ? `<label class="field"><span class="field__label">Deckkraft${esc(label)}</span>`
        + `<input class="range" type="range" min="15" max="100" step="5" data-bg-opacity value="${Math.round((bg.opacity ?? 1) * 100)}"></label>`
        + '<div class="inspector__actions"><button type="button" class="btn btn--secondary btn--sm" data-ed="bg-add">Anderes Bild …</button>'
        + '<button type="button" class="btn btn--secondary btn--sm is-danger" data-ed="bg-remove">Entfernen</button></div>'
        + '<p class="field__hint">Das Bild bleibt ein Bild – darauf kannst du mit allen Werkzeugen weiterzeichnen.</p>'
      : '<p class="inspector__empty">Ein Bild als Hintergrund dieser Progression, z. B. ein Drill-Bild aus CoachThem. '
        + 'Darauf kannst du weiterzeichnen oder sauber nachzeichnen.</p>'
        + `<button type="button" class="btn btn--secondary btn--sm" data-ed="bg-add">${icon('import', 16)}<span>Bild wählen …</span></button>`;
  }

  function pickBackground() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      try {
        const image = await loadImageFile(file);
        mutate(() => {
          attachBackground(state.drill, step(), image);
          if (step().surface !== 'blank' && !step().objects.length) {
            step().surface = 'blank';
            step().orientation = image.w >= image.h ? 'landscape' : 'portrait';
          }
        });
      } catch (err) {
        console.error(err);
        toast('Das Bild konnte nicht geladen werden.');
      }
    });
    document.body.append(input);
    input.click();
  }

  // ── Aktionen ──────────────────────────────────────────────────────────
  function select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id;
    renderSelection();
    renderChrome();
    renderSelectionPanel();
  }

  function setTool(tool) {
    state.tool = tool;
    state.crossFor = null;
    renderChrome();
    renderCross();
  }

  function deleteSelected() {
    const id = state.selectedId;
    if (!id) return;
    mutate(() => {
      step().objects = step().objects.filter((o) => o.id !== id);
      state.selectedId = null;
    });
  }

  /**
   * Textfeld bearbeiten (Dialog). Bei einem neuen Feld (before = Stand vor dem Setzen) ist Setzen + Text
   * ein Schritt fürs Rückgängigmachen; Abbrechen oder leerer Text entfernt es wieder.
   */
  async function editText(obj, before = null) {
    if (!obj) return;
    const isNew = before !== null;
    const sizes = TEXT_SIZES.map((t) => `<option value="${t.id}"${(obj.size ?? 3) === t.id ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
    const result = await formDialog({
      title: isNew ? 'Neues Textfeld' : 'Textfeld bearbeiten',
      body: field('Text', `<textarea class="input textarea" rows="3" name="text" placeholder="z. B. 3 Runden, dann Wechsel">${isNew ? '' : esc(obj.text)}</textarea>`)
        + field('Größe', `<select class="input" name="size">${sizes}</select>`)
        + `<label class="check-row"><input type="checkbox" name="box" value="1"${obj.box ? ' checked' : ''}><span>Weißer Kasten</span></label>`,
      confirmLabel: isNew ? 'Einfügen' : 'Übernehmen',
    });
    const text = String(result?.values.text ?? '').replace(/\s+$/, '');
    if (!result || !text) {
      if (isNew) {
        step().objects = step().objects.filter((o) => o.id !== obj.id);
        state.selectedId = null;
        renderAll();
      }
      return;
    }
    const apply = () => {
      obj.text = text;
      obj.size = Number(result.values.size) || obj.size;
      obj.box = result.values.box === '1';
    };
    if (isNew) { apply(); commit(before); } else mutate(apply);
  }

  function duplicateSelected() {
    const obj = selected();
    if (!obj) return;
    const copy = { ...structuredClone(obj), id: uid() };
    const d = gridStep(ctx.s) * 2;
    if (isStroke(copy)) copy.points = copy.points.map(([x, y, ...r]) => [x + d, y + d, ...r]);
    else { copy.x += d; copy.y += d; }
    mutate(() => {
      step().objects.push(copy);
      state.selectedId = copy.id;
    });
  }

  function convertSelected(style) {
    const obj = selected();
    if (obj?.type !== 'ink' || !CONVERT_STYLES.some((c) => c.id === style)) return;
    const line = newObject('line', style);
    line.points = inkToLinePoints(obj.points, style, ctx.s);
    if (line.points.length < 2) return;
    if (obj.color && obj.color !== '#1D1D1F') line.color = obj.color;
    mutate(() => {
      const objects = step().objects;
      objects.splice(objects.indexOf(obj), 1, line);
      state.selectedId = line.id;
    });
  }

  function rotateSelected(delta) {
    const obj = selected();
    if (!obj || !ROTATABLE.has(obj.type)) return;
    mutate(() => { obj.rot = (((obj.rot || 0) + delta) % 360 + 360) % 360; });
  }

  function nudge(dx, dy) {
    const obj = selected();
    if (!obj) return;
    mutate(() => {
      if (isStroke(obj)) obj.points = obj.points.map(([x, y, ...r]) => [x + dx, y + dy, ...r]);
      else { obj.x += dx; obj.y += dy; }
    });
  }

  function switchStep(index) {
    if (index === state.stepIndex) return;
    state.stepIndex = index;
    state.selectedId = null;
    renderAll();
  }

  async function removeStep() {
    if (state.drill.steps.length < 2) return;
    const ok = await confirmDialog({
      title: `Schritt ${state.stepIndex + 1} entfernen?`,
      message: 'Die Zeichnung dieses Schritts wird gelöscht. Mit „Rückgängig“ holst du sie zurück.',
      confirmLabel: 'Entfernen',
      danger: true,
    });
    if (!ok) return;
    mutate(() => {
      state.drill.steps.splice(state.stepIndex, 1);
      state.stepIndex = Math.max(0, state.stepIndex - 1);
      state.selectedId = null;
    });
  }

  async function deleteDrill() {
    const ok = await confirmDialog({
      title: 'Drill löschen?',
      message: `„${state.drill.name || 'Ohne Namen'}“ wird endgültig gelöscht.`,
      confirmLabel: 'Löschen',
      danger: true,
    });
    if (!ok) return;
    deleted = true;
    await session.markSaved();
    await store.drills.remove(state.drill.id);
    toast('Drill gelöscht');
    location.hash = '#/drills';
  }

  const exportPdf = (print = false) =>
    openPdfExport({ doc: drillDoc(state.drill), fileName: `Drill ${state.drill.name || ''}`, print });

  function leave() {
    location.hash = '#/drills';
  }

  // ── Zeiger (Maus, Finger, Pencil) ────────────────────────────────────
  let lastPenAt = 0;
  const snapValue = (v) => {
    const g = gridStep(ctx.s);
    return Math.round(v / g) * g;
  };
  const snap = (p) => (state.grid ? [snapValue(p[0]), snapValue(p[1])] : p);

  function toRink(event) {
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const p = pt.matrixTransform(viewLayer.getScreenCTM().inverse());
    return [p.x, p.y];
  }

  function ignorePointer(event) {
    if (event.pointerType === 'pen') { lastPenAt = performance.now(); return false; }
    if (event.pointerType === 'touch' && performance.now() - lastPenAt < PALM_GUARD_MS) return true;
    return event.pointerType === 'mouse' && event.button !== 0;
  }

  function createFromTool(toolKind, toolArg, x, y) {
    const obj = createObject(toolKind, toolArg, x, y);
    const color = state.colors[objColorKey(obj)];
    if (color) obj.color = color;
    return obj;
  }

  /** Mini-Bande von a Richtung b, immer aus ganzen Teilen (2,5 m). Fast waagrecht/senkrecht rastet ein; Enden bleiben auf der Fläche. */
  function setBoard(obj, a, b) {
    let [cx, cy, cw, ch] = ctx.crop;
    if (step().surface !== 'goalfront') { // Tor-Frontansicht hat eigene Koordinaten
      const [right, bottom] = [Math.min(RINK.length, cx + cw), Math.min(RINK.width, cy + ch)];
      [cx, cy] = [Math.max(0, cx), Math.max(0, cy)];
      [cw, ch] = [right - cx, bottom - cy];
    }
    let end = snap(b);
    const deg = (Math.atan2(end[1] - a[1], end[0] - a[0]) * 180) / Math.PI;
    const right = Math.round(deg / 90) * 90;
    if (Math.abs(deg - right) < 5) end = right % 180 ? [a[0], end[1]] : [end[0], a[1]];
    end = [Math.min(cx + cw, Math.max(cx, end[0])), Math.min(cy + ch, Math.max(cy, end[1]))];
    const drawn = dist(a, end);
    if (drawn < 1) return;
    const dir = [(end[0] - a[0]) / drawn, (end[1] - a[1]) / drawn];
    // Mitte so verschieben, dass beide Enden auf der Fläche liegen; passt es gar nicht, ein Teil weniger
    const fit = (mid, half, min, size) => Math.min(min + size - half, Math.max(min + half, mid));
    let n = Math.max(1, Math.round(drawn / BOARD_PIECE));
    const over = (k) => Math.abs(dir[0]) * k * BOARD_PIECE > cw + 0.01 || Math.abs(dir[1]) * k * BOARD_PIECE > ch + 0.01;
    while (n > 1 && over(n)) n -= 1;
    const len = n * BOARD_PIECE;
    const r2 = (v) => Math.round(v * 100) / 100;
    obj.len = len;
    obj.x = r2(fit(a[0] + (dir[0] * len) / 2, (Math.abs(dir[0]) * len) / 2, cx, cw));
    obj.y = r2(fit(a[1] + (dir[1] * len) / 2, (Math.abs(dir[1]) * len) / 2, cy, ch));
    obj.rot = (r2((Math.atan2(end[1] - a[1], end[0] - a[0]) * 180) / Math.PI) + 360) % 360;
  }

  // Stillhalten beim Zeichnen: Der Strich wird gerade, das Ende folgt danach weiter dem Zeiger
  function watchHold(drag, event) {
    if (drag.straight) return;
    const at = [event.clientX, event.clientY];
    if (drag.holdAt && Math.hypot(at[0] - drag.holdAt[0], at[1] - drag.holdAt[1]) < HOLD_PX) return;
    drag.holdAt = at;
    clearTimeout(drag.holdTimer);
    drag.holdTimer = setTimeout(() => {
      if (state.drag !== drag || polylineLength(drag.points) < 0.8 * ctx.s) return;
      drag.straight = true;
      if (drag.kind === 'ink') {
        // gleichmäßige Strichstärke statt der Druckspitzen
        const mean = drag.points.reduce((sum, q) => sum + q[2], 0) / drag.points.length;
        drag.points = [drag.points[0], drag.points[drag.points.length - 1]].map(([x, y]) => [x, y, mean]);
      } else {
        drag.points = [drag.points[0], drag.points[drag.points.length - 1]];
      }
      renderStroke(drag);
    }, HOLD_MS);
  }
  function renderStroke(drag) {
    if (drag.kind === 'ink') {
      layer('preview').innerHTML = inkMarkup({ points: drag.points, color: toolColor('pen') }, ctx);
      return;
    }
    const preview = {
      type: 'line', style: drag.style, color: toolColor(colorKey('line', drag.style)),
      points: drag.straight ? drag.points : simplify(drag.points, 0.06 * ctx.s),
    };
    layer('preview').innerHTML = lineMarkup(preview, ctx);
  }

  function createObject(toolKind, toolArg, x, y) {
    switch (toolKind) {
      case 'object': return newObject(toolArg, null, x, y);
      case 'shooter': {
        const next = Math.max(0, ...step().objects.filter((o) => o.type === 'shooter').map((o) => o.n || 0)) + 1;
        return newObject('shooter', next, x, y);
      }
      case 'goalie': {
        const obj = newObject('goalie', toolArg, x, y);
        // Blick Richtung Spielfeldmitte (rechtes Tor → nach links)
        if (step().surface !== 'goalfront' && x > 30) obj.rot = 180;
        return obj;
      }
      default: return newObject(toolKind, toolArg, x, y);
    }
  }

  function startMove(obj, p, before) {
    state.drag = {
      kind: 'move', id: obj.id, start: p, before, orig: structuredClone(obj),
    };
  }

  // Zwei Finger: zoomen und verschieben
  const touches = new Map();
  let pinch = null;
  const touchMid = () => {
    const [a, b] = [...touches.values()];
    return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: Math.hypot(b[0] - a[0], b[1] - a[1]) };
  };
  function startPinch() {
    // Was der erste Finger angefangen hat, verwerfen
    const drag = state.drag;
    if (drag) {
      state.drag = null;
      layer('preview').innerHTML = '';
      if (drag.before !== snapshot()) restore(drag.before);
    }
    const { mid, d } = touchMid();
    pinch = { ids: [...touches.keys()], d0: Math.max(d, 1), k0: state.zoom?.k || 1, anchor: clientToBox(mid[0], mid[1]) };
  }
  function updatePinch() {
    const { mid, d } = touchMid();
    zoomAt(pinch.k0 * (d / pinch.d0), pinch.anchor, mid);
  }

  const pressureOf = (event) => (event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5);
  const inkPoint = (event) => {
    const [x, y] = toRink(event);
    return [x, y, pressureOf(event)];
  };

  const lastTap = { id: null, at: 0 };
  function onPointerDown(event) {
    if (ignorePointer(event)) return;
    if (event.pointerType === 'touch') {
      touches.set(event.pointerId, [event.clientX, event.clientY]);
      if (touches.size === 2 && !pinch) {
        event.preventDefault();
        startPinch();
        return;
      }
      if (pinch) return;
    }
    if (state.drag) return;
    event.preventDefault();
    const p = toRink(event);
    const hit = event.target.closest?.('[data-handle], [data-id]');
    const [toolKind, toolArg] = state.tool.split(':');
    const before = snapshot();
    // Pencil zeichnet im Auswahl-Modus direkt frei – außer auf Spielern/Objekten (die verschiebt er)
    const hitObj = hit && !hit.dataset.handle ? findObj(hit.dataset.id) : null;
    const freehand = toolKind === 'ink'
      || (event.pointerType === 'pen' && toolKind === 'select' && (!hitObj || isStroke(hitObj)));

    if (hit?.dataset.handle) {
      state.drag = {
        kind: hit.dataset.handle, id: hit.dataset.for, index: Number(hit.dataset.index), before,
      };
      if (state.drag.kind === 'board') state.drag.start = boardEnds(findObj(state.drag.id))[1 - state.drag.index];
    } else if (freehand) {
      state.drag = { kind: 'ink', points: [inkPoint(event)], before, startHit: hit?.dataset.id ?? null };
    } else if (hit && toolKind !== 'line') {
      const obj = findObj(hit.dataset.id);
      if (!obj) return;
      // Doppelt antippen/klicken auf ein Textfeld: bearbeiten (eigene Erkennung – iPad kennt kein dblclick)
      const now = performance.now();
      if (obj.type === 'text' && lastTap.id === obj.id && now - lastTap.at < 400) {
        lastTap.id = null;
        editText(obj);
        return;
      }
      lastTap.id = obj.id;
      lastTap.at = now;
      state.crossFor = obj.id;
      select(obj.id);
      startMove(obj, p, before);
    } else if (toolKind === 'select') {
      select(null);
      return;
    } else if (PLACE_TOOLS.has(toolKind)) {
      const [x, y] = snap(p);
      const obj = createFromTool(toolKind, toolArg, x, y);
      step().objects.push(obj);
      state.selectedId = obj.id;
      renderObjects();
      renderSelection();
      if (obj.type === 'miniboard') state.drag = { kind: 'new-board', id: obj.id, start: [x, y], before };
      else startMove(obj, [x, y], before);
      state.drag.created = true;
    } else if (toolKind === 'line') {
      state.drag = {
        kind: 'draw', style: toolArg, points: [p], before, startHit: hit?.dataset.id ?? null,
      };
    }
    state.drag.pointerId = event.pointerId;
    try { svg.setPointerCapture(event.pointerId); } catch { /* Zeiger schon weg – Ziehen läuft trotzdem */ }
  }

  function onPointerMove(event) {
    if (touches.has(event.pointerId)) touches.set(event.pointerId, [event.clientX, event.clientY]);
    if (pinch) {
      if (pinch.ids.includes(event.pointerId) && touches.size >= 2) { event.preventDefault(); updatePinch(); }
      return;
    }
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    const events = event.getCoalescedEvents?.() ?? [event];

    if (drag.kind === 'ink' || drag.kind === 'draw') watchHold(drag, event);
    if (drag.straight) {
      const [x, y] = toRink(event);
      const last = drag.points[1];
      drag.points[1] = [x, y, ...last.slice(2)];
      renderStroke(drag);
      return;
    }
    if (drag.kind === 'ink') {
      for (const e of events.length ? events : [event]) {
        const q = inkPoint(e);
        const last = drag.points[drag.points.length - 1];
        if (dist(q, last) > 0.04 * ctx.s) drag.points.push(q);
        else if (q[2] > last[2]) last[2] = q[2];
      }
      renderStroke(drag);
      return;
    }

    if (drag.kind === 'draw') {
      for (const e of events.length ? events : [event]) {
        const p = toRink(e);
        if (dist(p, drag.points[drag.points.length - 1]) > 0.06) drag.points.push(p);
      }
      renderStroke(drag);
      return;
    }

    const p = toRink(event);
    const obj = findObj(drag.id);
    if (!obj) return;

    if (drag.kind === 'move') {
      let dx = p[0] - drag.start[0];
      let dy = p[1] - drag.start[1];
      if (!drag.moved && Math.hypot(dx, dy) < 0.15 * ctx.s && !drag.created) return;
      drag.moved = true;
      if (isStroke(obj)) {
        if (state.grid && obj.type === 'line') {
          const [ox, oy] = drag.orig.points[0];
          dx = snapValue(ox + dx) - ox;
          dy = snapValue(oy + dy) - oy;
        }
        obj.points = drag.orig.points.map(([x, y, ...r]) => [x + dx, y + dy, ...r]);
      } else {
        [obj.x, obj.y] = snap([drag.orig.x + dx, drag.orig.y + dy]);
      }
    } else if (drag.kind === 'board' || drag.kind === 'new-board') {
      setBoard(obj, drag.start, p);
    } else if (drag.kind === 'point') {
      obj.points[drag.index] = snap(p);
    } else if (drag.kind === 'rotate') {
      let deg = (Math.atan2(p[1] - obj.y, p[0] - obj.x) * 180) / Math.PI + 90 - handleOffset(obj);
      if (!event.altKey) deg = Math.round(deg / 15) * 15;
      obj.rot = ((deg % 360) + 360) % 360;
    }
    renderObjects();
    renderSelection();
  }

  function finishDraw(drag) {
    layer('preview').innerHTML = '';
    const points = simplify(drag.points, 0.3 * ctx.s);
    const length = drag.points.reduce((sum, p, i) => (i ? sum + dist(drag.points[i - 1], p) : 0), 0);
    if (length < 0.8 * ctx.s || points.length < 2) {
      // nur angetippt: vorhandenes Element auswählen
      state.crossFor = drag.startHit;
      select(drag.startHit);
      return;
    }
    if (state.grid) {
      points[0] = snap(points[0]);
      points[points.length - 1] = snap(points[points.length - 1]);
    }
    const line = newObject('line', drag.style);
    line.color = toolColor(colorKey('line', drag.style));
    line.points = points.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
    step().objects.push(line);
    state.selectedId = line.id;
    commit(drag.before);
  }

  function endTouch(event) {
    touches.delete(event.pointerId);
    if (pinch && pinch.ids.includes(event.pointerId)) pinch = null;
  }

  function finishInk(drag) {
    layer('preview').innerHTML = '';
    if (polylineLength(drag.points) < 0.5 * ctx.s) {
      // nur angetippt
      state.crossFor = drag.startHit;
      select(drag.startHit);
      return;
    }
    const r2 = (v) => Math.round(v * 100) / 100;
    const ink = {
      id: uid(), type: 'ink', color: toolColor('pen'), points: drag.points.map(([x, y, pr]) => [r2(x), r2(y), r2(pr)]),
    };
    step().objects.push(ink);
    state.selectedId = ink.id;
    commit(drag.before);
  }

  function onPointerUp(event) {
    endTouch(event);
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    state.drag = null;
    clearTimeout(drag.holdTimer);
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    if (drag.kind === 'draw') {
      finishDraw(drag);
      return;
    }
    if (drag.kind === 'ink') {
      finishInk(drag);
      return;
    }
    if (drag.created && findObj(drag.id)?.type === 'text') {
      setTool('select');
      editText(findObj(drag.id), drag.before);
      return;
    }
    commit(drag.before);
    renderSelectionPanel();
  }

  function onPointerCancel(event) {
    endTouch(event);
    const drag = state.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    state.drag = null;
    layer('preview').innerHTML = '';
    clearTimeout(drag.holdTimer);
    if (drag.kind !== 'draw' && drag.kind !== 'ink') restore(drag.before);
  }

  // Strg+Mausrad / Trackpad-Zoom zoomt, Mausrad verschiebt den vergrößerten Ausschnitt
  function onWheel(event) {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      // Mausrad liefert große Schritte, Trackpad-Pinch viele kleine
      const rate = Math.abs(event.deltaY) >= 50 ? 0.0025 : 0.01;
      const k = (state.zoom?.k || 1) * Math.exp(-event.deltaY * rate);
      zoomAt(k, clientToBox(event.clientX, event.clientY), [event.clientX, event.clientY]);
    } else if (state.zoom) {
      event.preventDefault();
      const r = svg.getBoundingClientRect();
      const b = svg.viewBox.baseVal;
      const scale = Math.min(r.width / b.width, r.height / b.height);
      const [dx, dy] = event.shiftKey ? [event.deltaY, event.deltaX] : [event.deltaX, event.deltaY];
      state.zoom.cx += dx / scale;
      state.zoom.cy += dy / scale;
      applyViewBox();
    }
  }
  svg.addEventListener('wheel', onWheel, { passive: false });

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerCancel);
  svg.addEventListener('pointerup', renderCross);
  svg.addEventListener('pointercancel', renderCross);
  const stageObserver = new ResizeObserver(() => { if (ctx) renderCross(); });
  stageObserver.observe(svg);
  svg.addEventListener('contextmenu', (event) => event.preventDefault());


  // ── Buttons, Felder, Tastatur ────────────────────────────────────────
  host.addEventListener('click', (event) => {
    const toolBtn = event.target.closest('button[data-tool]');
    if (toolBtn) { setTool(toolBtn.dataset.tool); return; }
    const btn = event.target.closest('[data-ed]');
    if (!btn || btn.disabled) return;
    switch (btn.dataset.ed) {
      case 'back': leave(); break;
      case 'save': save(); break;
      case 'save-as': saveAs(); break;
      case 'bg-add': pickBackground(); break;
      case 'bg-remove': mutate(() => { delete step().background; }); break;
      case 'share': shareDrill(state.drill); break;
      case 'pdf': exportPdf(); break;
      case 'print': exportPdf(true); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'delete-drill': deleteDrill(); break;
      case 'toggle-inspector': editorEl.classList.toggle('is-inspector-open'); break;
      case 'grid': state.grid = !state.grid; renderView(); renderChrome(); break;
      case 'palette': state.palette = btn.dataset.value; renderChrome(); break;
      case 'focus': {
        const { focus } = state.drill.goalie;
        const name = btn.dataset.value;
        state.drill.goalie.focus = focus.includes(name) ? focus.filter((x) => x !== name) : [...focus, name];
        btn.setAttribute('aria-pressed', String(state.drill.goalie.focus.includes(name)));
        scheduleSave();
        break;
      }
      case 'orient':
        if (btn.dataset.value !== step().orientation) mutate(() => { step().orientation = btn.dataset.value; });
        break;
      case 'step': switchStep(Number(btn.dataset.index)); break;
      case 'add-step':
        mutate(() => {
          state.drill.steps.splice(state.stepIndex + 1, 0, newStep(step()));
          state.stepIndex += 1;
          state.selectedId = null;
        });
        toast(`Schritt ${state.stepIndex + 1} angelegt – als Kopie zum Weiterzeichnen`);
        break;
      case 'remove-step': removeStep(); break;
      case 'delete': deleteSelected(); break;
      case 'duplicate': duplicateSelected(); break;
      case 'rotate': rotateSelected(Number(btn.dataset.delta)); break;
      case 'surface-menu': toggleSurfaceMenu(); break;
      case 'tag-menu':
        tagPicker.open = !tagPicker.open;
        tagPicker.query = '';
        renderTagPicker();
        if (tagPicker.open) tagSlot.querySelector('[data-tagsearch]')?.focus();
        break;
      case 'toggle-tag':
        toggleId('tags', btn.dataset.value);
        renderTagPicker();
        break;
      case 'untag':
        toggleId('tags', btn.dataset.value);
        renderTagPicker();
        break;
      case 'create-tag': createTagFromQuery(); break;
      case 'toggle-team':
        toggleId('teams', btn.dataset.value);
        renderTeamPicker();
        break;
      case 'convert': convertSelected(btn.dataset.value); break;
      case 'zoom-reset': resetZoom(); break;
      case 'surface': {
        toggleSurfaceMenu(false);
        const value = btn.dataset.value;
        if (value === step().surface) break;
        if (isGoalieSurface(value)) state.palette = 'goalie';
        mutate(() => { step().surface = value; });
        break;
      }
      case 'facing': {
        const obj = selected();
        if (obj) mutate(() => { obj.rot = ((Number(btn.dataset.value) % 360) + 360) % 360; });
        break;
      }
      case 'text-size': {
        const obj = selected();
        if (obj?.type === 'text') mutate(() => { obj.size = Number(btn.dataset.value); });
        break;
      }
      case 'color': {
        const obj = selected();
        if (obj) mutate(() => { obj.color = btn.dataset.value; });
        break;
      }
      case 'tool-color': pickToolColor(btn.dataset.value); break;
      default: break;
    }
  });

  function toggleSurfaceMenu(open) {
    const menu = slots['surface-menu'];
    const show = open ?? menu.hidden;
    const btn = $('[data-ed="surface-menu"]');
    menu.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
    if (show) {
      // Am Knopf ausrichten, aber immer ganz im Fenster bleiben (iPad hochkant)
      const b = btn.getBoundingClientRect();
      const w = menu.offsetWidth;
      menu.style.left = `${Math.max(16, Math.min(b.right - w, window.innerWidth - w - 16))}px`;
      menu.style.top = `${b.bottom + 8}px`;
    }
    if (show) (menu.querySelector('[aria-checked="true"]') || menu.querySelector('.surface-tile'))?.focus();
  }
  // Tippen außerhalb schließt den Reiter
  const onOutside = (event) => {
    if (!slots['surface-menu'].hidden && !event.target.closest?.('.surface-picker')) toggleSurfaceMenu(false);
  };
  document.addEventListener('pointerdown', onOutside);

  host.addEventListener('change', (event) => {
    const el = event.target;
    const obj = selected();
    if (!obj || !el.dataset.prop) return;
    const number = (min, max) => Math.min(max, Math.max(min, Number(el.value) || min));
    switch (el.dataset.prop) {
      case 'label': {
        const label = el.value.trim().toUpperCase().slice(0, 3);
        mutate(() => { obj.label = label && label !== obj.role ? label : undefined; });
        break;
      }
      case 'style': mutate(() => { obj.style = el.value; }); break;
      case 'kind': mutate(() => { obj.kind = el.value; }); break;
      case 'n': mutate(() => { obj.n = Math.round(number(1, 99)); }); break;
      case 'len': mutate(() => { obj.len = number(1, BOARD_MAX); }); break;
      case 'text': {
        const text = el.value.replace(/\s+$/, '');
        if (text) mutate(() => { obj.text = text; });
        else el.value = obj.text;
        break;
      }
      case 'box': mutate(() => { obj.box = el.checked; }); break;
      default: break;
    }
  });

  host.addEventListener('input', (event) => {
    const el = event.target;
    if (el.dataset.tagsearch !== undefined) {
      tagPicker.query = el.value;
      renderTagOptions();
      return;
    }
    if (el.dataset.goalie) {
      state.drill.goalie[el.dataset.goalie] = el.value === '' ? null : Math.max(0, Number(el.value));
      scheduleSave();
      return;
    }
    const key = el.dataset.field;
    if (!key) return;
    if (key === 'duration') state.drill.duration = el.value === '' ? null : Math.max(0, Number(el.value));
    else state.drill[key] = el.value;
    if (key === 'name') slots.title.textContent = state.drill.name || 'Ohne Namen';
    scheduleSave();
  });

  function onKeyDown(event) {
    if (document.querySelector('.dialog-backdrop')) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === 's') {
      event.preventDefault();
      event.target.blur?.();
      if (event.shiftKey) saveAs(); else save();
      return;
    }
    if (mod && key === 'p') { event.preventDefault(); exportPdf(true); return; }
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const nudgeBy = state.grid ? gridStep(ctx.s) : 0.25;
    if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (mod && key === 'y') { event.preventDefault(); redo(); }
    else if (mod && key === 'd') { event.preventDefault(); duplicateSelected(); }
    else if (key === 'delete' || key === 'backspace') { if (state.selectedId) { event.preventDefault(); deleteSelected(); } }
    else if (key === 'escape') {
      if (!slots['surface-menu'].hidden) { toggleSurfaceMenu(false); $('[data-ed="surface-menu"]').focus(); return; }
      setTool('select'); select(null);
    }
    else if (key === 'v' && !mod) setTool('select');
    else if (key === 'p' && !mod) setTool('ink');
    else if (key === 't' && !mod) setTool('text');
    else if (key === '0' && mod) { event.preventDefault(); resetZoom(); }
    else if (state.selectedId && key.startsWith('arrow')) {
      event.preventDefault();
      // Pfeiltasten bewegen in Bildschirmrichtung – im Hochformat umrechnen
      let [dx, dy] = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
      if (ctx.viewRot === -90) [dx, dy] = [-dy, dx];
      nudge(dx * nudgeBy, dy * nudgeBy);
    }
  }
  document.addEventListener('keydown', onKeyDown);


  // Eingabe in der Tag-Suche: Enter wählt den einzigen Treffer bzw. legt den Tag an
  host.addEventListener('keydown', (event) => {
    if (event.target.dataset?.tagsearch === undefined) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      tagPicker.open = false;
      renderTagPicker();
      $('[data-ed="tag-menu"]').focus();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const q = tagPicker.query.trim().toLowerCase();
    if (!q) return;
    const exact = taxo.tags.find((t) => t.name.toLowerCase() === q);
    const hits = taxo.tags.filter((t) => t.name.toLowerCase().includes(q));
    const pick = exact ?? (hits.length === 1 ? hits[0] : null);
    if (pick) {
      if (!(state.drill.tags ?? []).includes(pick.id)) toggleId('tags', pick.id);
      tagPicker.query = '';
      renderTagPicker();
      tagSlot.querySelector('[data-tagsearch]')?.focus();
    } else {
      createTagFromQuery();
    }
  });

  // Deckkraft des Hintergrundbilds: live zeigen, ein Rückgängig-Schritt pro Zug
  let bgBefore = null;
  host.addEventListener('input', (event) => {
    if (!event.target.matches('[data-bg-opacity]') || !step().background) return;
    bgBefore ??= snapshot();
    step().background.opacity = Number(event.target.value) / 100;
    renderView();
  });
  host.addEventListener('change', (event) => {
    if (!event.target.matches('[data-bg-opacity]') || !bgBefore) return;
    const before = bgBefore;
    bgBefore = null;
    commit(before);
  });

  renderAll();
  renderTagPicker();
  renderTeamPicker();
  if (draft) session.markDirty(); else $('[data-ed="save"]').disabled = true;

  return () => {
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('pointerdown', onOutside);
    stageObserver.disconnect();
    session.dispose();
  };
}
