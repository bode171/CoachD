// CoachThem-Plan (PDF) übernehmen: lesen, Vorschau zum Korrigieren, dann Plan + Drills anlegen.

import { parseCoachThemPdf } from './coachthem.js';
import { PdfError } from './pdf/reader.js';
import { newDrill } from './drill/model.js';
import { attachBackground, imageFromPixels } from './drill/background.js';
import { newItem, newPlan } from './plan/model.js';
import * as store from './store.js';
import { esc, formDialog } from './ui.js';

const field = (label, control) =>
  `<label class="field"><span class="field__label">${esc(label)}</span>${control}</label>`;

const norm = (s) => String(s ?? '').trim().toLowerCase();

function summary(d) {
  const parts = [];
  if (d.description) parts.push('Beschreibung');
  const cp = d.coachingPoints ? d.coachingPoints.split('\n').length : 0;
  if (cp) parts.push(`${cp} Coaching ${cp === 1 ? 'Point' : 'Points'}`);
  if (d.image) parts.push('Zeichnung');
  return parts.join(' · ') || 'Nur Name und Zeit';
}

function previewBody(plan, drills, existing) {
  const rows = drills.map((d, i) => {
    const same = existing.get(norm(d.name));
    return `<div class="ct-row">
      <input type="checkbox" class="ct-row__use" name="use-${i}" value="1" checked aria-label="Drill übernehmen">
      <div class="ct-row__thumb">${d.preview ? `<img src="${d.preview}" alt="">` : ''}</div>
      <div class="ct-row__main">
        <div class="ct-row__fields">
          <input class="input" type="text" name="name-${i}" value="${esc(d.name)}" aria-label="Name">
          <input class="input ct-row__min" type="number" min="0" max="300" inputmode="numeric" name="min-${i}" value="${esc(d.minutes ?? '')}" aria-label="Minuten">
          <span class="ct-row__unit">Min.</span>
        </div>
        <div class="ct-row__info">${esc(summary(d))}</div>
        ${same ? `<select class="input input--sm ct-row__mode" name="mode-${i}">
            <option value="existing">Vorhandenen Drill „${esc(same.name)}“ verwenden</option>
            <option value="new">Als neuen Drill anlegen</option>
          </select>` : ''}
      </div>
    </div>`;
  }).join('');
  return `<div class="field-row">${field('Name', `<input class="input" type="text" name="name" value="${esc(plan.title)}">`)}`
    + `${field('Datum', `<input class="input" type="date" name="date" value="${esc(plan.date)}">`)}</div>`
    + `<div class="field-row">${field('Beginn', `<input class="input" type="time" name="startTime" value="${esc(plan.startTime)}">`)}`
    + `${field('Eiszeit (Min.)', `<input class="input" type="number" min="0" max="300" inputmode="numeric" name="iceTime" value="${esc(plan.duration ?? '')}">`)}</div>`
    + `<div class="field__label ct-head">Drills (${drills.length})</div><div class="ct-list">${rows}</div>`
    + '<p class="dialog__note">Zeichnungen kommen als Bild in den Drill. Du kannst darauf weiterzeichnen.</p>';
}

/** Neuer Drill aus einem gelesenen CoachThem-Drill (Zeichnung als Hintergrundbild). */
function drillFrom(d, name, minutes) {
  const drill = newDrill();
  drill.name = name;
  drill.description = d.description;
  drill.coachingPoints = d.coachingPoints;
  if (Number.isFinite(minutes) && minutes > 0) drill.duration = minutes;
  if (d.image) {
    const step = drill.steps[0];
    step.surface = 'blank';
    step.orientation = d.image.w >= d.image.h ? 'landscape' : 'portrait';
    attachBackground(drill, step, d.image);
  }
  return drill;
}

/**
 * PDF-Datei übernehmen. Liefert { kind: 'plan' | 'drill', id, name, drills } oder null (abgebrochen).
 * Fehler beim Lesen kommen als PdfError mit verständlicher Meldung.
 */
export async function importCoachThemPdf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let plan;
  try {
    plan = await parseCoachThemPdf(bytes);
  } catch (err) {
    if (err instanceof PdfError) throw err;
    console.error(err);
    throw new PdfError('Die PDF konnte nicht gelesen werden.');
  }

  // Zeichnungen umwandeln (JPEG wie beim Bild-Import)
  const drills = [];
  for (const d of plan.drills) {
    let image = null;
    if (d.image) {
      try {
        image = await imageFromPixels(await d.image.load());
      } catch (err) {
        console.warn('Zeichnung nicht lesbar', err);
      }
    }
    drills.push({ ...d, image, preview: image?.src ?? '' });
  }

  // Einzelner Drill: direkt anlegen, im Editor kann man alles anpassen
  if (plan.single) {
    const d = drills[0];
    const drill = drillFrom(d, d.name || 'CoachThem-Drill', d.minutes);
    await store.drills.put(drill);
    return { kind: 'drill', id: drill.id, name: drill.name, drills: 1 };
  }

  const existing = new Map((await store.drills.all()).map((d) => [norm(d.name), d]));
  const result = await formDialog({
    title: 'CoachThem-Plan übernehmen',
    body: previewBody(plan, drills, existing),
    confirmLabel: 'Übernehmen',
    wide: true,
  });
  if (!result) return null;
  const v = result.values;

  const created = [];
  const items = [];
  drills.forEach((d, i) => {
    if (v[`use-${i}`] !== '1') return;
    const name = String(v[`name-${i}`] ?? d.name).trim() || d.name;
    const minutes = Number(v[`min-${i}`]);
    const same = existing.get(norm(d.name));
    let drill;
    if (same && v[`mode-${i}`] === 'existing') drill = same;
    else {
      drill = drillFrom(d, name, minutes);
      created.push(drill);
    }
    const item = newItem(drill);
    if (Number.isFinite(minutes) && v[`min-${i}`] !== '') item.minutes = minutes;
    items.push(item);
  });

  const iceTime = Number(v.iceTime);
  const p = newPlan({
    name: String(v.name ?? '').trim() || plan.title || 'CoachThem-Plan',
    date: v.date ?? '',
    startTime: v.startTime ?? '',
    iceTime: v.iceTime !== '' && Number.isFinite(iceTime) ? iceTime : null,
    items,
  });
  if (created.length) await store.drills.putAll(created);
  await store.plans.put(p);
  return { kind: 'plan', id: p.id, name: p.name, drills: items.length, isTemplate: false };
}
