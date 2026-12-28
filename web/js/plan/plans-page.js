// Plan-Übersicht: Plans nach Datum, Vorlagen, Suche, Filter (Teams, Tags), Kartenmenü.
// Mehrfachauswahl: vielen Plans auf einmal Tags zuweisen oder entfernen.

import { icon } from '../icons.js';
import * as store from '../store.js';
import * as tax from '../taxonomy.js';
import { sharePlan } from '../exchange.js';
import { assignTags, tagFilterChips, tagPills } from '../tag-tools.js';
import {
  button, confirmDialog, emptyState, esc, formDialog, page, searchField, toast,
} from '../ui.js';
import {
  addMinutes, duplicatePlan, newPlan, planFromTemplate, templateFromPlan, totalMinutes,
} from './model.js';

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

const view = { tab: 'plans', q: '', team: '', tags: new Set() };

const openPlan = (plan) => { location.hash = `#/plan/${encodeURIComponent(plan.id)}`; };

/** „Neuer Plan“: leer oder aus einer Vorlage. */
export async function createPlanFlow() {
  const templates = (await store.plans.all()).filter((p) => p.isTemplate)
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  if (!templates.length) {
    const plan = newPlan();
    await store.plans.put(plan);
    openPlan(plan);
    return;
  }
  const res = await formDialog({
    title: 'Neuer Plan',
    body: '<div class="field"><label class="field__label" for="dlg-tpl">Start mit</label>'
      + '<select class="input" id="dlg-tpl" name="template"><option value="">Leerer Plan</option>'
      + templates.map((t) => `<option value="${esc(t.id)}">Vorlage: ${esc(t.name)}</option>`).join('')
      + '</select></div>',
    confirmLabel: 'Anlegen',
  });
  if (!res) return;
  const template = templates.find((t) => t.id === res.values.template);
  const plan = template ? planFromTemplate(template) : newPlan();
  await store.plans.put(plan);
  openPlan(plan);
}

function dateBlock(plan) {
  if (plan.isTemplate || !plan.date) {
    return `<div class="plan-date plan-date--template">${icon('copy', 20)}</div>`;
  }
  const d = new Date(`${plan.date}T12:00:00`);
  return `<div class="plan-date"><span class="plan-date__wd">${WEEKDAYS[d.getDay()]}</span>`
    + `<span class="plan-date__day">${d.getDate()}</span><span class="plan-date__mon">${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}</span></div>`;
}

