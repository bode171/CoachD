// „Selbst anordnen“ in der Druckvorschau: Drills auf dem Blatt verschieben, tauschen, größer und kleiner ziehen.
// Ein Platz ist { p: Seite, x, y, w, h } im Raster COLS × ROWS (Hochformat) und steht am Plan-Eintrag (item.box).

import { icon } from '../icons.js';
import { esc } from '../ui.js';

export const COLS = 12;
export const ROWS = 24;
const MIN_W = 4;
const MIN_H = 5;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const hit = (a, b) => a.p === b.p && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const fits = (b) => b.w >= MIN_W && b.h >= MIN_H && b.x >= 0 && b.y >= 0 && b.x + b.w <= COLS && b.y + b.h <= ROWS;
const byPlace = (a, b) => a[1].p - b[1].p || a[1].y - b[1].y || a[1].x - b[1].x;

/** Werte aus Dateien absichern. */
function clean(box) {
  const n = (v, min, max) => clamp(Math.round(Number(v)) || 0, min, max);
  const w = n(box.w, MIN_W, COLS);
  const h = n(box.h, MIN_H, ROWS);
  return { p: n(box.p, 0, 99), x: n(box.x, 0, COLS - w), y: n(box.y, 0, ROWS - h), w, h };
}

/** Ausgangslage: die Plätze des normalen Layouts „perPage pro Seite“. */
export function slotBoxes(ids, perPage) {
  const cols = perPage <= 3 ? 1 : perPage <= 8 ? 2 : 3;
  const w = COLS / cols;
  const h = ROWS / Math.ceil(perPage / cols);
  return new Map(ids.map((id, i) => {
    const at = i % perPage;
    return [id, { p: Math.floor(i / perPage), x: (at % cols) * w, y: Math.floor(at / cols) * h, w, h }];
  }));
}

/** Freier Platz ab der gewünschten Stelle: darunter, sonst auf derselben Seite, sonst auf den nächsten. */
function freePlace(box, placed) {
  const free = (b) => fits(b) && !placed.some((o) => hit(b, o));
  for (let y = box.y; y <= ROWS - box.h; y += 1) if (free({ ...box, y })) return { ...box, y };
  for (let p = box.p; ; p += 1) {
    for (let y = 0; y <= ROWS - box.h; y += 1) {
      for (let x = 0; x <= COLS - box.w; x += 1) if (free({ ...box, p, x, y })) return { ...box, p, x, y };
    }
  }
}

/** Alle Plätze überschneidungsfrei; fixedId bleibt, die anderen werden schmäler/niedriger oder rücken weiter. */
function settle(boxes, fixedId = null) {
  const fixed = boxes.get(fixedId);
  const placed = fixed ? [fixed] : [];
  const result = new Map(boxes);
  for (const [id, box] of [...boxes].filter(([id]) => id !== fixedId).sort(byPlace)) {
    let next = box;
    if (fixed && hit(box, fixed)) {
      const right = fixed.x + fixed.w;
      const below = fixed.y + fixed.h;
      next = [
        { ...box, w: fixed.x - box.x },
        { ...box, x: right, w: box.x + box.w - right },
        { ...box, h: fixed.y - box.y },
        { ...box, y: below, h: box.y + box.h - below },
      ].filter((b) => fits(b) && !placed.some((o) => hit(b, o))).sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? box;
    }
    if (placed.some((o) => hit(next, o))) next = freePlace(next, placed);
    placed.push(next);
    result.set(id, next);
  }
  // Leere Seiten fallen weg
  const used = [...new Set(placed.map((b) => b.p))].sort((a, b) => a - b);
  for (const [id, b] of result) result.set(id, { ...b, p: used.indexOf(b.p) });
  return result;
}

/** Gespeicherte Plätze eines Plans; neue Drills kommen auf den ersten freien Platz. null = nichts gespeichert. */
export function savedBoxes(blocks) {
  if (!blocks.some((b) => b.box)) return null;
  const known = settle(new Map(blocks.filter((b) => b.box).map((b) => [b.id, clean(b.box)])));
  for (const b of blocks) {
    if (!known.has(b.id)) known.set(b.id, freePlace({ p: 0, x: 0, y: 0, w: COLS / 2, h: ROWS / 3 }, [...known.values()]));
  }
  return known;
}

