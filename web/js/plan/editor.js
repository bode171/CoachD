// Plan-Editor: Drills aus der Bibliothek in den Plan ziehen (Maus, Finger, Pencil),
// Reihenfolge ändern, Minuten festlegen, Gesamtzeit und Goalie-Check.

import { icon } from '../icons.js';
import * as store from '../store.js';
import * as tax from '../taxonomy.js';
import { mountTagPicker, tagFilterChips } from '../tag-tools.js';
import { openAddDialog } from './add-dialog.js';
import { confirmDialog, esc, formDialog, toast } from '../ui.js';
import { createDocSession } from '../doc-session.js';
import { openPdfExport } from '../pdf/export.js';
import { planDoc } from '../pdf/layout.js';
import { sharePlan } from '../exchange.js';
import { surfaceLabel, upgradeDrill } from '../drill/model.js';
import { stepSvg } from '../drill/render.js';
import { editTargets, targetsButton, targetsOf } from '../drill/targets.js';
import {
  addMinutes, duplicatePlan, goalieCheck, itemGoalieLoad, newItem, planFromTemplate, templateFromPlan, totalMinutes,
} from './model.js';

const HISTORY_LIMIT = 100;
const DRAG_THRESHOLD = 5;
// Breite der Drill-Liste (Balken zwischen Plan und Liste)
const LIB_WIDTH = { key: 'planLibraryWidth', def: 340, min: 300, max: 760, plan: 420 };
const HOVER_DELAY_MS = 250;

export function planEditorSkeleton() {
  return '<div class="editor-host" data-plan-editor><p class="editor-loading">Plan wird geladen …</p></div>';
}

const iconButton = (name, title, action, extraClass = '') =>
  `<button type="button" class="icon-btn ${extraClass}" data-pe="${action}" title="${esc(title)}" aria-label="${esc(title)}">${icon(name, 20)}</button>`;

const field = (label, control, extraClass = '') =>
  `<label class="field ${extraClass}"><span class="field__label">${esc(label)}</span>${control}</label>`;

function layoutHtml(plan, teams) {
  const teamOptions = ['<option value="">Kein Team</option>', ...teams.map((t) =>
    `<option value="${esc(t.id)}">${esc(t.name)}</option>`)].join('');
  const dated = plan.isTemplate ? '' : field('Datum', '<input class="input" type="date" data-pf="date">')
    + field('Team', `<select class="input" data-pf="teamId">${teamOptions}</select>`);
  return `<div class="editor plan-editor${plan.isTemplate ? ' is-template' : ''}">
    <header class="editor__top">
      <button type="button" class="btn btn--ghost editor__back" data-pe="back">${icon('chevron-left', 18)}<span>Plans</span></button>
      <div class="editor__heading"><div class="editor__title" data-slot="title"></div><div class="editor__status" data-slot="status">Gesichert</div></div>
      <div class="editor__actions">
        ${iconButton('undo', 'Rückgängig (Strg+Z)', 'undo')}
        ${iconButton('redo', 'Wiederholen (Strg+Y)', 'redo')}
        <span class="editor__divider"></span>
        ${plan.isTemplate
          ? '<button type="button" class="btn btn--secondary btn--sm" data-pe="from-template">Plan aus Vorlage</button>'
          : '<button type="button" class="btn btn--secondary btn--sm plan-editor__tpl" data-pe="as-template">Als Vorlage sichern</button>'}
        ${iconButton('share', 'Teilen / als .plan-Datei exportieren', 'share')}
        ${iconButton('print', 'Drucken (Strg+P)', 'print')}
        ${iconButton('pdf', 'Als PDF sichern', 'pdf')}
        ${iconButton('trash', plan.isTemplate ? 'Vorlage löschen' : 'Plan löschen', 'delete-plan', 'icon-btn--danger')}
        <button type="button" class="btn btn--secondary btn--sm plan-editor__lib-toggle" data-pe="toggle-library">${icon('plus', 16)}<span>Drills</span></button>
        <button type="button" class="btn btn--secondary btn--sm" data-pe="save-as" title="Sichern als … (Strg+Umschalt+S)">Sichern als …</button>
        <button type="button" class="btn btn--primary" data-pe="save" title="Sichern (Strg+S)">Sichern</button>
      </div>
    </header>
    <div class="plan-body">
      <main class="plan-main" data-slot="main">
        <div class="plan-sheet">
          ${plan.isTemplate ? '<div class="plan-badge">Vorlage</div>' : ''}
          <div class="plan-sheet__head">
            <input class="plan-name" data-pf="name" aria-label="Name des Plans" placeholder="Name des Plans" autocomplete="off">
            <button type="button" class="btn btn--primary" data-pe="open-add">${icon('plus', 18)}<span>Hinzufügen</span></button>
          </div>
          <div class="plan-fields">
            ${dated}
            ${field('Beginn', '<input class="input" type="time" data-pf="startTime">')}
            ${field('Eiszeit (Min.)', '<input class="input" type="number" min="0" max="300" inputmode="numeric" data-pf="iceTime">')}
          </div>
          <div class="field plan-tags"><span class="field__label">Tags</span><div class="tag-picker" data-slot="tag-picker"></div></div>
          ${field('Notizen', '<textarea class="input textarea" rows="2" data-pf="notes" placeholder="Ziele, Material, Hinweise ans Trainerteam …"></textarea>', 'plan-notes')}
        </div>
        <div class="plan-summary" data-slot="summary"></div>
        <ol class="plan-items" data-slot="items" aria-label="Drills im Plan"></ol>
        <section class="goalie-check" data-slot="goalie" aria-label="Goalie-Check"></section>
      </main>
      <aside class="plan-library" aria-label="Drill-Bibliothek">
        <div class="plan-split" data-split role="separator" aria-orientation="vertical" tabindex="0"
          aria-label="Breite der Drill-Liste" title="Ziehen: Breite ändern. Doppelklick: zurücksetzen"></div>
        <div class="plan-library__head">
          <h2 class="plan-library__title">Drills</h2>
          <button type="button" class="icon-btn icon-btn--sm plan-library__close" data-pe="toggle-library" aria-label="Bibliothek schließen">${icon('close', 18)}</button>
        </div>
        <label class="search search--sm">${icon('search', 14)}<span class="visually-hidden">Drills suchen</span>
          <input type="search" data-pe-search placeholder="Name, Tags …" autocomplete="off" spellcheck="false"></label>
        <div class="plan-library__filters" data-slot="lib-filters"></div>
        <div class="plan-library__tags" data-slot="lib-tags" role="group" aria-label="Nach Tags filtern"></div>
        <button type="button" class="btn btn--ghost btn--sm plan-library__reset" data-pe="lib-reset" hidden>Tags zurücksetzen</button>
        <p class="plan-library__hint">Ziehen oder + tippen. Auf dem iPad: antippen für die große Ansicht, am Griff ziehen.</p>
        <ul class="plan-library__list" data-slot="library"></ul>
      </aside>
    </div>
    <div class="lib-preview" data-slot="preview" hidden></div>
  </div>`;
}

