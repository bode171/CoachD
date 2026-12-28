// Tag-Bausteine für Drills und Plans: Auswahl im Editor, Filter-Chips, Zuweisen für viele auf einmal.
// taxo = { groups, tags } aus taxonomy.load(); neu angelegte Tags kommen direkt in taxo.tags dazu.

import { icon } from './icons.js';
import * as tax from './taxonomy.js';
import { requireEdit } from './license.js';
import { esc, formDialog, toast } from './ui.js';

/** Tags nach Gruppen, am Ende die ohne Gruppe; leere Gruppen fallen weg. */
const grouped = ({ groups, tags }, looseName) => [
  ...groups.map((g) => ({ name: g.name, list: tags.filter((t) => t.groupId === g.id) })),
  { name: looseName, list: tags.filter((t) => !groups.some((g) => g.id === t.groupId)) },
].filter((b) => b.list.length);

const color = (tag, taxo) => esc(tax.tagColor(tag, taxo.groups));

async function createTag(taxo, name) {
  const tag = await tax.createTag(name);
  if (!taxo.tags.some((t) => t.id === tag.id)) taxo.tags.push(tag);
  return tag;
}

/** Farbige Pillen zum Anzeigen, ab `max` mit „+n“. */
export function tagPills(ids, taxo, max = 3) {
  const list = (ids ?? []).map((id) => taxo.tags.find((t) => t.id === id)).filter(Boolean);
  return list.slice(0, max).map((t) => `<span class="tag-pill" style="--tag:${color(t, taxo)}">${esc(t.name)}</span>`).join('')
    + (list.length > max ? `<span class="tag-pill tag-pill--more">+${list.length - max}</span>` : '');
}

/** Filter-Chips nach Gruppen. attr: z. B. 'data-lib="tag"'; active: Set der gewählten IDs. */
export const tagFilterChips = (taxo, active, attr) => grouped(taxo, '').map((b) =>
  `<span class="tag-cluster">${b.name ? `<span class="tag-cluster__name">${esc(b.name)}</span>` : ''}`
  + b.list.map((t) => `<button type="button" class="chip chip--tag" ${attr} data-value="${esc(t.id)}" aria-pressed="${active.has(t.id)}" `
    + `style="--tag:${color(t, taxo)}"><span class="chip__dot"></span>${esc(t.name)}</button>`).join('')
  + '</span>').join('');

/**
 * Tags hinzufügen oder entfernen, für alle items auf einmal (neue Tags lassen sich direkt anlegen).
 * noun: ['Drill', 'Drills']; collection: store.drills | store.plans. Liefert true, wenn etwas übernommen wurde.
 */
export async function assignTags({ items, noun, collection, taxo }) {
  if (!items.length || !requireEdit()) return false;
  const amount = (n) => `${n} ${n === 1 ? noun[0] : noun[1]}`;
  const count = (id) => items.filter((x) => x.tags?.includes(id)).length;
  const option = (t) => `<label class="check-row bulk-tag"><input type="checkbox" name="tag-${esc(t.id)}" value="1">`
    + `<span class="tag-pill" style="--tag:${color(t, taxo)}">${esc(t.name)}</span>`
    + `<span class="bulk-tag__count">${count(t.id) ? `bei ${count(t.id)} von ${items.length}` : ''}</span></label>`;
  const blocks = grouped(taxo, taxo.groups.length ? 'Ohne Gruppe' : '')
    .map((b) => `<div class="bulk-tags__group">${b.name ? `<div class="field__label">${esc(b.name)}</div>` : ''}${b.list.map(option).join('')}</div>`)
    .join('');
  const result = await formDialog({
    title: `Tags für ${amount(items.length)}`,
    body: `<div class="bulk-tags__mode" role="radiogroup" aria-label="Aktion">`
      + `<label class="check-row"><input type="radio" name="mode" value="add" checked><span>Hinzufügen</span></label>`
      + `<label class="check-row"><input type="radio" name="mode" value="remove"><span>Entfernen</span></label></div>`
      + `<div class="bulk-tags">${blocks || '<p class="field__hint">Noch keine Tags vorhanden.</p>'}</div>`
      + `<label class="field"><span class="field__label">Neuer Tag (wird angelegt und hinzugefügt)</span>`
      + `<input class="input" type="text" name="newTag" placeholder="z. B. 2gg1" autocomplete="off"></label>`,
    confirmLabel: 'Übernehmen',
  });
  if (!result) return false;
  const v = result.values;
  const ids = taxo.tags.filter((t) => v[`tag-${t.id}`] === '1').map((t) => t.id);
  const remove = v.mode === 'remove';
  const newName = String(v.newTag ?? '').trim();
  if (newName && !remove) ids.push((await createTag(taxo, newName)).id);
  if (!ids.length) { toast('Keine Tags gewählt'); return false; }
  const now = new Date().toISOString();
  const changed = [];
  for (const item of items) {
    const before = item.tags ?? [];
    const after = remove ? before.filter((id) => !ids.includes(id)) : [...new Set([...before, ...ids])];
    if (after.length === before.length) continue;
    item.tags = after;
    item.updatedAt = now;
    changed.push(item);
  }
  if (changed.length) await collection.putAll(changed);
  toast(`${amount(changed.length)} geändert`);
  return true;
}

