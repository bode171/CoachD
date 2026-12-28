// Fenster „Zum Plan hinzufügen“: Drills und andere Plans suchen (Text, Tags), groß ansehen, übernehmen.
// Antippen zeigt die Vorschau, erst „+“ oder der Knopf in der Vorschau fügt etwas ein.

import { icon } from '../icons.js';
import { esc, toast } from '../ui.js';
import { tagFilterChips, tagPills } from '../tag-tools.js';
import { surfaceLabel } from '../drill/model.js';
import { stepSvg } from '../drill/render.js';
import { goalSvg, targetsOf, targetsText } from '../drill/targets.js';
import { newItem, totalMinutes } from './model.js';

const PAGE_SIZE = 60; // so viele Treffer auf einmal zeichnen
const KINDS = { drills: ['Drill', 'Drills'], plans: ['Plan', 'Plans'] };

const shortDate = (iso) => iso.split('-').reverse().map(Number).join('.');
const amount = (n, [one, many]) => `${n} ${n === 1 ? one : many}`;

/**
 * drills: Map id → Drill; plans: alle anderen Plans und Vorlagen; taxo aus taxonomy.load();
 * countInPlan(drillId): wie oft der Drill schon im Plan ist; add(items): Einträge ans Ende hängen.
 * Liefert die Funktion zum Schließen.
 */
