// Drill-Bibliothek: Suche, kombinierte Filter (Fläche, Teams, Tags, Altersklasse,
// „nicht genutzt seit“), Sortierung, Karten mit Tags und Nutzung.
// Mehrfachauswahl: viele Drills auf einmal Tags zuweisen oder entfernen.

import { icon } from './icons.js';
import * as store from './store.js';
import * as tax from './taxonomy.js';
import { shareDrill } from './exchange.js';
import { requireEdit } from './license.js';
import {
  button, confirmDialog, emptyState, esc, formDialog, page, searchField, toast,
} from './ui.js';
import {
  AGE_GROUPS, SURFACES, newStep, surfaceLabel, uid,
} from './drill/model.js';
import { stepSvg } from './drill/render.js';

const SURFACE_FILTERS = {
  Alle: () => true,
  'Full Ice': (d) => d.steps[0]?.surface === 'full',
  'Half Ice': (d) => d.steps[0]?.surface === 'half',
  Zonen: (d) => SURFACES.find((s) => s.id === d.steps[0]?.surface)?.group === 'zone',
  Goalie: (d) => d.steps.some((s) => SURFACES.find((x) => x.id === s.surface)?.group === 'goalie')
    || (d.goalie?.focus?.length ?? 0) > 0,
};

const SORTS = {
  updated: { label: 'Zuletzt bearbeitet', fn: (a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') },
  created: { label: 'Neueste zuerst', fn: (a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') },
  name: { label: 'Name A–Z', fn: (a, b) => (a.name || '').localeCompare(b.name || '', 'de', { sensitivity: 'base' }) },
  lastUsed: { label: 'Zuletzt genutzt', fn: null },
  mostUsed: { label: 'Am häufigsten genutzt', fn: null },
};

const UNUSED = [[0, 'egal'], [1, '1 Woche'], [2, '2 Wochen'], [3, '3 Wochen'], [4, '4 Wochen'], [6, '6 Wochen'], [8, '8 Wochen']];

// Filter bleiben erhalten, wenn man einen Drill öffnet und zurückkommt
const filters = {
  q: '', surface: 'Alle', tags: new Set(), teams: new Set(), age: '', unusedWeeks: 0, sort: 'updated',
};

const isoDaysAgo = (days) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};
const shortDate = (iso) => {
  const [y, m, d] = iso.split('-');
  return `${Number(d)}.${Number(m)}.${y.slice(2)}`;
};

const newDrillButton = () => button({ label: 'Neuer Drill', variant: 'primary', icon: 'plus', action: 'new-drill' });

export const libraryPage = {
  title: 'Drills',
  render: () => page({
    title: 'Drills',
    subtitle: 'Deine Übungsbibliothek',
    actions: button({ label: 'Importieren', icon: 'import', action: 'import' }) + newDrillButton(),
    body: '<div data-slot="drill-library"></div>',
  }),

  async mount(root) {
    const slot = root.querySelector('[data-slot="drill-library"]');
    const [{ groups, tags, teams }, plans] = await Promise.all([tax.load(), store.plans.all()]);
    let all = await store.drills.all();
    const usage = tax.drillUsage(plans);
    const tagById = new Map(tags.map((t) => [t.id, t]));
    const teamById = new Map(teams.map((t) => [t.id, t]));
    // gelöschte Tags/Teams nicht mehr als Filter mitschleppen
    for (const id of [...filters.tags]) if (!tagById.has(id)) filters.tags.delete(id);
    for (const id of [...filters.teams]) if (!teamById.has(id)) filters.teams.delete(id);

    if (!all.length) {
      slot.outerHTML = `<div class="card card--fill">${emptyState({
        icon: 'drills',
        title: 'Noch keine Drills',
        text: 'Zeichne deinen ersten Drill auf der Eisfläche – mit Spielern, Pucks, Hütchen '
            + 'und Linien für Skating, Pass und Shot. Auf dem iPad auch mit dem Apple Pencil.',
        actions: newDrillButton(),
      })}</div>`;
      return undefined;
    }

    // ── Filterleiste ──
    const chip = (attrs, label, pressed, color) => `<button type="button" class="chip${color ? ' chip--tag' : ''}" ${attrs} `
      + `aria-pressed="${pressed}"${color ? ` style="--tag:${esc(color)}"` : ''}>`
      + `${color ? '<span class="chip__dot"></span>' : ''}${esc(label)}</button>`;
    const row = (label, content, extraClass = '') =>
      `<div class="filter-row${extraClass}"><span class="filter-row__label">${esc(label)}</span><div class="filter-row__items">${content}</div></div>`;

    const surfaceChips = Object.keys(SURFACE_FILTERS).map((k) =>
      chip(`data-lib="surface" data-value="${esc(k)}"`, k, filters.surface === k)).join('');
    const teamChips = teams.map((t) =>
      chip(`data-lib="team" data-value="${esc(t.id)}"`, t.name, filters.teams.has(t.id), t.color)).join('');
    const tagBlocks = () => [...groups.map((g) => ({ group: g, list: tags.filter((t) => t.groupId === g.id) })),
      { group: null, list: tags.filter((t) => !groups.some((g) => g.id === t.groupId)) }]
      .filter((b) => b.list.length)
      .map((b) => `<span class="tag-cluster">${b.group ? `<span class="tag-cluster__name">${esc(b.group.name)}</span>` : ''}`
        + b.list.map((t) => chip(`data-lib="tag" data-value="${esc(t.id)}"`, t.name, filters.tags.has(t.id), tax.tagColor(t, groups))).join('')
        + '</span>').join('');
    const select = (attr, label, options, value) => `<label class="mini-select"><span>${esc(label)}</span>`
      + `<select class="input input--sm" data-lib="${attr}">`
      + options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(l)}</option>`).join('')
      + '</select></label>';

    slot.innerHTML = '<div class="library">'
      + `<div class="toolbar library__toolbar">${searchField('Name, Beschreibung, Tags …')}`
      + select('sort', 'Sortieren', Object.entries(SORTS).map(([k, s]) => [k, s.label]), filters.sort)
      + `<button type="button" class="btn btn--secondary btn--sm" data-lib="select-mode">${icon('check', 16)}<span>Auswählen</span></button>`
      + '</div><div class="filters">'
      + row('Fläche', `<div class="chips">${surfaceChips}</div>`)
      + (teams.length ? row('Teams', `<div class="chips">${teamChips}</div>`) : '')
      + `<div data-slot="tag-filters">${tags.length ? row('Tags', tagBlocks(), ' filter-row--tags') : ''}</div>`
      + row('Weitere', select('age', 'Altersklasse', [['', 'alle'], ...AGE_GROUPS.map((a) => [a, a])], filters.age)
        + select('unused', 'Nicht genutzt seit', UNUSED, filters.unusedWeeks)
        + '<button type="button" class="btn btn--ghost btn--sm" data-lib="reset">Filter zurücksetzen</button>')
      + '</div><div class="library__count" data-slot="count"></div><div data-slot="drill-grid"></div>'
      + '<div class="select-bar" data-slot="select-bar" hidden></div></div>';

    const grid = slot.querySelector('[data-slot="drill-grid"]');
    const countEl = slot.querySelector('[data-slot="count"]');
    const search = slot.querySelector('input[type="search"]');
    const selectBar = slot.querySelector('[data-slot="select-bar"]');
    search.value = filters.q;

    // Mehrfachauswahl
    let selecting = false;
    const picked = new Set();

    // ── Karten ──
    function card(drill, index) {
      const first = drill.steps[0];
      const u = usage.get(drill.id);
      const meta = [
        surfaceLabel(first?.surface ?? 'full', first),
        drill.duration ? `${drill.duration} Min.` : null,
        drill.ageGroup || null,
        drill.steps.length > 1 ? `${drill.steps.length} Schritte` : null,
      ].filter(Boolean).join(' · ');
      const dTags = (drill.tags ?? []).map((id) => tagById.get(id)).filter(Boolean);
      const pills = dTags.slice(0, 3).map((t) =>
        `<span class="tag-pill" style="--tag:${esc(tax.tagColor(t, groups))}">${esc(t.name)}</span>`).join('')
        + (dTags.length > 3 ? `<span class="tag-pill tag-pill--more">+${dTags.length - 3}</span>` : '');
      const dTeams = (drill.teams ?? []).map((id) => teamById.get(id)).filter(Boolean);
      const teamLine = dTeams.length
        ? `<span class="drill-card__teams">${dTeams.map((t) => `<span class="team-dot" style="background:${esc(t.color)}"></span>${esc(t.name)}`).join(', ')}</span>`
        : '';
      const used = u ? `${u.count}× genutzt${u.last ? ` · zuletzt ${shortDate(u.last)}` : ''}` : 'noch in keinem Plan';
      const isPicked = picked.has(drill.id);
      const check = selecting
        ? `<span class="pick-mark${isPicked ? ' is-on' : ''}" aria-hidden="true">${isPicked ? icon('check', 16) : ''}</span>` : '';
      return `<div class="drill-card-wrap${isPicked ? ' is-picked' : ''}"><a class="drill-card" href="#/drill/${encodeURIComponent(drill.id)}" `
        + `data-lib="open" data-id="${esc(drill.id)}"${selecting ? ` role="checkbox" aria-checked="${isPicked}"` : ''}>`
        + `<div class="drill-card__thumb">${first ? stepSvg(first, `card${index}`, drill.images) : ''}${check}</div>`
        + `<div class="drill-card__body"><div class="drill-card__name">${esc(drill.name || 'Ohne Namen')}</div>`
        + `<div class="drill-card__meta">${esc(meta)}</div>`
        + (pills ? `<div class="drill-card__tags">${pills}</div>` : '')
        + `<div class="drill-card__foot">${teamLine}<span class="drill-card__usage">${esc(used)}</span></div></div></a>`
        + (selecting ? '' : `<button type="button" class="drill-card__menu" data-lib="menu" data-id="${esc(drill.id)}" title="Mehr" aria-label="Mehr zu ${esc(drill.name || 'Drill')}" aria-haspopup="menu">${icon('more', 18)}</button>`)
        + '</div>';
    }

    function matches(d) {
      if (!SURFACE_FILTERS[filters.surface](d)) return false;
      for (const id of filters.tags) if (!d.tags?.includes(id)) return false;
      if (filters.teams.size && !(d.teams ?? []).some((id) => filters.teams.has(id))) return false;
      if (filters.age && d.ageGroup !== filters.age) return false;
      if (filters.unusedWeeks) {
        const last = usage.get(d.id)?.last;
        if (last && last >= isoDaysAgo(filters.unusedWeeks * 7)) return false;
      }
      const q = filters.q.trim().toLowerCase();
      if (q) {
        const hay = [d.name, d.description, d.coachingPoints,
          ...(d.tags ?? []).map((id) => tagById.get(id)?.name),
          ...(d.teams ?? []).map((id) => teamById.get(id)?.name)]
          .filter(Boolean).join(' ').toLowerCase();
        if (!q.split(/\s+/).every((word) => hay.includes(word))) return false;
      }
      return true;
    }

    function sorted(list) {
      const u = (d) => usage.get(d.id);
      if (filters.sort === 'lastUsed') return list.sort((a, b) => (u(b)?.last ?? '').localeCompare(u(a)?.last ?? '') || SORTS.updated.fn(a, b));
      if (filters.sort === 'mostUsed') return list.sort((a, b) => (u(b)?.count ?? 0) - (u(a)?.count ?? 0) || SORTS.updated.fn(a, b));
      return list.sort(SORTS[filters.sort].fn);
    }

    const activeFilters = () => filters.surface !== 'Alle' || filters.tags.size || filters.teams.size
      || filters.age || filters.unusedWeeks || filters.q.trim();

    function update() {
      const list = sorted(all.filter(matches));
      countEl.textContent = activeFilters()
        ? `${list.length} von ${all.length} Drills`
        : `${all.length} ${all.length === 1 ? 'Drill' : 'Drills'}`;
      slot.querySelector('[data-lib="reset"]').hidden = !activeFilters();
      grid.innerHTML = list.length
        ? `<div class="drill-grid">${list.map(card).join('')}</div>`
        : '<p class="list-empty">Keine passenden Drills. Probier weniger Filter.</p>';
      renderSelectBar(list);
    }

    function renderSelectBar(list = sorted(all.filter(matches))) {
      const btn = slot.querySelector('[data-lib="select-mode"]');
      btn.setAttribute('aria-pressed', String(selecting));
      btn.querySelector('span').textContent = selecting ? 'Fertig' : 'Auswählen';
      selectBar.hidden = !selecting;
      if (!selecting) return;
      const allVisible = list.length > 0 && list.every((d) => picked.has(d.id));
      selectBar.innerHTML = `<span class="select-bar__count">${picked.size ? `${picked.size} ausgewählt` : 'Drills antippen zum Auswählen'}</span>`
        + `<button type="button" class="btn btn--ghost btn--sm" data-lib="pick-all">${allVisible ? 'Keine' : `Alle ${list.length}`}</button>`
        + `<button type="button" class="btn btn--primary btn--sm" data-lib="bulk-tags"${picked.size ? '' : ' disabled'}>${icon('tag', 16)}<span>Tags zuweisen …</span></button>`;
    }

    function setSelecting(on) {
      selecting = on;
      picked.clear();
      closeMenu();
      update();
    }

    /** Ausgewählten Drills Tags hinzufügen oder entfernen (neue Tags lassen sich direkt anlegen). */
    async function bulkTags() {
      if (!picked.size || !requireEdit()) return;
      const chosen = all.filter((d) => picked.has(d.id));
      const count = (id) => chosen.filter((d) => d.tags?.includes(id)).length;
      const option = (t) => `<label class="check-row bulk-tag"><input type="checkbox" name="tag-${esc(t.id)}" value="1">`
        + `<span class="tag-pill" style="--tag:${esc(tax.tagColor(t, groups))}">${esc(t.name)}</span>`
        + `<span class="bulk-tag__count">${count(t.id) ? `bei ${count(t.id)} von ${chosen.length}` : ''}</span></label>`;
      const blocks = [...groups.map((g) => ({ name: g.name, list: tags.filter((t) => t.groupId === g.id) })),
        { name: groups.length ? 'Ohne Gruppe' : '', list: tags.filter((t) => !groups.some((g) => g.id === t.groupId)) }]
        .filter((b) => b.list.length)
        .map((b) => `<div class="bulk-tags__group">${b.name ? `<div class="field__label">${esc(b.name)}</div>` : ''}${b.list.map(option).join('')}</div>`)
        .join('');
      const result = await formDialog({
        title: `Tags für ${chosen.length} ${chosen.length === 1 ? 'Drill' : 'Drills'}`,
        body: `<div class="bulk-tags__mode" role="radiogroup" aria-label="Aktion">`
          + `<label class="check-row"><input type="radio" name="mode" value="add" checked><span>Hinzufügen</span></label>`
          + `<label class="check-row"><input type="radio" name="mode" value="remove"><span>Entfernen</span></label></div>`
          + `<div class="bulk-tags">${blocks || '<p class="field__hint">Noch keine Tags vorhanden.</p>'}</div>`
          + `<label class="field"><span class="field__label">Neuer Tag (wird angelegt und hinzugefügt)</span>`
          + `<input class="input" type="text" name="newTag" placeholder="z. B. 2gg1" autocomplete="off"></label>`,
        confirmLabel: 'Übernehmen',
      });
      if (!result) return;
      const v = result.values;
      const ids = tags.filter((t) => v[`tag-${t.id}`] === '1').map((t) => t.id);
      const remove = v.mode === 'remove';
      const newName = String(v.newTag ?? '').trim();
      if (newName && !remove) {
        const tag = await tax.createTag(newName);
        if (!tagById.has(tag.id)) { tags.push(tag); tagById.set(tag.id, tag); }
        ids.push(tag.id);
      }
      if (!ids.length) { toast('Keine Tags gewählt'); return; }
      const now = new Date().toISOString();
      const changed = [];
      for (const d of chosen) {
        const before = d.tags ?? [];
        const after = remove ? before.filter((id) => !ids.includes(id)) : [...new Set([...before, ...ids])];
        if (after.length === before.length && after.every((id, i) => id === before[i])) continue;
        d.tags = after;
        d.updatedAt = now;
        changed.push(d);
      }
      if (changed.length) await store.drills.putAll(changed);
      toast(`${changed.length} ${changed.length === 1 ? 'Drill' : 'Drills'} geändert`);
      // neuer Tag soll auch in den Filtern erscheinen
      if (newName) slot.querySelector('[data-slot="tag-filters"]').innerHTML = row('Tags', tagBlocks(), ' filter-row--tags');
      update();
    }

    // ── Kartenmenü ──
    let menu = null;
    const closeMenu = () => { menu?.remove(); menu = null; };
    function openMenu(btn) {
      closeMenu();
      menu = document.createElement('div');
      menu.className = 'popover-menu';
      menu.setAttribute('role', 'menu');
      menu.innerHTML = `<button type="button" role="menuitem" data-lib="duplicate" data-id="${esc(btn.dataset.id)}">${icon('copy', 16)}<span>Duplizieren</span></button>`
        + `<button type="button" role="menuitem" data-lib="share" data-id="${esc(btn.dataset.id)}">${icon('share', 16)}<span>Teilen / Exportieren …</span></button>`
        + `<button type="button" role="menuitem" class="is-danger" data-lib="delete" data-id="${esc(btn.dataset.id)}">${icon('trash', 16)}<span>Löschen</span></button>`;
      document.body.append(menu);
      const r = btn.getBoundingClientRect();
      const w = menu.offsetWidth;
      menu.style.left = `${Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12))}px`;
      menu.style.top = `${r.bottom + 6}px`;
      menu.addEventListener('click', onClick);
      menu.querySelector('button').focus();
    }

    async function duplicate(id) {
      const src = all.find((d) => d.id === id);
      if (!src) return;
      const now = new Date().toISOString();
      const copy = {
        ...structuredClone(src), id: uid(), name: `${src.name || 'Drill'} (Kopie)`, createdAt: now, updatedAt: now,
      };
      copy.steps = copy.steps.map((s) => newStep(s));
      await store.drills.put(copy);
      all = [...all, copy];
      toast('Drill dupliziert');
      update();
    }

    async function remove(id) {
      const d = all.find((x) => x.id === id);
      if (!d) return;
      const u = usage.get(id);
      const ok = await confirmDialog({
        title: 'Drill löschen?',
        message: `„${d.name || 'Ohne Namen'}“ wird endgültig gelöscht.${u ? ` Er kommt in ${u.count === 1 ? 'einem Plan' : `${u.count} Plans`} vor.` : ''}`,
        confirmLabel: 'Löschen',
        danger: true,
      });
      if (!ok) return;
      await store.drills.remove(id);
      all = all.filter((x) => x.id !== id);
      toast('Drill gelöscht');
      if (!all.length) { location.reload(); return; }
      update();
    }

    function onClick(event) {
      const el = event.target.closest('[data-lib]');
      if (!el) return;
      const { value, id } = el.dataset;
      switch (el.dataset.lib) {
        case 'open':
          if (!selecting) return; // normal: Drill öffnen
          event.preventDefault();
          if (picked.has(id)) picked.delete(id); else picked.add(id);
          break;
        case 'select-mode': setSelecting(!selecting); return;
        case 'pick-all': {
          const list = sorted(all.filter(matches));
          if (list.every((d) => picked.has(d.id))) picked.clear();
          else for (const d of list) picked.add(d.id);
          break;
        }
        case 'bulk-tags': bulkTags(); return;
        case 'surface':
          filters.surface = value;
          for (const c of slot.querySelectorAll('[data-lib="surface"]')) c.setAttribute('aria-pressed', String(c === el));
          break;
        case 'tag':
        case 'team': {
          const set = el.dataset.lib === 'tag' ? filters.tags : filters.teams;
          if (set.has(value)) set.delete(value); else set.add(value);
          el.setAttribute('aria-pressed', String(set.has(value)));
          break;
        }
        case 'reset':
          Object.assign(filters, { q: '', surface: 'Alle', age: '', unusedWeeks: 0 });
          filters.tags.clear();
          filters.teams.clear();
          search.value = '';
          for (const c of slot.querySelectorAll('.filters .chip')) {
            c.setAttribute('aria-pressed', String(c.dataset.lib === 'surface' && c.dataset.value === 'Alle'));
          }
          slot.querySelector('[data-lib="age"]').value = '';
          slot.querySelector('[data-lib="unused"]').value = '0';
          break;
        case 'menu':
          event.preventDefault();
          if (menu && menu.dataset.for === id) { closeMenu(); return; }
          openMenu(el);
          menu.dataset.for = id;
          return;
        case 'duplicate': closeMenu(); duplicate(id); return;
        case 'share': { closeMenu(); const d = all.find((x) => x.id === id); if (d) shareDrill(d); return; }
        case 'delete': closeMenu(); remove(id); return;
        default: return;
      }
      update();
    }

    function onChange(event) {
      const el = event.target.closest('[data-lib]');
      if (!el) return;
      if (el.dataset.lib === 'sort') filters.sort = el.value;
      if (el.dataset.lib === 'age') filters.age = el.value;
      if (el.dataset.lib === 'unused') filters.unusedWeeks = Number(el.value);
      update();
    }

    const onOutside = (event) => { if (menu && !event.target.closest('.popover-menu, [data-lib="menu"]')) closeMenu(); };
    const onKey = (event) => {
      if (event.key !== 'Escape' || document.querySelector('.dialog-backdrop')) return;
      if (menu) closeMenu(); else if (selecting) setSelecting(false);
    };
    slot.addEventListener('click', onClick);
    slot.addEventListener('change', onChange);
    search.addEventListener('input', () => { filters.q = search.value; update(); });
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