export const plansPage = {
  title: 'Plans',
  render: () => page({
    title: 'Plans',
    subtitle: 'Trainingseinheiten zusammenstellen',
    actions: button({ label: 'Importieren', icon: 'import', action: 'import' })
           + button({ label: 'Neuer Plan', variant: 'primary', icon: 'plus', action: 'new-plan' }),
    body: '<div data-slot="plans"></div>',
  }),

  async mount(root) {
    const slot = root.querySelector('[data-slot="plans"]');
    const [taxo, allDrills] = await Promise.all([tax.load(), store.drills.all()]);
    const { tags, teams } = taxo;
    let plans = await store.plans.all();
    const teamById = new Map(teams.map((t) => [t.id, t]));
    const drillIds = new Set(allDrills.map((d) => d.id));
    if (view.team && !teamById.has(view.team)) view.team = '';
    for (const id of [...view.tags]) if (!tags.some((t) => t.id === id)) view.tags.delete(id);

    if (!plans.length) {
      slot.outerHTML = `<div class="card card--fill">${emptyState({
        icon: 'plans',
        title: 'Noch keine Plans',
        text: 'Zieh Drills aus der Bibliothek in einen Plan und leg die Minuten fest – '
            + 'die Gesamtzeit rechnet CoachD aus. Der Goalie-Check zeigt, ob dein Goalie genug zu tun hat.',
        actions: button({ label: 'Neuer Plan', variant: 'primary', icon: 'plus', action: 'new-plan' }),
      })}</div>`;
      return undefined;
    }

    const tabChip = (value, label) =>
      `<button type="button" class="chip" data-pl="tab" data-value="${value}" aria-pressed="${view.tab === value}">${esc(label)}</button>`;
    const teamChips = () => teams.map((t) => `<button type="button" class="chip chip--tag" data-pl="team" data-value="${esc(t.id)}" `
      + `aria-pressed="${view.team === t.id}" style="--tag:${esc(t.color)}"><span class="chip__dot"></span>${esc(t.name)}</button>`).join('');
    slot.innerHTML = `<div class="library"><div class="toolbar">${searchField('Plans durchsuchen')}`
      + `<div class="chips">${tabChip('plans', 'Alle Plans')}${tabChip('templates', 'Vorlagen')}</div>`
      + `<button type="button" class="btn btn--secondary btn--sm plan-select" data-pl="select-mode">${icon('check', 16)}<span>Auswählen</span></button>`
      + '</div><div class="filters" data-slot="filters"></div><div class="library__count" data-slot="count"></div>'
      + '<div data-slot="plan-list"></div><div class="select-bar" data-slot="select-bar" hidden></div></div>';
    const filterBox = slot.querySelector('[data-slot="filters"]');
    const countEl = slot.querySelector('[data-slot="count"]');
    const selectBar = slot.querySelector('[data-slot="select-bar"]');
    function renderFilters() {
      const filterRow = (label, content) => `<div class="filter-row"><span class="filter-row__label">${label}</span><div class="filter-row__items">${content}</div></div>`;
      filterBox.hidden = !teams.length && !tags.length;
      filterBox.innerHTML = (teams.length ? filterRow('Teams', `<div class="chips">${teamChips()}</div>`) : '')
        + (tags.length ? filterRow('Tags', tagFilterChips(taxo, view.tags, 'data-pl="tag"')) : '')
        + (view.team || view.tags.size ? filterRow('', '<button type="button" class="btn btn--ghost btn--sm" data-pl="reset">Filter zurücksetzen</button>') : '');
    }

    // Mehrfachauswahl
    let selecting = false;
    const picked = new Set();
    const list = slot.querySelector('[data-slot="plan-list"]');
    const search = slot.querySelector('input[type="search"]');
    search.value = view.q;

    function row(plan) {
      const total = totalMinutes(plan);
      const count = plan.items.filter((it) => drillIds.has(it.drillId)).length;
      const team = teamById.get(plan.teamId);
      const time = plan.startTime ? `${plan.startTime}–${addMinutes(plan.startTime, plan.iceTime || total)}` : '';
      const minutes = plan.iceTime ? `${total} von ${plan.iceTime} Min.` : `${total} Min.`;
      const over = plan.iceTime && total > plan.iceTime;
      const meta = [time, `${count} ${count === 1 ? 'Drill' : 'Drills'}`].filter(Boolean).join(' · ');
      const isPicked = picked.has(plan.id);
      const pills = tagPills(plan.tags, taxo, 5);
      return `<div class="plan-row-wrap${isPicked ? ' is-picked' : ''}"><a class="plan-row" href="#/plan/${encodeURIComponent(plan.id)}" data-pl="open" data-id="${esc(plan.id)}"`
        + `${selecting ? ` role="checkbox" aria-checked="${isPicked}"` : ''}>`
        + (selecting ? `<span class="pick-mark${isPicked ? ' is-on' : ''}" aria-hidden="true">${isPicked ? icon('check', 16) : ''}</span>` : '')
        + dateBlock(plan)
        + `<div class="plan-row__main"><div class="plan-row__name">${esc(plan.name || 'Ohne Namen')}</div>`
        + `<div class="plan-row__meta">${team ? `<span class="team-dot" style="background:${esc(team.color)}"></span>${esc(team.name)} · ` : ''}${esc(meta)}</div>${pills ? `<div class="plan-row__tags">${pills}</div>` : ''}</div>`
        + `<div class="plan-row__minutes${over ? ' is-over' : ''}">${esc(minutes)}</div></a>`
        + (selecting ? '' : `<button type="button" class="drill-card__menu plan-row__menu" data-pl="menu" data-id="${esc(plan.id)}" aria-label="Mehr zu ${esc(plan.name)}" aria-haspopup="menu">${icon('more', 18)}</button>`)
        + '</div>';
    }

    const inTab = () => plans.filter((p) => (view.tab === 'templates' ? p.isTemplate : !p.isTemplate));
    function visible() {
      const q = view.q.trim().toLowerCase();
      const shown = inTab()
        .filter((p) => [...view.tags].every((id) => p.tags?.includes(id)))
        .filter((p) => !view.team || p.teamId === view.team)
        .filter((p) => !q || [p.name, p.notes, teamById.get(p.teamId)?.name, ...tags.filter((t) => p.tags?.includes(t.id)).map((t) => t.name)].filter(Boolean).join(' ').toLowerCase().includes(q));
      if (view.tab === 'templates') shown.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      else shown.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      return shown;
    }

    function update() {
      const shown = visible();
      const total = inTab().length;
      const noun = view.tab === 'templates' ? ['Vorlage', 'Vorlagen'] : ['Plan', 'Plans'];
      countEl.textContent = `${shown.length < total ? `${shown.length} von ` : ''}${total} ${total === 1 ? noun[0] : noun[1]}`;
      list.innerHTML = shown.length
        ? `<div class="plan-list">${shown.map(row).join('')}</div>`
        : `<p class="list-empty">${view.tab === 'templates' && !total
          ? 'Noch keine Vorlagen. Öffne einen Plan und wähle „Als Vorlage sichern“.'
          : `Keine passenden ${noun[1]}.`}</p>`;
      const btn = slot.querySelector('[data-pl="select-mode"]');
      btn.setAttribute('aria-pressed', String(selecting));
      btn.querySelector('span').textContent = selecting ? 'Fertig' : 'Auswählen';
      selectBar.hidden = !selecting;
      if (!selecting) return;
      const allPicked = shown.length > 0 && shown.every((p) => picked.has(p.id));
      selectBar.innerHTML = `<span class="select-bar__count">${picked.size ? `${picked.size} ausgewählt` : `${noun[1]} antippen zum Auswählen`}</span>`
        + `<button type="button" class="btn btn--ghost btn--sm" data-pl="pick-all">${allPicked ? 'Keine' : `Alle ${shown.length}`}</button>`
        + `<button type="button" class="btn btn--primary btn--sm" data-pl="bulk-tags"${picked.size ? '' : ' disabled'}>${icon('tag', 16)}<span>Tags zuweisen …</span></button>`;
    }

    function setSelecting(on) {
      selecting = on;
      picked.clear();
      closeMenu();
      update();
    }

    async function bulkTags() {
      const items = plans.filter((p) => picked.has(p.id));
      if (!(await assignTags({ items, noun: ['Plan', 'Plans'], collection: store.plans, taxo }))) return;
      renderFilters();
      update();
    }

    // ── Menü ──
    let menu = null;
    const closeMenu = () => { menu?.remove(); menu = null; };
    function openMenu(btn) {
      closeMenu();
      const plan = plans.find((p) => p.id === btn.dataset.id);
      if (!plan) return;
      menu = document.createElement('div');
      menu.className = 'popover-menu';
      menu.setAttribute('role', 'menu');
      menu.dataset.for = plan.id;
      const item = (action, iconName, label, danger = false) => `<button type="button" role="menuitem"${danger ? ' class="is-danger"' : ''} `
        + `data-pl="${action}" data-id="${esc(plan.id)}">${icon(iconName, 16)}<span>${esc(label)}</span></button>`;
      menu.innerHTML = (plan.isTemplate ? item('from-template', 'plus', 'Plan aus Vorlage') : item('as-template', 'copy', 'Als Vorlage sichern'))
        + item('duplicate', 'copy', 'Duplizieren') + item('share', 'share', 'Teilen / Exportieren …') + item('delete', 'trash', 'Löschen', true);
      document.body.append(menu);
      const r = btn.getBoundingClientRect();
      menu.style.left = `${Math.max(12, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 12))}px`;
      menu.style.top = `${r.bottom + 6}px`;
      menu.addEventListener('click', onClick);
      menu.querySelector('button').focus();
    }

    async function act(action, id) {
      const plan = plans.find((p) => p.id === id);
      if (!plan) return;
      if (action === 'share') { sharePlan(plan); return; }
      if (action === 'delete') {
        const ok = await confirmDialog({
          title: plan.isTemplate ? 'Vorlage löschen?' : 'Plan löschen?',
          message: `„${plan.name || 'Ohne Namen'}“ wird endgültig gelöscht. Die Drills bleiben in der Bibliothek.`,
          confirmLabel: 'Löschen',
          danger: true,
        });
        if (!ok) return;
        await store.plans.remove(id);
        plans = plans.filter((p) => p.id !== id);
        toast(plan.isTemplate ? 'Vorlage gelöscht' : 'Plan gelöscht');
        update();
        return;
      }
      const copy = action === 'as-template' ? templateFromPlan(plan)
        : action === 'from-template' ? planFromTemplate(plan) : duplicatePlan(plan);
      await store.plans.put(copy);
      plans = [...plans, copy];
      if (action === 'as-template') { toast(`Vorlage „${copy.name}“ gesichert`); update(); return; }
      if (action === 'from-template') { openPlan(copy); return; }
      toast('Plan dupliziert');
      update();
    }

    function onClick(event) {
      const el = event.target.closest('[data-pl]');
      if (!el) return;
      const { value, id } = el.dataset;
      switch (el.dataset.pl) {
        case 'tab':
          view.tab = value;
          picked.clear();
          for (const c of slot.querySelectorAll('[data-pl="tab"]')) c.setAttribute('aria-pressed', String(c === el));
          update();
          break;
        case 'team':
          view.team = view.team === value ? '' : value;
          renderFilters();
          update();
          break;
        case 'tag':
          if (view.tags.has(value)) view.tags.delete(value); else view.tags.add(value);
          renderFilters();
          update();
          break;
        case 'reset':
          view.team = '';
          view.tags.clear();
          renderFilters();
          update();
          break;
        case 'open':
          if (!selecting) return; // normal: Plan öffnen
          event.preventDefault();
          if (picked.has(id)) picked.delete(id); else picked.add(id);
          update();
          break;
        case 'select-mode': setSelecting(!selecting); break;
        case 'pick-all': {
          const shown = visible();
          if (shown.every((p) => picked.has(p.id))) picked.clear();
          else for (const p of shown) picked.add(p.id);
          update();
          break;
        }
        case 'bulk-tags': bulkTags(); break;
        case 'menu':
          event.preventDefault();
          if (menu?.dataset.for === id) closeMenu(); else openMenu(el);
          break;
        default:
          closeMenu();
          act(el.dataset.pl, id);
      }
    }

    const onOutside = (event) => { if (menu && !event.target.closest('.popover-menu, [data-pl="menu"]')) closeMenu(); };
    const onKey = (event) => {
      if (event.key !== 'Escape' || document.querySelector('.dialog-backdrop')) return;
      if (menu) closeMenu(); else if (selecting) setSelecting(false);
    };
    slot.addEventListener('click', onClick);
    search.addEventListener('input', () => { view.q = search.value; update(); });
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onKey);
    renderFilters();
    update();
    return () => {
      closeMenu();
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  },
};
