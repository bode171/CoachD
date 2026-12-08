// Plan-Übersicht: Plans nach Datum, Vorlagen, Suche, Team-Filter, Kartenmenü.

import { icon } from '../icons.js';
import * as store from '../store.js';
import * as tax from '../taxonomy.js';
import { sharePlan } from '../exchange.js';
import {
  button, confirmDialog, emptyState, esc, formDialog, page, searchField, toast,
} from '../ui.js';
import {
  addMinutes, duplicatePlan, newPlan, planFromTemplate, templateFromPlan, totalMinutes,
} from './model.js';

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

const view = { tab: 'plans', q: '', team: '' };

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
    const [{ teams }, allDrills] = await Promise.all([tax.load(), store.drills.all()]);
    let plans = await store.plans.all();
    const teamById = new Map(teams.map((t) => [t.id, t]));
    const drillIds = new Set(allDrills.map((d) => d.id));
    if (view.team && !teamById.has(view.team)) view.team = '';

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
    const teamChips = teams.map((t) => `<button type="button" class="chip chip--tag" data-pl="team" data-value="${esc(t.id)}" `
      + `aria-pressed="${view.team === t.id}" style="--tag:${esc(t.color)}"><span class="chip__dot"></span>${esc(t.name)}</button>`).join('');
    slot.innerHTML = `<div class="library"><div class="toolbar">${searchField('Plans durchsuchen')}`
      + `<div class="chips">${tabChip('plans', 'Alle Plans')}${tabChip('templates', 'Vorlagen')}</div>`
      + (teams.length ? `<div class="chips">${teamChips}</div>` : '')
      + '</div><div data-slot="plan-list"></div></div>';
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
      return `<div class="plan-row-wrap"><a class="plan-row" href="#/plan/${encodeURIComponent(plan.id)}">${dateBlock(plan)}`
        + `<div class="plan-row__main"><div class="plan-row__name">${esc(plan.name || 'Ohne Namen')}</div>`
        + `<div class="plan-row__meta">${team ? `<span class="team-dot" style="background:${esc(team.color)}"></span>${esc(team.name)} · ` : ''}${esc(meta)}</div></div>`
        + `<div class="plan-row__minutes${over ? ' is-over' : ''}">${esc(minutes)}</div></a>`
        + `<button type="button" class="drill-card__menu plan-row__menu" data-pl="menu" data-id="${esc(plan.id)}" aria-label="Mehr zu ${esc(plan.name)}" aria-haspopup="menu">${icon('more', 18)}</button></div>`;
    }

    function update() {
      const q = view.q.trim().toLowerCase();
      const shown = plans
        .filter((p) => (view.tab === 'templates' ? p.isTemplate : !p.isTemplate))
        .filter((p) => !view.team || p.teamId === view.team)
        .filter((p) => !q || [p.name, p.notes, teamById.get(p.teamId)?.name].filter(Boolean).join(' ').toLowerCase().includes(q));
      if (view.tab === 'templates') shown.sort((a, b) => a.name.localeCompare(b.name, 'de'));
      else shown.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      list.innerHTML = shown.length
        ? `<div class="plan-list">${shown.map(row).join('')}</div>`
        : `<p class="list-empty">${view.tab === 'templates'
          ? 'Noch keine Vorlagen. Öffne einen Plan und wähle „Als Vorlage sichern“.'
          : 'Keine passenden Plans.'}</p>`;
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
          for (const c of slot.querySelectorAll('[data-pl="tab"]')) c.setAttribute('aria-pressed', String(c === el));
          update();
          break;
        case 'team':
          view.team = view.team === value ? '' : value;
          for (const c of slot.querySelectorAll('[data-pl="team"]')) c.setAttribute('aria-pressed', String(c.dataset.value === view.team));
          update();
          break;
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
    const onKey = (event) => { if (event.key === 'Escape') closeMenu(); };
    slot.addEventListener('click', onClick);
    search.addEventListener('input', () => { view.q = search.value; update(); });
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onKey);
    update();
    return () => {
      closeMenu();
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  },
};