export function openAddDialog({ drills, plans, taxo, countInPlan, add }) {
  const teamName = (id) => taxo.teams.find((t) => t.id === id)?.name;
  const tagNames = (x) => taxo.tags.filter((t) => x.tags?.includes(t.id)).map((t) => t.name);
  const byUpdate = (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');
  const planItems = (p) => (p.items ?? []).filter((it) => drills.has(it.drillId));
  const items = {
    drills: [...drills.values()].sort(byUpdate),
    plans: [...plans].sort((a, b) => (b.date || '').localeCompare(a.date || '') || byUpdate(a, b)),
  };
  const haystack = (x, kind) => [x.name, ...tagNames(x),
    ...(kind === 'drills'
      ? [x.description, x.coachingPoints, x.ageGroup, ...(x.teams ?? []).map(teamName)]
      : [x.notes, teamName(x.teamId), ...planItems(x).map((it) => drills.get(it.drillId).name)])]
    .filter(Boolean).join(' ').toLowerCase();

  const state = { kind: 'drills', q: '', tags: new Set(), limit: PAGE_SIZE, selected: null };
  const previousFocus = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop';
  backdrop.innerHTML = `<div class="dialog add-dialog" role="dialog" aria-modal="true" aria-labelledby="add-title" tabindex="-1">
    <header class="add-dialog__head"><h2 class="dialog__title" id="add-title">Zum Plan hinzufügen</h2>
      <button type="button" class="btn btn--primary" data-add="close">Fertig</button></header>
    <div class="add-dialog__bar">
      <div class="chips" role="group" aria-label="Was suchst du?">${Object.entries(KINDS).map(([k, [, many]]) =>
        `<button type="button" class="chip" data-add="kind" data-value="${k}">${many}</button>`).join('')}</div>
      <label class="search">${icon('search', 16)}<span class="visually-hidden">Suchen</span>
        <input type="search" placeholder="Name, Beschreibung, Tags …" autocomplete="off" spellcheck="false"></label>
    </div>
    <div class="add-dialog__tags" data-slot="tags"></div>
    <div class="add-dialog__body"><div class="add-dialog__results" data-slot="results"></div>
      <section class="add-dialog__preview" data-slot="preview" aria-label="Vorschau"></section></div>
  </div>`;
  const dialog = backdrop.firstElementChild;
  const slot = (name) => dialog.querySelector(`[data-slot="${name}"]`);
  const search = dialog.querySelector('input[type="search"]');

  const ice = (drill, id) => (drill?.steps[0] ? stepSvg(drill.steps[0], id, drill.images) : '');
  const inPlan = (drillId) => `<span class="add-in" data-in="${esc(drillId)}"></span>`;
  const plusButton = (action, id, label) =>
    `<button type="button" class="icon-btn add-plus" data-add="${action}" data-id="${esc(id)}" title="${esc(label)}" aria-label="${esc(label)}">${icon('plus', 20)}</button>`;
  const goal = (list) => (list.length ? `<div class="targets-btn has-goal is-static">${goalSvg(list)}<span>${esc(targetsText(list))}</span></div>` : '');
  const drillMeta = (d) => [d.duration ? `${d.duration} Min.` : '', surfaceLabel(d.steps[0]?.surface ?? 'full', d.steps[0]), d.ageGroup]
    .filter(Boolean).join(' · ');
  const planMeta = (p) => [p.isTemplate ? 'Vorlage' : p.date && shortDate(p.date), teamName(p.teamId),
    amount(planItems(p).length, KINDS.drills), `${totalMinutes({ items: planItems(p) })} Min.`].filter(Boolean).join(' · ');

  function matches() {
    const words = state.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items[state.kind].filter((x) => [...state.tags].every((id) => x.tags?.includes(id)))
      .filter((x) => { const hay = haystack(x, state.kind); return words.every((w) => hay.includes(w)); });
  }

  function card(x, i) {
    const isDrill = state.kind === 'drills';
    const thumbs = isDrill ? [x] : planItems(x).slice(0, 4).map((it) => drills.get(it.drillId));
    const name = x.name || 'Ohne Namen';
    const pills = tagPills(x.tags, taxo);
    return `<li class="add-card${isDrill ? ' has-plus' : ''}" data-card="${esc(x.id)}"><button type="button" class="add-card__open" data-add="show" data-id="${esc(x.id)}">`
      + `<span class="add-card__ice${thumbs.length > 1 ? ' is-grid' : ''}">${thumbs.map((d, n) => `<span>${ice(d, `add${i}-${n}`)}</span>`).join('')}</span>`
      + `<span class="add-card__name">${esc(name)}</span><span class="add-card__meta">${esc(isDrill ? drillMeta(x) : planMeta(x))}</span>`
      + `${pills ? `<span class="add-card__tags">${pills}</span>` : ''}${isDrill ? inPlan(x.id) : ''}</button>`
      + `${isDrill ? plusButton('drill', x.id, `„${name}“ hinzufügen`) : ''}</li>`;
  }

  function renderResults() {
    const list = matches();
    const noun = KINDS[state.kind];
    // breites Fenster: rechts ist immer etwas zu sehen
    if (!list.some((x) => x.id === state.selected)) state.selected = list[0]?.id ?? null;
    slot('results').innerHTML = `<div class="library__count">${amount(list.length, noun)}</div>`
      + (list.length ? `<ul class="add-grid">${list.slice(0, state.limit).map(card).join('')}</ul>`
        : `<p class="list-empty">${items[state.kind].length ? `Keine passenden ${noun[1]}.` : `Noch keine ${state.kind === 'plans' ? 'anderen ' : ''}${noun[1]}.`}</p>`)
      + (list.length > state.limit ? '<button type="button" class="btn btn--secondary add-more" data-add="more">Weitere anzeigen</button>' : '');
    renderPreview();
  }

  function renderTags() {
    const used = new Set(items[state.kind].flatMap((x) => x.tags ?? []));
    const tags = taxo.tags.filter((t) => used.has(t.id) || state.tags.has(t.id));
    slot('tags').hidden = !tags.length;
    slot('tags').innerHTML = tagFilterChips({ groups: taxo.groups, tags }, state.tags, 'data-add="tag"');
    for (const c of dialog.querySelectorAll('[data-add="kind"]')) c.setAttribute('aria-pressed', String(c.dataset.value === state.kind));
  }

  function renderPreview() {
    const x = items[state.kind].find((e) => e.id === state.selected);
    const box = slot('preview');
    const text = (title, value) => (value?.trim()
      ? `<div class="lib-preview__label">${title}</div><p class="lib-preview__text">${esc(value.trim())}</p>` : '');
    for (const c of dialog.querySelectorAll('.add-card')) c.classList.toggle('is-selected', c.dataset.card === state.selected);
    if (!x) { box.innerHTML = ''; return; }
    const isDrill = state.kind === 'drills';
    const own = isDrill ? [] : planItems(x);
    const pills = tagPills(x.tags, taxo, 99);
    const content = isDrill
      ? `${x.steps.map((s, n) => `<div class="lib-preview__ice">${stepSvg(s, `addbig${n}`, x.images)}</div>`).join('')}`
        + `${goal(targetsOf(null, x))}${text('Beschreibung', x.description)}${text('Coaching Points', x.coachingPoints)}`
      : `${text('Notizen', x.notes)}<ol class="add-plan">${own.map((it, n) => {
        const d = drills.get(it.drillId);
        const name = d.name || 'Ohne Namen';
        return `<li class="add-plan__item"><div class="lib-preview__ice">${ice(d, `addbig${n}`)}</div>`
          + `<div class="add-plan__row"><div><div class="add-card__name">${esc(name)}</div>`
          + `<div class="add-card__meta">${Number(it.minutes) || 0} Min.${it.note ? ` · ${esc(it.note)}` : ''}</div>${goal(targetsOf(it, d))}${inPlan(d.id)}</div>`
          + `${plusButton('item', it.id, `Nur „${name}“ hinzufügen`)}</div></li>`;
      }).join('')}</ol>`;
    box.innerHTML = `<button type="button" class="btn btn--ghost add-dialog__back" data-add="back">${icon('chevron-left', 18)}<span>Zur Liste</span></button>`
      + `<div class="add-dialog__scroll"><h3 class="lib-preview__name">${esc(x.name || 'Ohne Namen')}</h3>`
      + `<div class="lib-preview__meta">${esc(isDrill ? drillMeta(x) : planMeta(x))}${isDrill ? ` ${inPlan(x.id)}` : ''}</div>${pills ? `<div class="add-card__tags">${pills}</div>` : ''}${content}</div>`
      + `<button type="button" class="btn btn--primary add-dialog__take" data-add="${isDrill ? 'drill' : 'plan'}" data-id="${esc(x.id)}"${isDrill || own.length ? '' : ' disabled'}>`
      + `${icon('plus', 16)}<span>${isDrill ? 'Zum Plan hinzufügen' : !own.length ? 'Keine Drills in diesem Plan' : own.length === 1 ? 'Den Drill übernehmen' : `Alle ${own.length} Drills übernehmen`}</span></button>`;
    box.querySelector('.add-dialog__scroll').scrollTop = 0;
    renderCounts();
  }

  function renderCounts() {
    for (const el of dialog.querySelectorAll('[data-in]')) {
      const n = countInPlan(el.dataset.in);
      el.textContent = n ? `${n > 1 ? `${n}× ` : ''}im Plan` : '';
    }
  }

  function take(list, label) {
    add(list);
    renderCounts();
    toast(`${label} hinzugefügt`);
  }
  const copyItem = (it) => ({ ...newItem(drills.get(it.drillId)), minutes: it.minutes, note: it.note ?? '', ...(it.targets && { targets: [...it.targets] }) });

  function close() {
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (previousFocus?.isConnected) previousFocus.focus();
  }
  function onKey(event) {
    if ([...document.querySelectorAll('.dialog-backdrop')].at(-1) !== backdrop) return; // Rückfrage liegt darüber
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (dialog.classList.contains('is-detail') && getComputedStyle(slot('results')).display === 'none') dialog.classList.remove('is-detail');
      else close();
    } else if (event.key === 'Tab') { // Fokus bleibt im Fenster
      const all = [...dialog.querySelectorAll('button, input')].filter((el) => !el.disabled && el.offsetParent);
      const edge = event.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement === edge || document.activeElement === dialog) {
        event.preventDefault();
        (event.shiftKey ? all.at(-1) : all[0]).focus();
      }
    }
  }

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) { close(); return; }
    const el = event.target.closest('[data-add]');
    if (!el) return;
    const { id, value } = el.dataset;
    switch (el.dataset.add) {
      case 'close': close(); break;
      case 'back': dialog.classList.remove('is-detail'); break;
      case 'kind':
        state.kind = value;
        state.limit = PAGE_SIZE;
        state.selected = null;
        state.tags.clear();
        dialog.classList.remove('is-detail');
        renderTags();
        renderResults();
        slot('results').scrollTop = 0;
        break;
      case 'tag':
        if (state.tags.has(value)) state.tags.delete(value); else state.tags.add(value);
        el.setAttribute('aria-pressed', String(state.tags.has(value)));
        state.limit = PAGE_SIZE;
        dialog.classList.remove('is-detail');
        renderResults();
        break;
      case 'more': state.limit += PAGE_SIZE; renderResults(); break;
      case 'show':
        state.selected = id;
        dialog.classList.add('is-detail');
        renderPreview();
        break;
      case 'drill': { const d = drills.get(id); take([newItem(d)], `„${d.name || 'Drill'}“`); break; }
      case 'item': {
        const it = planItems(items.plans.find((p) => p.id === state.selected)).find((e) => e.id === id);
        take([copyItem(it)], `„${drills.get(it.drillId).name || 'Drill'}“`);
        break;
      }
      case 'plan': {
        const list = planItems(items.plans.find((p) => p.id === id)).map(copyItem);
        take(list, amount(list.length, KINDS.drills));
        break;
      }
      default: break;
    }
  });
  search.addEventListener('input', () => {
    state.q = search.value;
    state.limit = PAGE_SIZE;
    dialog.classList.remove('is-detail');
    renderResults();
  });
  document.addEventListener('keydown', onKey, true);

  document.body.append(backdrop);
  renderTags();
  renderResults();
  // auf Touch nicht ins Suchfeld springen, sonst verdeckt die Tastatur die Drills
  (matchMedia('(pointer: coarse)').matches ? dialog : search).focus();
  return close;
}
