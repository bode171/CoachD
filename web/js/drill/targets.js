// Schussziele: kleines Tor von vorne (Blick des Schützen), Ziele in der Reihenfolge der Schüsse.
// Gespeichert als Liste von Zonen, z. B. ['tl', '5h', 'br'] – im Drill (drill.targets) oder
// abweichend nur für einen Plan (item.targets).

import { icon } from '../icons.js';
import { esc, formDialog } from '../ui.js';

const ZONES = [
  { id: 'tl', label: 'Oben links', x: -0.67, y: -0.98 },
  { id: 'tr', label: 'Oben rechts', x: 0.67, y: -0.98 },
  { id: 'al', label: 'Unter dem Arm links', x: -0.52, y: -0.58 },
  { id: 'ar', label: 'Unter dem Arm rechts', x: 0.52, y: -0.58 },
  { id: 'bl', label: 'Unten links', x: -0.67, y: -0.18 },
  { id: '5h', label: '5-Hole', x: 0, y: -0.18 },
  { id: 'br', label: 'Unten rechts', x: 0.67, y: -0.18 },
];
const MAX_TARGETS = 9;
const BOX = { x: -1.05, y: -1.36, w: 2.1, h: 1.46 };
export const GOAL_RATIO = BOX.w / BOX.h;

const known = (list) => (list ?? []).filter((id) => ZONES.some((z) => z.id === id));

/** Ziele eines Plan-Eintrags: eigene, sonst die des Drills. */
export const targetsOf = (item, drill) => known(item?.targets ?? drill?.targets);

/** „1 Oben links · 2 5-Hole“ */
export const targetsText = (list) => known(list).map((id, i) => `${i + 1} ${ZONES.find((z) => z.id === id).label}`).join(' · ');

/** Kleines Tor mit nummerierten Zielen als SVG (Farben fest: Eis und Papier sind immer hell). */
export function goalSvg(list) {
  const targets = known(list);
  const net = [-0.6, -0.3, 0, 0.3, 0.6].map((x) => `M${x} -1.2V0`).join('') + [-0.9, -0.6, -0.3].map((y) => `M-0.9 ${y}H0.9`).join('');
  const marks = ZONES.map((z) => {
    const nums = targets.map((id, i) => (id === z.id ? i + 1 : 0)).filter(Boolean).join(',');
    if (!nums) return '';
    const half = 0.19 + (nums.length - 1) * 0.05;
    const x = Math.max(-1.02 + half, Math.min(1.02 - half, z.x));
    return `<rect x="${(x - half).toFixed(3)}" y="${(z.y - 0.19).toFixed(3)}" width="${(half * 2).toFixed(3)}" height="0.38" rx="0.19" fill="#D70015" stroke="#FFFFFF" stroke-width="0.03"/>`
      + `<text x="${x.toFixed(3)}" y="${(z.y + 0.1).toFixed(3)}" font-size="0.28" font-weight="700" fill="#FFFFFF" text-anchor="middle">${nums}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${BOX.x} ${BOX.y} ${BOX.w} ${BOX.h}">`
    + `<rect x="${BOX.x}" y="${BOX.y}" width="${BOX.w}" height="${BOX.h}" fill="#FFFFFF"/>`
    + `<rect x="-0.9" y="-1.2" width="1.8" height="1.2" fill="#F5F6F8"/><path d="${net}" fill="none" stroke="#D5D9E0" stroke-width="0.012"/>`
    // Goalie als graue Figur: zeigt 5-Hole und Lücken unter den Armen
    + '<g fill="#B4BAC4"><circle cx="0" cy="-1.02" r="0.12"/><rect x="-0.25" y="-0.9" width="0.5" height="0.5" rx="0.14"/>'
    + '<path d="M-0.2 -0.86L-0.5 -0.84L-0.42 -0.7L-0.2 -0.72ZM0.2 -0.86L0.5 -0.84L0.42 -0.7L0.2 -0.72Z"/>'
    + '<path d="M-0.24 -0.46L-0.06 -0.46L-0.2 0L-0.44 0ZM0.24 -0.46L0.06 -0.46L0.2 0L0.44 0Z"/></g>'
    + `<line x1="${BOX.x}" y1="0" x2="${BOX.x + BOX.w}" y2="0" stroke="#C7CCD4" stroke-width="0.02"/>`
    + `<path d="M-0.94 0V-1.24H0.94V0" fill="none" stroke="#D70015" stroke-width="0.07" stroke-linejoin="round"/>${marks}</svg>`;
}

/** Knopf mit kleinem Tor (oder „Schussziele“, solange keine gesetzt sind). attrs: z. B. 'data-ed="targets"'. */
export function targetsButton(list, attrs) {
  const targets = known(list);
  return `<button type="button" class="targets-btn${targets.length ? ' has-goal' : ''}" ${attrs} title="Schussziele ändern">`
    + (targets.length ? `${goalSvg(targets)}<span>${esc(targetsText(targets))}</span>` : `${icon('plus', 14)}<span>Schussziele</span>`) + '</button>';
}

/**
 * Ziele antippen, Reihenfolge = Nummern. resetLabel: zusätzlicher Knopf „wie im Drill“.
 * Liefert die neue Liste, 'reset' oder null (Abbrechen).
 */
export async function editTargets({ list, hint, resetLabel = '' }) {
  let targets = known(list);
  const result = formDialog({
    title: 'Schussziele',
    body: `<p class="dialog__text">${esc(hint)}</p><div class="goal-pick"><div data-goal></div>${ZONES.map((z) =>
      `<button type="button" class="goal-pick__zone" data-zone="${z.id}" title="${esc(z.label)}" aria-label="${esc(z.label)}" `
      + `style="left:${(((z.x - BOX.x) / BOX.w) * 100).toFixed(1)}%;top:${(((z.y - BOX.y) / BOX.h) * 100).toFixed(1)}%"></button>`).join('')}</div>`
      + '<p class="goal-pick__text" data-goal-text aria-live="polite"></p><div class="goal-pick__tools">'
      + '<button type="button" class="btn btn--secondary btn--sm" data-goal-do="back">Letztes entfernen</button>'
      + '<button type="button" class="btn btn--secondary btn--sm" data-goal-do="clear">Alle entfernen</button></div>',
    confirmLabel: 'Übernehmen',
    extra: resetLabel ? [{ value: 'reset', label: resetLabel, variant: 'ghost' }] : [],
  });
  const box = [...document.querySelectorAll('.dialog__body')].at(-1);
  const draw = () => {
    box.querySelector('[data-goal]').innerHTML = goalSvg(targets);
    box.querySelector('[data-goal-text]').textContent = targetsText(targets) || 'Noch keine Ziele';
    for (const b of box.querySelectorAll('[data-goal-do]')) b.disabled = !targets.length;
    for (const b of box.querySelectorAll('[data-zone]')) b.classList.toggle('is-set', targets.includes(b.dataset.zone));
  };
  box.addEventListener('click', (event) => {
    const zone = event.target.closest('[data-zone]')?.dataset.zone;
    const action = event.target.closest('[data-goal-do]')?.dataset.goalDo;
    if (zone && targets.length < MAX_TARGETS) targets = [...targets, zone];
    else if (action) targets = action === 'back' ? targets.slice(0, -1) : [];
    else return;
    draw();
  });
  draw();
  const answer = await result;
  if (!answer) return null;
  return answer.action === 'reset' ? 'reset' : targets;
}