export async function mountPlanEditor(root, planId) {
  const host = root.querySelector('[data-plan-editor]');
  const [taxo, storedPlan, drillList, savedLibWidth] = await Promise.all([
    tax.load(), planId ? store.plans.get(planId) : null, store.drills.all(), store.meta.get(LIB_WIDTH.key),
  ]);
  if (!storedPlan) {
    host.innerHTML = '<div class="editor-missing"><h1 class="page__title">Plan nicht gefunden</h1>'
      + '<p class="page__subtitle">Vielleicht wurde er gelöscht.</p><a class="btn btn--primary" href="#/plans">Zu den Plans</a></div>';
    return undefined;
  }
  const plan = storedPlan;
  plan.items ??= [];
  plan.tags ??= [];
  const FIELDS = ['name', 'date', 'teamId', 'tags', 'startTime', 'iceTime', 'notes', 'items'];

  // ── Sichern (erst mit „Sichern“, vorher nur Notfall-Entwurf) ──
  let deleted = false;
  const session = createDocSession({
    kind: 'plan',
    id: plan.id,
    label: () => plan.name || 'Ohne Namen',
    getData: () => Object.fromEntries(FIELDS.map((k) => [k, plan[k]])),
    save: () => save(),
    onStatus: (dirty) => {
      const status = host.querySelector('[data-slot="status"]');
      if (status) {
        status.textContent = dirty ? 'Nicht gesichert' : 'Gesichert';
        status.classList.toggle('is-dirty', dirty);
      }
      const btn = host.querySelector('[data-pe="save"]');
      if (btn) btn.disabled = !dirty;
    },
  });
  const draft = await session.takeDraft(plan.updatedAt);
  if (draft) Object.assign(plan, draft);
  const drills = new Map(drillList.map((d) => [d.id, upgradeDrill(d)]));
  const tagById = new Map(taxo.tags.map((t) => [t.id, t]));
  const teamById = new Map(taxo.teams.map((t) => [t.id, t]));

  host.innerHTML = layoutHtml(plan, taxo.teams);
  const $ = (sel) => host.querySelector(sel);
  const editorEl = $('.plan-editor');
  const main = $('[data-slot="main"]');
  const slots = {
    title: $('[data-slot="title"]'),
    status: $('[data-slot="status"]'),
    summary: $('[data-slot="summary"]'),
    items: $('[data-slot="items"]'),
    goalie: $('[data-slot="goalie"]'),
    library: $('[data-slot="library"]'),
    libFilters: $('[data-slot="lib-filters"]'),
    libTags: $('[data-slot="lib-tags"]'),
    libReset: $('[data-pe="lib-reset"]'),
    preview: $('[data-slot="preview"]'),
  };
  const libSearch = $('[data-pe-search]');
  const lib = { q: '', teamOnly: Boolean(plan.teamId), tags: new Set() };

  async function save() {
    if (deleted) return;
    plan.updatedAt = new Date().toISOString();
    try {
      await store.plans.put(plan);
      await session.markSaved();
      toast(plan.isTemplate ? 'Vorlage gesichert' : 'Plan gesichert');
    } catch (err) {
      console.error(err);
      toast('Sichern fehlgeschlagen');
    }
  }
  const scheduleSave = () => session.markDirty();

  /** Kopie mit neuem Namen (und Datum/Team) – das Original bleibt, wie es zuletzt gesichert war. */
  async function saveAs() {
    const teamOptions = ['<option value="">Kein Team</option>', ...taxo.teams.map((t) =>
      `<option value="${esc(t.id)}"${t.id === plan.teamId ? ' selected' : ''}>${esc(t.name)}</option>`)].join('');
    const kind = plan.isTemplate ? '' : '<div class="field"><label class="field__label" for="dlg-kind">Sichern als</label>'
      + '<select class="input" id="dlg-kind" name="kind"><option value="plan">Plan (mit Datum)</option><option value="template">Vorlage</option></select></div>';
    const dated = plan.isTemplate ? '' : `<div class="field"><label class="field__label" for="dlg-date">Datum</label>`
      + `<input class="input" id="dlg-date" name="date" type="date" value="${esc(plan.date || '')}"></div>`
      + `<div class="field"><label class="field__label" for="dlg-team">Team</label><select class="input" id="dlg-team" name="teamId">${teamOptions}</select></div>`;
    const result = await formDialog({
      title: plan.isTemplate ? 'Vorlage sichern als …' : 'Plan sichern als …',
      body: `<div class="field"><label class="field__label" for="dlg-name">Name</label>`
        + `<input class="input" id="dlg-name" name="name" value="${esc(plan.name || '')}" autocomplete="off"></div>${kind}${dated}`
        + `<p class="dialog__text">Das Original bleibt so, wie es zuletzt gesichert wurde.</p>`,
      confirmLabel: 'Sichern',
    });
    if (!result) return;
    const { name, date, teamId } = result.values;
    if (result.values.kind === 'template') {
      const tpl = templateFromPlan(plan);
      tpl.name = (name ?? '').trim() || plan.name || 'Ohne Namen';
      await store.plans.put(tpl);
      toast(`Vorlage „${tpl.name}“ gesichert`);
      return;
    }
    const copy = duplicatePlan(plan);
    copy.name = (name ?? '').trim() || plan.name || 'Ohne Namen';
    if (!plan.isTemplate) { copy.date = date || ''; copy.teamId = teamId || null; }
    await store.plans.put(copy);
    await session.markSaved();
    toast(`„${copy.name}“ gesichert`);
    location.hash = `#/plan/${encodeURIComponent(copy.id)}`;
  }

  // ── Verlauf ──
  const undoStack = [];
  const redoStack = [];
  const snapshot = () => JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, plan[k]])));
  function commit(before) {
    if (before === snapshot()) return;
    undoStack.push(before);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0;
    renderAll();
    scheduleSave();
  }
  function mutate(fn) {
    const before = snapshot();
    fn();
    commit(before);
  }
  function restore(snap) {
    Object.assign(plan, JSON.parse(snap));
    renderAll();
    renderFields();
    renderTags();
    scheduleSave();
  }
  const undo = () => { if (undoStack.length) { redoStack.push(snapshot()); restore(undoStack.pop()); } };
  const redo = () => { if (redoStack.length) { undoStack.push(snapshot()); restore(redoStack.pop()); } };

  // ── Darstellung ──
  function renderFields() {
    for (const el of host.querySelectorAll('[data-pf]')) {
      const v = plan[el.dataset.pf];
      el.value = v ?? '';
    }
  }

  function drillMeta(drill) {
    const tags = (drill.tags ?? []).map((id) => tagById.get(id)).filter(Boolean).slice(0, 2);
    return [surfaceLabel(drill.steps[0]?.surface ?? 'full', drill.steps[0]), drill.ageGroup, ...tags.map((t) => t.name)].filter(Boolean).join(' · ');
  }

  function renderSummary() {
    const total = totalMinutes(plan);
    const ice = Number(plan.iceTime) || 0;
    const pct = ice ? Math.min(100, (total / ice) * 100) : 0;
    const over = ice && total > ice;
    const rest = ice - total;
    const status = !ice ? '' : over ? `${total - ice} Min. zu viel` : rest ? `${rest} Min. frei` : 'passt genau';
    const end = plan.startTime ? ` · ${plan.startTime}–${addMinutes(plan.startTime, Math.max(total, ice))}` : '';
    const check = goalieCheck(plan, drills);
    const badge = check.level === 'none' ? ''
      : `<a class="goalie-badge goalie-badge--${check.level}" href="#goalie-check" data-pe="goto-goalie">${icon(check.level === 'warn' ? 'alert' : 'check', 14)}`
        + `<span>Goalie-Check</span></a>`;
    slots.summary.innerHTML = `<div class="plan-total${over ? ' is-over' : ''}"><div class="plan-total__line">`
      + `<span class="plan-total__value">${total} Min.</span>`
      + `<span class="plan-total__of">${ice ? `von ${ice} Min. Eiszeit` : 'gesamt'}${esc(end)}</span>`
      + `<span class="plan-total__status">${esc(status)}</span>${badge}</div>`
      + (ice ? `<div class="plan-total__bar"><span style="width:${pct.toFixed(1)}%"></span></div>` : '')
      + '</div>';
  }

  function itemRow(item, index, startAt) {
    const drill = drills.get(item.drillId);
    const minutes = Number(item.minutes) || 0;
    const time = plan.startTime
      ? `<span class="plan-item__time">${esc(addMinutes(plan.startTime, startAt))}</span>`
      : `<span class="plan-item__index">${index + 1}</span>`;
    const grip = `<button type="button" class="plan-item__grip" data-drag="item" data-id="${esc(item.id)}" `
      + `title="Ziehen zum Verschieben (oder Pfeiltasten)" aria-label="Verschieben">${icon('grip', 18)}</button>`;
    if (!drill) {
      return `<li class="plan-item plan-item--missing" data-item="${esc(item.id)}">${grip}${time}`
        + '<div class="plan-item__main"><div class="plan-item__name">Drill gelöscht</div>'
        + '<div class="plan-item__meta">Dieser Drill ist nicht mehr in der Bibliothek.</div></div>'
        + `<button type="button" class="icon-btn icon-btn--sm icon-btn--danger" data-pe="remove" data-id="${esc(item.id)}" aria-label="Aus dem Plan entfernen">${icon('trash', 16)}</button></li>`;
    }
    const load = itemGoalieLoad(item, drill);
    const goalie = load.goalieWork || load.perRep
      ? `<span class="goalie-chip${load.goalieWork ? ' is-work' : ''}" title="${load.estimated ? 'geschätzt: 1 Durchgang pro Minute' : `${load.reps} Durchgänge à ${load.perRep}`}">`
        + `${icon('goalie', 12)}${load.perRep ? `${load.estimated ? '≈' : ''}${load.shots} Schüsse` : 'Goalie'}</span>`
      : '';
    return `<li class="plan-item" data-item="${esc(item.id)}">${grip}${time}`
      + `<div class="plan-item__thumb">${drill.steps[0] ? stepSvg(drill.steps[0], `pi${index}`, drill.images) : ''}</div>`
      + `<div class="plan-item__main"><a class="plan-item__name" href="#/drill/${encodeURIComponent(drill.id)}" title="Drill öffnen">${esc(drill.name || 'Ohne Namen')}</a>`
      + `<div class="plan-item__meta">${esc(drillMeta(drill))}${goalie}</div>`
      + `<input class="plan-item__note" data-item-note="${esc(item.id)}" value="${esc(item.note ?? '')}" placeholder="Notiz für diesen Drill" autocomplete="off">`
      + `${targetsButton(targetsOf(item, drill), `data-pe="targets" data-id="${esc(item.id)}"`)}</div>`
      + `<div class="stepper" role="group" aria-label="Minuten">`
      + `<button type="button" data-pe="minus" data-id="${esc(item.id)}" aria-label="Eine Minute weniger">${icon('minus', 14)}</button>`
      + `<input type="number" min="0" max="180" inputmode="numeric" data-item-min="${esc(item.id)}" value="${minutes}" aria-label="Minuten">`
      + `<span class="stepper__unit">Min.</span>`
      + `<button type="button" data-pe="plus" data-id="${esc(item.id)}" aria-label="Eine Minute mehr">${icon('plus', 14)}</button></div>`
      + `<button type="button" class="icon-btn icon-btn--sm plan-item__remove" data-pe="remove" data-id="${esc(item.id)}" title="Aus dem Plan entfernen" aria-label="Aus dem Plan entfernen">${icon('close', 16)}</button></li>`;
  }

  function renderItems() {
    if (!plan.items.length) {
      slots.items.innerHTML = '<li class="plan-empty">'
        + `<div class="plan-empty__icon">${icon('drills', 28)}</div><div class="plan-empty__title">Noch keine Drills im Plan</div>`
        + '<div class="plan-empty__text">Such nach Drills und Plans oder zieh Drills aus der Bibliothek hierher.</div>'
        + `<button type="button" class="btn btn--primary" data-pe="open-add">${icon('plus', 18)}<span>Hinzufügen</span></button></li>`;
      return;
    }
    let t = 0;
    slots.items.innerHTML = plan.items.map((item, i) => {
      const html = itemRow(item, i, t);
      t += Number(item.minutes) || 0;
      return html;
    }).join('');
  }

  function renderGoalie() {
    const check = goalieCheck(plan, drills);
    if (check.level === 'none') {
      slots.goalie.innerHTML = `<div class="goalie-check__head"><span class="goalie-check__icon">${icon('goalie', 18)}</span>`
        + '<h2 class="goalie-check__title">Goalie-Check</h2></div>'
        + '<p class="goalie-check__text">Noch kein Drill mit Goalie-Arbeit oder Schüssen im Plan.</p>';
      return;
    }
    const rows = check.rows.map((r) => `<tr><td>${esc(r.drill.name || 'Ohne Namen')}</td><td>${Number(r.item.minutes) || 0}</td>`
      + `<td>${r.load.perRep ? `${r.load.estimated ? '≈' : ''}${r.load.shots}` : '–'}</td>`
      + `<td>${esc(r.load.focus.join(', ') || (r.load.goalieWork ? 'Goalie-Bewegungen' : 'nur Schüsse'))}</td></tr>`).join('');
    slots.goalie.innerHTML = `<div class="goalie-check__head" id="goalie-check"><span class="goalie-check__icon goalie-check__icon--${check.level}">${icon(check.level === 'warn' ? 'alert' : 'check', 18)}</span>`
      + `<h2 class="goalie-check__title">Goalie-Check</h2><span class="goalie-check__summary">${esc(check.summary)}</span></div>`
      + (check.warnings.length
        ? `<ul class="goalie-check__warnings">${check.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`
        : '<p class="goalie-check__ok">Gute Mischung aus Schüssen und Goalie-Arbeit.</p>')
      + `<table class="goalie-table"><thead><tr><th>Drill</th><th>Min.</th><th>Schüsse</th><th>Goalie-Fokus</th></tr></thead><tbody>${rows}</tbody></table>`
      + (check.estimated ? '<p class="goalie-check__note">≈ geschätzt mit 1 Durchgang pro Minute. Genauer wird es mit Belastung und Pause im Drill (Bereich Goalie).</p>' : '')
      + (check.focus.length ? `<p class="goalie-check__note">Fokus im Training: ${esc(check.focus.join(', '))}</p>` : '');
  }

  function renderLibrary() {
    hidePreview();
    const team = teamById.get(plan.teamId);
    slots.libFilters.innerHTML = team
      ? `<button type="button" class="chip chip--tag" data-pe="team-only" aria-pressed="${lib.teamOnly}" style="--tag:${esc(team.color)}">`
        + `<span class="chip__dot"></span>Nur ${esc(team.name)}</button>`
      : '';
    // Nur Tags, die ein Drill auch hat; mehrere gewählte Tags müssen alle passen
    const used = new Set([...drills.values()].flatMap((d) => d.tags ?? []));
    const tags = taxo.tags.filter((t) => used.has(t.id) || lib.tags.has(t.id));
    const { scrollTop } = slots.libTags;
    const focused = slots.libTags.contains(document.activeElement) ? document.activeElement.dataset.value : null;
    slots.libTags.hidden = !tags.length;
    slots.libTags.innerHTML = tagFilterChips({ groups: taxo.groups, tags }, lib.tags, 'data-pe="lib-tag"');
    slots.libTags.scrollTop = scrollTop;
    if (focused) slots.libTags.querySelector(`[data-value="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    slots.libReset.hidden = !lib.tags.size;
    const q = lib.q.trim().toLowerCase();
    const inPlan = new Set(plan.items.map((it) => it.drillId));
    const list = [...drills.values()]
      .filter((d) => !(lib.teamOnly && team) || (d.teams ?? []).includes(team.id))
      .filter((d) => [...lib.tags].every((id) => d.tags?.includes(id)))
      .filter((d) => !q || [d.name, d.description, ...(d.tags ?? []).map((id) => tagById.get(id)?.name)]
        .filter(Boolean).join(' ').toLowerCase().includes(q))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    slots.library.innerHTML = list.length ? list.map((d, i) => `<li class="lib-card" data-drag="drill" data-id="${esc(d.id)}">`
      + `<span class="lib-card__grip" data-grip aria-hidden="true">${icon('grip', 16)}</span>`
      + `<div class="lib-card__thumb">${d.steps[0] ? stepSvg(d.steps[0], `lib${i}`, d.images) : ''}</div>`
      + `<div class="lib-card__main"><div class="lib-card__name">${esc(d.name || 'Ohne Namen')}</div>`
      + `<div class="lib-card__meta">${esc([d.duration ? `${d.duration} Min.` : '', drillMeta(d)].filter(Boolean).join(' · '))}</div>`
      + (inPlan.has(d.id) ? '<div class="lib-card__in">im Plan</div>' : '') + '</div>'
      + `<button type="button" class="icon-btn icon-btn--sm lib-card__add" data-pe="add" data-id="${esc(d.id)}" title="Ans Ende des Plans" aria-label="${esc(d.name)} hinzufügen">${icon('plus', 18)}</button></li>`).join('')
      : `<li class="plan-library__empty">${drills.size ? 'Keine passenden Drills.' : 'Noch keine Drills. Leg zuerst Drills in der Bibliothek an.'}</li>`;
  }

  function renderChrome() {
    slots.title.textContent = plan.name || 'Ohne Namen';
    $('[data-pe="undo"]').disabled = !undoStack.length;
    $('[data-pe="redo"]').disabled = !redoStack.length;
  }

  function renderAll() {
    renderChrome();
    renderSummary();
    renderItems();
    renderGoalie();
    renderLibrary();
  }

  // ── Aktionen ──
  const findItem = (id) => plan.items.find((it) => it.id === id);
  function addDrill(drillId, index = plan.items.length) {
    const drill = drills.get(drillId);
    if (!drill) return;
    mutate(() => { plan.items.splice(index, 0, newItem(drill)); });
    toast(`„${drill.name || 'Drill'}“ hinzugefügt`);
  }
  /** Fenster mit Suche, Tags und großer Vorschau für Drills und andere Plans. */
  let closeAdd = null;
  async function openAdd() {
    hidePreview();
    const plans = (await store.plans.all()).filter((p) => p.id !== plan.id);
    if (!host.isConnected || document.querySelector('.dialog-backdrop')) return;
    closeAdd = openAddDialog({
      drills,
      plans,
      taxo,
      countInPlan: (id) => plan.items.filter((it) => it.drillId === id).length,
      add: (items) => mutate(() => { plan.items.push(...items); }),
    });
  }
  function moveItem(id, toIndex) {
    const from = plan.items.findIndex((it) => it.id === id);
    if (from < 0) return;
    mutate(() => {
      const [item] = plan.items.splice(from, 1);
      plan.items.splice(Math.max(0, Math.min(toIndex, plan.items.length)), 0, item);
    });
  }
  /** Schussziele nur für diesen Plan; ohne eigene gelten die des Drills. */
  async function changeTargets(id) {
    const item = findItem(id);
    if (!item) return;
    const drill = drills.get(item.drillId);
    const answer = await editTargets({
      list: targetsOf(item, drill),
      hint: 'Blick des Schützen. Tippe die Ziele in der Reihenfolge der Schüsse an. Gilt nur für diesen Plan.',
      resetLabel: item.targets ? 'Wie im Drill' : '',
    });
    const current = findItem(id);
    if (!answer || !current || !host.isConnected) return;
    mutate(() => { if (answer === 'reset') delete current.targets; else current.targets = answer; });
  }
  function setMinutes(id, value) {
    const item = findItem(id);
    if (!item) return;
    const v = Math.max(0, Math.min(180, Math.round(Number(value) || 0)));
    mutate(() => { item.minutes = v; });
  }

  function leave() {
    location.hash = '#/plans';
  }

  function exportPdf(print = false) {
    const team = plan.teamId ? teamById.get(plan.teamId)?.name ?? '' : '';
    const fileName = [plan.isTemplate ? 'Vorlage' : plan.date, plan.name || 'Plan'].filter(Boolean).join(' ');
    openPdfExport({ doc: planDoc(plan, drills, team), fileName, allowLayout: true, print,
      onArrange: (boxes) => mutate(() => {
        for (const item of plan.items) { if (boxes) item.box = boxes.get(item.id); else delete item.box; }
      }) });
  }

  async function deletePlan() {
    const ok = await confirmDialog({
      title: plan.isTemplate ? 'Vorlage löschen?' : 'Plan löschen?',
      message: `„${plan.name || 'Ohne Namen'}“ wird endgültig gelöscht. Die Drills bleiben in der Bibliothek.`,
      confirmLabel: 'Löschen',
      danger: true,
    });
    if (!ok) return;
    deleted = true;
    await session.markSaved();
    await store.plans.remove(plan.id);
    toast(plan.isTemplate ? 'Vorlage gelöscht' : 'Plan gelöscht');
    location.hash = '#/plans';
  }

  async function saveAsTemplate() {
    const tpl = templateFromPlan(plan);
    await store.plans.put(tpl);
    toast(`Vorlage „${tpl.name}“ gesichert`);
  }

  async function planFromThisTemplate() {
    const p = planFromTemplate(plan);
    await store.plans.put(p);
    location.hash = `#/plan/${encodeURIComponent(p.id)}`;
  }

  // ── Große Vorschau: Maus darüber, auf dem iPad antippen ──
  let preview = null; // { id, tapped }
  let hoverTimer = 0;
  let hoverId = null;
  let pointerType = 'mouse'; // letzter Zeiger (click kennt pointerType nicht in jedem Safari)
  let justDragged = false;

  function hidePreview() {
    clearTimeout(hoverTimer);
    hoverId = null;
    if (!preview) return;
    preview = null;
    slots.preview.hidden = true;
    slots.preview.innerHTML = '';
    slots.library.querySelector('.lib-card.is-previewed')?.classList.remove('is-previewed');
  }

  function showPreview(card, tapped) {
    const d = drills.get(card.dataset.id);
    if (!d) return;
    hidePreview();
    preview = { id: d.id, tapped };
    hoverId = d.id;
    card.classList.add('is-previewed');
    const meta = [d.duration ? `${d.duration} Min.` : '', d.steps.length > 1 ? `${d.steps.length} Schritte` : '', drillMeta(d)].filter(Boolean).join(' · ');
    const text = (title, value) => (value?.trim()
      ? `<div class="lib-preview__label">${title}</div><p class="lib-preview__text">${esc(value.trim())}</p>` : '');
    const box = slots.preview;
    box.classList.toggle('is-tapped', tapped);
    box.innerHTML = `<h3 class="lib-preview__name">${esc(d.name || 'Ohne Namen')}</h3><div class="lib-preview__meta">${esc(meta)}</div>`
      + `<div class="lib-preview__body"><div class="lib-preview__ice">${d.steps[0] ? stepSvg(d.steps[0], 'libpreview', d.images) : ''}</div>`
      + `${text('Beschreibung', d.description)}${text('Coaching Points', d.coachingPoints)}</div>`
      + (tapped ? `<button type="button" class="btn btn--primary lib-preview__add" data-pe="add" data-id="${esc(d.id)}">${icon('plus', 16)}<span>Zum Plan hinzufügen</span></button>` : '');
    box.hidden = false;
    // Links neben der Liste; ist dort kein Platz (iPad hochkant), unter oder über dem Drill
    const gap = 12;
    const c = card.getBoundingClientRect();
    const free = slots.library.closest('.plan-library').getBoundingClientRect().left - 2 * gap;
    const beside = free >= 320;
    const width = Math.min(560, beside ? free : window.innerWidth - 2 * gap);
    box.style.width = `${width}px`;
    box.style.maxHeight = '';
    let top;
    if (beside) {
      box.style.left = `${free + gap - width}px`;
      top = c.top + c.height / 2 - box.offsetHeight / 2;
    } else {
      box.style.left = `${window.innerWidth - gap - width}px`;
      const below = window.innerHeight - c.bottom - 2 * gap;
      const above = c.top - 2 * gap;
      const down = below >= box.offsetHeight || below >= above;
      box.style.maxHeight = `${Math.max(down ? below : above, 200)}px`;
      top = down ? c.bottom + gap : c.top - gap - box.offsetHeight;
    }
    box.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - box.offsetHeight - gap))}px`;
  }

  slots.library.addEventListener('pointerover', (event) => {
    if (event.pointerType !== 'mouse' || drag || event.buttons) return;
    const card = event.target.closest('.lib-card');
    if (!card || card.dataset.id === hoverId) return;
    const delay = preview ? 0 : HOVER_DELAY_MS; // von Drill zu Drill ohne Warten
    clearTimeout(hoverTimer);
    hoverId = card.dataset.id;
    hoverTimer = setTimeout(() => { if (card.isConnected && !drag) showPreview(card, false); }, delay);
  });
  slots.library.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse' && !preview?.tapped) hidePreview();
  });
  slots.library.addEventListener('scroll', hidePreview, { passive: true });
  slots.library.addEventListener('click', (event) => {
    const card = event.target.closest('.lib-card');
    if (!card || pointerType === 'mouse' || justDragged || event.target.closest('[data-pe]')) return;
    if (preview?.tapped && preview.id === card.dataset.id) hidePreview();
    else showPreview(card, true);
  });
  // Tippen daneben schließt die Vorschau
  const onAnyPointerDown = (event) => {
    pointerType = event.pointerType || 'mouse';
    justDragged = false;
    if (preview && !event.target.closest?.('.lib-preview, .lib-card')) hidePreview();
  };
  document.addEventListener('pointerdown', onAnyPointerDown, true);
  window.addEventListener('resize', hidePreview);

  // ── Balken zwischen Plan und Drill-Liste ──
  const split = $('[data-split]');
  let libWidth = LIB_WIDTH.def;
  function setLibWidth(px) {
    const room = $('.plan-body').clientWidth - LIB_WIDTH.plan;
    libWidth = Math.round(Math.max(LIB_WIDTH.min, Math.min(px, LIB_WIDTH.max, Math.max(room, LIB_WIDTH.min))));
    editorEl.style.setProperty('--lib-w', `${libWidth}px`);
  }
  const saveLibWidth = () => store.meta.set(LIB_WIDTH.key, libWidth).catch(console.error);
  if (Number(savedLibWidth) > 0) editorEl.style.setProperty('--lib-w', `${libWidth = Number(savedLibWidth)}px`);
  let splitDrag = null;
  split.addEventListener('pointerdown', (event) => {
    if (event.button > 0 || splitDrag) return;
    event.preventDefault();
    hidePreview();
    splitDrag = { pointerId: event.pointerId, x: event.clientX, w: split.parentElement.offsetWidth, moved: false };
    split.classList.add('is-active');
    try { split.setPointerCapture(event.pointerId); } catch { /* egal */ }
  });
  split.addEventListener('pointermove', (event) => {
    if (event.pointerId !== splitDrag?.pointerId) return;
    splitDrag.moved = true;
    setLibWidth(splitDrag.w + splitDrag.x - event.clientX);
  });
  const endSplit = (event) => {
    if (event.pointerId !== splitDrag?.pointerId) return;
    if (splitDrag.moved) saveLibWidth();
    splitDrag = null;
    split.classList.remove('is-active');
  };
  split.addEventListener('pointerup', endSplit);
  split.addEventListener('pointercancel', endSplit);
  split.addEventListener('dblclick', () => { setLibWidth(LIB_WIDTH.def); saveLibWidth(); });
  split.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setLibWidth(split.parentElement.offsetWidth + (event.key === 'ArrowLeft' ? 20 : -20));
    saveLibWidth();
  });

  // ── Ziehen (Pointer Events: Maus, Finger, Pencil) ──
  let drag = null;
  let scrollRaf = 0;

  function dropIndex(clientY) {
    const rows = [...slots.items.querySelectorAll('.plan-item:not(.is-drag-source)')];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return i;
    }
    return rows.length;
  }

  function overPlan(x, y) {
    const r = main.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function placeMarker(index) {
    let marker = slots.items.querySelector('.plan-drop');
    if (index === null) { marker?.remove(); return; }
    if (!marker) {
      marker = document.createElement('li');
      marker.className = 'plan-drop';
      marker.setAttribute('aria-hidden', 'true');
    }
    slots.items.querySelector('.plan-empty')?.setAttribute('hidden', '');
    const rows = [...slots.items.querySelectorAll('.plan-item:not(.is-drag-source)')];
    if (index < rows.length) rows[index].before(marker);
    else slots.items.append(marker);
  }

  function autoScroll() {
    if (!drag?.started) return;
    const r = main.getBoundingClientRect();
    const edge = 70;
    let dy = 0;
    if (drag.y < r.top + edge) dy = -Math.ceil((r.top + edge - drag.y) / 6);
    else if (drag.y > r.bottom - edge) dy = Math.ceil((drag.y - (r.bottom - edge)) / 6);
    if (dy && overPlan(drag.x, Math.min(Math.max(drag.y, r.top + 1), r.bottom - 1))) {
      main.scrollTop += dy;
      updateDrop();
    }
    scrollRaf = requestAnimationFrame(autoScroll);
  }

  function updateDrop() {
    drag.ghost.style.transform = `translate(${drag.x - drag.offX}px, ${drag.y - drag.offY}px)`;
    if (overPlan(drag.x, drag.y)) {
      drag.index = dropIndex(drag.y);
      placeMarker(drag.index);
    } else {
      drag.index = null;
      placeMarker(null);
      slots.items.querySelector('.plan-empty')?.removeAttribute('hidden');
    }
  }

  function startDrag() {
    hidePreview();
    justDragged = true;
    const src = drag.el;
    const r = src.getBoundingClientRect();
    drag.offX = Math.min(drag.x0 - r.left, 60);
    drag.offY = Math.min(drag.y0 - r.top, 30);
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    const name = drag.kind === 'item'
      ? (drills.get(findItem(drag.id)?.drillId)?.name ?? 'Drill')
      : (drills.get(drag.id)?.name ?? 'Drill');
    ghost.innerHTML = `${icon('drills', 16)}<span>${esc(name || 'Ohne Namen')}</span>`;
    document.body.append(ghost);
    drag.ghost = ghost;
    drag.started = true;
    if (drag.kind === 'item') src.closest('.plan-item')?.classList.add('is-drag-source');
    editorEl.classList.add('is-dragging');
    editorEl.classList.remove('is-library-open'); // iPad hochkant: Bibliothek gibt den Plan frei
    updateDrop();
    scrollRaf = requestAnimationFrame(autoScroll);
  }

  function endDrag(apply) {
    cancelAnimationFrame(scrollRaf);
    const d = drag;
    drag = null;
    if (!d?.started) return;
    d.ghost.remove();
    editorEl.classList.remove('is-dragging');
    host.querySelector('.is-drag-source')?.classList.remove('is-drag-source');
    placeMarker(null);
    if (apply && d.index !== null && d.index !== undefined) {
      if (d.kind === 'drill') addDrill(d.id, d.index);
      else moveItem(d.id, d.index);
    } else {
      renderItems();
    }
  }

  function onPointerDown(event) {
    if (drag || event.button > 0) return;
    const handle = event.target.closest('[data-drag]');
    if (!handle || event.target.closest('[data-pe="add"]')) return;
    // Finger: nur am Griff ziehen, sonst scrollt die Liste
    if (event.pointerType === 'touch' && handle.dataset.drag === 'drill' && !event.target.closest('[data-grip]')) return;
    event.preventDefault();
    drag = {
      kind: handle.dataset.drag, id: handle.dataset.id, el: handle, pointerId: event.pointerId,
      x0: event.clientX, y0: event.clientY, x: event.clientX, y: event.clientY, started: false, index: null,
    };
    try { handle.setPointerCapture(event.pointerId); } catch { /* egal */ }
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.started) {
      if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < DRAG_THRESHOLD) return;
      startDrag();
    }
    event.preventDefault();
    updateDrop();
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(true);
  }
  function onPointerCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag(false);
  }

  host.addEventListener('pointerdown', onPointerDown);
  host.addEventListener('pointermove', onPointerMove);
  host.addEventListener('pointerup', onPointerUp);
  host.addEventListener('pointercancel', onPointerCancel);

  // ── Klicks, Felder, Tastatur ──
  host.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-pe]');
    if (!btn || btn.disabled) return;
    const { id } = btn.dataset;
    switch (btn.dataset.pe) {
      case 'back': leave(); break;
      case 'save': save(); break;
      case 'save-as': saveAs(); break;
      case 'pdf': exportPdf(); break;
      case 'print': exportPdf(true); break;
      case 'share': sharePlan(plan); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'delete-plan': deletePlan(); break;
      case 'as-template': saveAsTemplate(); break;
      case 'from-template': planFromThisTemplate(); break;
      case 'toggle-library': hidePreview(); editorEl.classList.toggle('is-library-open'); break;
      case 'add': addDrill(id); break;
      case 'open-add': openAdd(); break;
      case 'targets': changeTargets(id); break;
      case 'remove': mutate(() => { plan.items = plan.items.filter((it) => it.id !== id); }); break;
      case 'minus': setMinutes(id, (Number(findItem(id)?.minutes) || 0) - 1); break;
      case 'plus': setMinutes(id, (Number(findItem(id)?.minutes) || 0) + 1); break;
      case 'team-only': lib.teamOnly = !lib.teamOnly; renderLibrary(); break;
      case 'lib-tag': {
        const { value } = btn.dataset;
        if (lib.tags.has(value)) lib.tags.delete(value); else lib.tags.add(value);
        renderLibrary();
        slots.library.scrollTop = 0;
        break;
      }
      case 'lib-reset': lib.tags.clear(); renderLibrary(); break;
      case 'goto-goalie':
        event.preventDefault();
        slots.goalie.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      default: break;
    }
  });

  // Textfelder: live speichern, Rückgängig-Schritt beim Verlassen des Felds
  let fieldBefore = null;
  host.addEventListener('focusin', (event) => {
    if (event.target.matches('[data-pf], [data-item-note]')) fieldBefore = snapshot();
  });
  host.addEventListener('input', (event) => {
    const el = event.target;
    if (el.matches('[data-pe-search]')) { lib.q = el.value; renderLibrary(); return; }
    if (el.dataset.itemNote) {
      const item = findItem(el.dataset.itemNote);
      if (item) { item.note = el.value; scheduleSave(); }
      return;
    }
    const key = el.dataset.pf;
    if (!key || el.type === 'date' || el.tagName === 'SELECT') return;
    if (key === 'iceTime') plan.iceTime = el.value === '' ? null : Math.max(0, Number(el.value));
    else plan[key] = el.value;
    if (key === 'name') renderChrome();
    if (key === 'iceTime' || key === 'startTime') { renderSummary(); renderItems(); }
    scheduleSave();
  });
  host.addEventListener('change', (event) => {
    const el = event.target;
    if (el.dataset.itemMin) { setMinutes(el.dataset.itemMin, el.value); return; }
    const key = el.dataset.pf;
    if (key === 'date' || key === 'teamId') {
      mutate(() => { plan[key] = el.value || (key === 'teamId' ? null : ''); });
      if (key === 'teamId') { lib.teamOnly = Boolean(plan.teamId); renderLibrary(); }
      return;
    }
    if ((key || el.dataset.itemNote) && fieldBefore) {
      const before = fieldBefore;
      fieldBefore = snapshot();
      commit(before);
    }
  });

  function onKeyDown(event) {
    if (document.querySelector('.dialog-backdrop')) return;
    const grip = event.target.closest?.('.plan-item__grip');
    if (grip && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const id = grip.dataset.id;
      const from = plan.items.findIndex((it) => it.id === id);
      moveItem(id, from + (event.key === 'ArrowUp' ? -1 : 1));
      host.querySelector(`.plan-item__grip[data-id="${CSS.escape(id)}"]`)?.focus();
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === 's') {
      event.preventDefault();
      event.target.blur?.();
      if (event.shiftKey) saveAs(); else save();
      return;
    }
    if (mod && key === 'p') { event.preventDefault(); exportPdf(true); return; }
    if (event.target.closest?.('input, textarea, select')) return;
    if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    else if (mod && key === 'y') { event.preventDefault(); redo(); }
    else if (key === 'escape') {
      if (drag) endDrag(false);
      else if (preview) hidePreview();
      else editorEl.classList.remove('is-library-open');
    }
  }
  document.addEventListener('keydown', onKeyDown);

  const renderTags = mountTagPicker($('[data-slot="tag-picker"]'), {
    taxo,
    getIds: () => plan.tags,
    toggle: (id) => mutate(() => { plan.tags = plan.tags.includes(id) ? plan.tags.filter((t) => t !== id) : [...plan.tags, id]; }),
  });
  renderFields();
  renderAll();
  if (draft) session.markDirty(); else $('[data-pe="save"]').disabled = true;

  return () => {
    closeAdd?.();
    endDrag(false);
    hidePreview();
    document.removeEventListener('pointerdown', onAnyPointerDown, true);
    window.removeEventListener('resize', hidePreview);
    document.removeEventListener('keydown', onKeyDown);
    session.dispose();
  };
}