/** Bedienfläche über einer Seite. area = { x, y, w, h, gap, vgap } in Punkten, page = { width, height }. */
export function arrangeLayer(page, p, boxes, blocks) {
  const { area } = page;
  const pct = (v, of) => `${((v / of) * 100).toFixed(3)}%`;
  const items = blocks.filter((b) => boxes.get(b.id).p === p).map((b) => {
    const box = boxes.get(b.id);
    const name = b.drill?.name || 'Ohne Namen';
    return `<div class="arrange-block" data-arrange="${esc(b.id)}" tabindex="0" role="group" aria-label="${esc(`${b.index}. ${name}. Pfeiltasten verschieben, mit Umschalttaste Größe ändern.`)}" `
      + `style="left:${pct(box.x, COLS)};top:${pct(box.y, ROWS)};width:${pct((box.w / COLS) * area.w - area.gap, area.w)};height:${pct((box.h / ROWS) * area.h - area.vgap, area.h)}">`
      + `<span class="arrange-block__move" data-arrange-move title="Verschieben">${icon('grip', 18)}</span>`
      + '<span class="arrange-block__size" data-arrange-size title="Größe ändern"></span></div>';
  }).join('');
  return `<div class="arrange-layer" data-page="${p}" style="left:${pct(area.x, page.width)};top:${pct(area.y, page.height)};width:${pct(area.w, page.width)};height:${pct(area.h, page.height)}">${items}</div>`;
}

/**
 * Ziehen und Tasten. root = scrollender Seitenbereich, getBoxes() liefert die aktuellen Plätze,
 * onChange(boxes, id) bekommt die neuen.
 */