/**
 * Tag-Auswahl in einem Editor. getIds(): gewählte Tag-IDs, toggle(id): Tag setzen oder entfernen.
 * Liefert die Funktion zum Neuzeichnen (z. B. nach „Rückgängig“).
 */
export function mountTagPicker(slot, { taxo, getIds, toggle }) {
  let open = false;
  let query = '';
  const search = () => slot.querySelector('[data-tagpick="search"]');

  function render() {
    const pills = getIds().map((id) => taxo.tags.find((t) => t.id === id)).filter(Boolean)
      .map((t) => `<span class="tag-pill tag-pill--edit" style="--tag:${color(t, taxo)}">${esc(t.name)}`
        + `<button type="button" data-tagpick="toggle" data-value="${esc(t.id)}" title="„${esc(t.name)}“ entfernen" aria-label="${esc(t.name)} entfernen">${icon('close', 12)}</button></span>`).join('');
    slot.innerHTML = `<div class="tag-picker__chosen">${pills}`
      + `<button type="button" class="tag-picker__add" data-tagpick="menu" aria-expanded="${open}">${icon(open ? 'check' : 'plus', 14)}`
      + `<span>${open ? 'Fertig' : 'Tag'}</span></button></div>`
      + (open
        ? '<div class="tag-picker__panel"><label class="search search--sm">'
          + `${icon('search', 14)}<span class="visually-hidden">Tags suchen</span><input type="search" data-tagpick="search" placeholder="Suchen oder neu anlegen" `
          + `autocomplete="off" spellcheck="false" value="${esc(query)}"></label><div class="tag-picker__options"></div></div>`
        : '');
    if (open) renderOptions();
  }

  function renderOptions() {
    const q = query.trim().toLowerCase();
    const chosen = new Set(getIds());
    const option = (t) => `<button type="button" class="tag-option" data-tagpick="toggle" data-value="${esc(t.id)}" aria-pressed="${chosen.has(t.id)}" `
      + `style="--tag:${color(t, taxo)}"><span class="tag-option__dot"></span><span>${esc(t.name)}</span>${chosen.has(t.id) ? icon('check', 14) : ''}</button>`;
    const blocks = grouped({ groups: taxo.groups, tags: taxo.tags.filter((t) => t.name.toLowerCase().includes(q)) }, 'Ohne Gruppe');
    const exact = taxo.tags.some((t) => t.name.toLowerCase() === q);
    slot.querySelector('.tag-picker__options').innerHTML = blocks.map((b) =>
      `<div class="tag-option-group"><div class="tag-option-group__name">${esc(b.name)}</div>${b.list.map(option).join('')}</div>`).join('')
      + (q && !exact ? `<button type="button" class="tag-option tag-option--create" data-tagpick="create">${icon('plus', 14)}<span>„${esc(query.trim())}“ als neuen Tag anlegen</span></button>` : '')
      + (!blocks.length && !q ? '<p class="tag-picker__empty">Noch keine Tags. Tipp einen Namen ein, um einen anzulegen.</p>' : '');
  }

  function pick(tag) {
    if (!getIds().includes(tag.id)) toggle(tag.id);
    query = '';
    render();
    search()?.focus();
  }
  async function create() {
    if (!query.trim() || !requireEdit()) return;
    const tag = await createTag(taxo, query.trim());
    pick(tag);
    toast(`Tag „${tag.name}“ angelegt`);
  }

  slot.addEventListener('click', (event) => {
    const el = event.target.closest('[data-tagpick]');
    if (el?.dataset.tagpick === 'menu') {
      open = !open;
      query = '';
      render();
      search()?.focus();
    } else if (el?.dataset.tagpick === 'toggle') {
      toggle(el.dataset.value);
      render();
    } else if (el?.dataset.tagpick === 'create') create();
  });
  slot.addEventListener('input', (event) => {
    if (event.target !== search()) return;
    query = event.target.value;
    renderOptions();
  });
  // Enter wählt den einzigen Treffer bzw. legt den Tag an, Esc schließt
  slot.addEventListener('keydown', (event) => {
    if (event.target !== search()) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      open = false;
      render();
      slot.querySelector('[data-tagpick="menu"]').focus();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const q = query.trim().toLowerCase();
    if (!q) return;
    const hits = taxo.tags.filter((t) => t.name.toLowerCase().includes(q));
    const hit = taxo.tags.find((t) => t.name.toLowerCase() === q) ?? (hits.length === 1 ? hits[0] : null);
    if (hit) pick(hit); else create();
  });
  render();
  return render;
}