export function mountArrange(root, { getBoxes, onChange }) {
  let drag = null;

  const same = (a, b) => ['p', 'x', 'y', 'w', 'h'].every((k) => a[k] === b[k]);
  function apply(id, box) {
    const boxes = getBoxes();
    if (same(boxes.get(id), box)) return;
    onChange(settle(new Map(boxes).set(id, box), id), id);
  }

  /** Wohin würde losgelassen? { box, swap } */
  function target() {
    const { box, size, cellW, cellH, id, x, y } = drag;
    const dx = Math.round((x - drag.startX) / cellW);
    if (size) {
      const dy = Math.round((y - drag.startY + root.scrollTop - drag.scroll) / cellH);
      return { box: { ...box, w: clamp(box.w + dx, MIN_W, COLS - box.x), h: clamp(box.h + dy, MIN_H, ROWS - box.y) } };
    }
    const inside = (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    if (inside(drag.newPage.getBoundingClientRect())) return { box: { ...box, p: Number(drag.newPage.dataset.page), x: 0, y: 0 }, newPage: true };
    const other = [...root.querySelectorAll('[data-arrange]')].find((el) => el !== drag.el && inside(el.getBoundingClientRect()));
    if (other) return { box: getBoxes().get(other.dataset.arrange), swap: other };
    const layer = [...root.querySelectorAll('.arrange-layer')].find((el) => inside(el.closest('.pdf-sheet').getBoundingClientRect()));
    if (!layer) return null;
    const r = layer.getBoundingClientRect();
    return { box: { ...box, p: Number(layer.dataset.page),
      x: clamp(Math.round((x - drag.grabX - r.left) / cellW), 0, COLS - box.w),
      y: clamp(Math.round((y - drag.grabY - r.top) / cellH), 0, ROWS - box.h) }, id };
  }

  function show() {
    const { ghost, mark } = drag;
    const to = target();
    for (const el of root.querySelectorAll('.is-target')) el.classList.remove('is-target');
    if (drag.size) {
      ghost.style.width = `${Math.max(40, drag.rect.width + drag.x - drag.startX)}px`;
      ghost.style.height = `${Math.max(40, drag.rect.height + drag.y - drag.startY + root.scrollTop - drag.scroll)}px`;
    } else {
      ghost.style.transform = `translate(${drag.x - drag.startX}px, ${drag.y - drag.startY + root.scrollTop - drag.scroll}px)`;
    }
    mark.hidden = !to || Boolean(to.swap) || Boolean(to.newPage);
    if (to?.swap) to.swap.classList.add('is-target');
    else if (to?.newPage) drag.newPage.classList.add('is-target');
    else if (to) {
      root.querySelector(`.arrange-layer[data-page="${to.box.p}"]`).append(mark);
      Object.assign(mark.style, { left: `${(to.box.x / COLS) * 100}%`, top: `${(to.box.y / ROWS) * 100}%`, width: `${(to.box.w / COLS) * 100}%`, height: `${(to.box.h / ROWS) * 100}%` });
    }
  }

  /** Am oberen/unteren Rand mitscrollen. */
  function tick() {
    if (!drag) return;
    const r = root.getBoundingClientRect();
    const step = drag.y < r.top + 50 ? -10 : drag.y > r.bottom - 50 ? 10 : 0;
    if (step && drag.ghost) {
      const before = root.scrollTop;
      root.scrollTop += step;
      if (root.scrollTop !== before) show();
    }
    drag.frame = requestAnimationFrame(tick);
  }

  function begin() {
    const { el, rect } = drag;
    const sheet = el.closest('.pdf-sheet');
    const page = sheet.querySelector('.pdf-page');
    const s = sheet.getBoundingClientRect();
    const k = page.viewBox.baseVal.width / s.width;
    // Mitziehendes Bild: der Ausschnitt der Seite mit diesem Drill
    const ghost = document.createElement('div');
    ghost.className = 'arrange-ghost';
    Object.assign(ghost.style, { left: `${rect.left - s.left}px`, top: `${rect.top - s.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    const copy = page.cloneNode(true);
    copy.classList.replace('pdf-page', 'arrange-ghost__page');
    copy.setAttribute('viewBox', [(rect.left - s.left) * k, (rect.top - s.top) * k, rect.width * k, rect.height * k].join(' '));
    copy.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    ghost.append(copy);
    sheet.append(ghost);
    sheet.classList.add('is-source');
    el.classList.add('is-moving');
    drag.ghost = ghost;
    drag.mark = document.createElement('div');
    drag.mark.className = 'arrange-mark';
    root.classList.add('is-dragging');
  }

  function stop() {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.ghost?.remove();
    drag.mark?.remove();
    drag.el.classList.remove('is-moving');
    root.classList.remove('is-dragging');
    for (const el of root.querySelectorAll('.is-target, .is-source')) el.classList.remove('is-target', 'is-source');
    drag = null;
  }

  root.addEventListener('pointerdown', (event) => {
    const el = event.target.closest('[data-arrange]');
    if (!el || drag || event.button !== 0) return;
    const size = Boolean(event.target.closest('[data-arrange-size]'));
    // Finger und Pencil ziehen am Griff, sonst ließe sich die Vorschau nicht mehr scrollen
    if (event.pointerType !== 'mouse' && !size && !event.target.closest('[data-arrange-move]')) return;
    event.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture(event.pointerId);
    const layer = el.parentElement.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    drag = {
      el, id: el.dataset.arrange, size, rect, pointer: event.pointerId, box: getBoxes().get(el.dataset.arrange),
      cellW: layer.width / COLS, cellH: layer.height / ROWS, scroll: root.scrollTop,
      startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
      grabX: event.clientX - rect.left, grabY: event.clientY - rect.top, newPage: root.querySelector('.arrange-new'),
    };
    drag.frame = requestAnimationFrame(tick);
  });
  root.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.ghost) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 5) return;
      begin();
    }
    show();
  });
  root.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { id, box } = drag;
    const to = drag.ghost ? target() : null;
    stop();
    if (!to) return;
    if (to.swap) onChange(new Map(getBoxes()).set(id, to.box).set(to.swap.dataset.arrange, box), id);
    else apply(id, to.box);
  });
  root.addEventListener('pointercancel', stop);

  root.addEventListener('keydown', (event) => {
    const el = event.target.closest('[data-arrange]');
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!el || !step || drag) return;
    event.preventDefault();
    const box = getBoxes().get(el.dataset.arrange);
    apply(el.dataset.arrange, event.shiftKey
      ? { ...box, w: clamp(box.w + step[0], MIN_W, COLS - box.x), h: clamp(box.h + step[1], MIN_H, ROWS - box.y) }
      : { ...box, x: clamp(box.x + step[0], 0, COLS - box.w), y: clamp(box.y + step[1], 0, ROWS - box.h) });
  });
}
