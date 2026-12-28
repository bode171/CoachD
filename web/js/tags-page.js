// Bereich „Tags & Teams“: Tags in Gruppen mit Farben, Teams. Anlegen, umbenennen,
// löschen, zusammenführen.

import { icon } from './icons.js';
import * as store from './store.js';
import * as tax from './taxonomy.js';
import {
  button, colorField, confirmDialog, emptyState, esc, formDialog, page, toast,
} from './ui.js';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const iconBtn = (name, label, attrs) =>
  `<button type="button" class="icon-btn icon-btn--sm" title="${esc(label)}" aria-label="${esc(label)}" ${attrs}>${icon(name, 16)}</button>`;

const nameField = (value, placeholder) => `<div class="field"><label class="field__label" for="dlg-name">Name</label>`
  + `<input class="input" id="dlg-name" name="name" type="text" value="${esc(value ?? '')}" placeholder="${esc(placeholder)}" `
  + 'autocomplete="off" maxlength="40" required></div>';

const GROUP_COLOR = { id: '', label: 'Farbe der Gruppe' };

export const tagsPage = {
  title: 'Tags & Teams',
  render: () => page({
    title: 'Tags & Teams',
    subtitle: 'Ordnung für Bibliothek und Plans',
    body: '<div data-slot="tax"></div>',
  }),

  async mount(root) {
    const slot = root.querySelector('[data-slot="tax"]');
    let data = null;
    let tagDrills = new Map();
    let tagPlans = new Map();
    let teamDrills = new Map();
    let teamPlans = new Map();

    async function refresh() {
      data = await tax.load();
      const [drills, plans] = await Promise.all([store.drills.all(), store.plans.all()]);
      tagDrills = new Map();
      tagPlans = new Map();
      teamDrills = new Map();
      teamPlans = new Map();
      for (const d of drills) {
        for (const t of d.tags ?? []) tagDrills.set(t, (tagDrills.get(t) ?? 0) + 1);
        for (const t of d.teams ?? []) teamDrills.set(t, (teamDrills.get(t) ?? 0) + 1);
      }
      for (const p of plans) {
        for (const t of p.tags ?? []) tagPlans.set(t, (tagPlans.get(t) ?? 0) + 1);
        if (p.teamId) teamPlans.set(p.teamId, (teamPlans.get(p.teamId) ?? 0) + 1);
      }
      render();
    }

    const tagChip = (tag) => `<button type="button" class="tag-chip" data-tax="edit-tag" data-id="${esc(tag.id)}" `
      + `style="--tag:${esc(tax.tagColor(tag, data.groups))}" title="Tag bearbeiten">`
      + `<span class="tag-chip__dot"></span>${esc(tag.name)}`
      + `<span class="tag-chip__count">${(tagDrills.get(tag.id) ?? 0) + (tagPlans.get(tag.id) ?? 0)}</span></button>`;

    function groupSection(group, tags) {
      const head = group
        ? `<span class="tax-group__dot" style="background:${esc(group.color)}"></span><h3 class="tax-group__name">${esc(group.name)}</h3>`
          + `<span class="tax-group__count">${tags.length}</span>`
          + `<span class="tax-group__actions">${iconBtn('plus', `Tag in „${group.name}“ anlegen`, `data-tax="new-tag" data-group="${esc(group.id)}"`)}`
          + `${iconBtn('pencil', 'Gruppe bearbeiten', `data-tax="edit-group" data-id="${esc(group.id)}"`)}</span>`
        : '<span class="tax-group__dot tax-group__dot--none"></span><h3 class="tax-group__name">Ohne Gruppe</h3>'
          + `<span class="tax-group__count">${tags.length}</span>`;
      const body = tags.length
        ? `<div class="tag-chips">${tags.map(tagChip).join('')}</div>`
        : '<p class="tax-group__empty">Noch keine Tags in dieser Gruppe.</p>';
      return `<section class="tax-group"><header class="tax-group__head">${head}</header>${body}</section>`;
    }

    function render() {
      const { groups, tags, teams } = data;
      const grouped = groups.map((g) => groupSection(g, tags.filter((t) => t.groupId === g.id))).join('');
      const loose = tags.filter((t) => !groups.some((g) => g.id === t.groupId));
      const tagsCard = `<div class="card tax-card"><div class="card__head"><h2 class="card__title">Tags</h2><div class="card__actions">`
        + button({ label: 'Neue Gruppe', variant: 'ghost', icon: 'plus', action: 'tax-new-group' })
        + button({ label: 'Neuer Tag', variant: 'ghost', icon: 'plus', action: 'tax-new-tag' })
        + `</div></div><p class="tax-card__hint">Tippe einen Tag an, um ihn umzubenennen, umzufärben, zu verschieben, zusammenzuführen oder zu löschen.</p>`
        + `${grouped}${loose.length ? groupSection(null, loose) : ''}`
        + (!groups.length && !tags.length ? emptyState({
          icon: 'tag', title: 'Noch keine Tags', text: 'Leg eine Gruppe wie Skill oder Zone an und füll sie mit Tags.', compact: true,
        }) : '')
        + '</div>';

      const teamRows = teams.map((t) => {
        const d = teamDrills.get(t.id) ?? 0;
        const p = teamPlans.get(t.id) ?? 0;
        return `<li class="team-row"><span class="team-row__dot" style="background:${esc(t.color)}"></span>`
          + `<span class="team-row__name">${esc(t.name)}</span>`
          + `<span class="team-row__meta">${plural(d, 'Drill', 'Drills')} · ${plural(p, 'Plan', 'Plans')}</span>`
          + `${iconBtn('pencil', 'Team bearbeiten', `data-tax="edit-team" data-id="${esc(t.id)}"`)}</li>`;
      }).join('');
      const teamsCard = `<div class="card tax-card"><div class="card__head"><h2 class="card__title">Teams</h2>`
        + `${button({ label: 'Neues Team', variant: 'ghost', icon: 'plus', action: 'tax-new-team' })}</div>`
        + (teams.length ? `<ul class="team-list">${teamRows}</ul>` : emptyState({
          icon: 'team', title: 'Noch keine Teams',
          text: 'Leg deine Teams an, z. B. U11 oder U13. Plans gehören zu einem Team, Drills können mehreren Teams zugeordnet sein.',
          compact: true,
        }))
        + '</div>';
      slot.innerHTML = `<div class="tax-grid">${tagsCard}${teamsCard}</div>`;
    }

    // ── Dialoge ──
    const groupSelect = (selected) => `<div class="field"><label class="field__label" for="dlg-group">Gruppe</label>`
      + `<select class="input" id="dlg-group" name="groupId"><option value="">Ohne Gruppe</option>`
      + data.groups.map((g) => `<option value="${esc(g.id)}"${g.id === selected ? ' selected' : ''}>${esc(g.name)}</option>`).join('')
      + '</select></div>';

    async function newTag(groupId = null) {
      const res = await formDialog({
        title: 'Neuer Tag',
        body: nameField('', 'z. B. Breakout') + groupSelect(groupId) + colorField('color', [GROUP_COLOR, ...tax.PALETTE], ''),
        confirmLabel: 'Anlegen',
      });
      const name = res?.values.name?.trim();
      if (!name) return;
      if (tax.findByName(data.tags, name)) { toast(`Den Tag „${name}“ gibt es schon.`); return; }
      await tax.createTag(name, res.values.groupId || null, res.values.color || null);
      toast(`Tag „${name}“ angelegt`);
      await refresh();
    }

    async function editTag(id) {
      const tag = data.tags.find((t) => t.id === id);
      if (!tag) return;
      const others = data.tags.filter((t) => t.id !== id);
      const d = tagDrills.get(id) ?? 0;
      const p = tagPlans.get(id) ?? 0;
      const used = [d && plural(d, 'Drill', 'Drills'), p && plural(p, 'Plan', 'Plans')].filter(Boolean).join(' und ');
      const merge = others.length
        ? `<div class="field"><label class="field__label" for="dlg-merge">Zusammenführen mit</label>`
          + `<select class="input" id="dlg-merge" name="mergeInto"><option value="">– nicht zusammenführen –</option>`
          + others.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')
          + `</select><span class="field__hint">„${esc(tag.name)}“ verschwindet, seine Drills und Plans bekommen den gewählten Tag.</span></div>`
        : '';
      const res = await formDialog({
        title: 'Tag bearbeiten',
        body: nameField(tag.name, 'Name') + groupSelect(tag.groupId)
          + colorField('color', [GROUP_COLOR, ...tax.PALETTE], tag.color ?? '') + merge
          + `<p class="dialog__note">${used ? `Verwendet in ${used}.` : 'Noch nirgends verwendet.'}</p>`,
        extra: [{ label: 'Löschen', value: 'delete', variant: 'destructive-soft' }],
      });
      if (!res) return;
      if (res.action === 'delete') {
        const ok = await confirmDialog({
          title: `Tag „${tag.name}“ löschen?`,
          message: used ? `Er wird aus ${used} entfernt. Drills und Plans selbst bleiben.` : 'Er wird nirgends verwendet.',
          confirmLabel: 'Löschen',
          danger: true,
        });
        if (!ok) return;
        await tax.deleteTag(id);
        toast(`Tag „${tag.name}“ gelöscht`);
        await refresh();
        return;
      }
      if (res.values.mergeInto) {
        const target = data.tags.find((t) => t.id === res.values.mergeInto);
        const ok = await confirmDialog({
          title: `„${tag.name}“ mit „${target.name}“ zusammenführen?`,
          message: `${used ? `Betrifft ${used}. ` : ''}„${tag.name}“ wird danach gelöscht.`,
          confirmLabel: 'Zusammenführen',
        });
        if (!ok) return;
        await tax.mergeTags(id, target.id);
        toast(`„${tag.name}“ in „${target.name}“ zusammengeführt`);
        await refresh();
        return;
      }
      const name = res.values.name?.trim();
      if (!name) { toast('Der Name darf nicht leer sein.'); return; }
      if (others.some((t) => t.name.localeCompare(name, 'de', { sensitivity: 'base' }) === 0)) {
        toast(`Den Tag „${name}“ gibt es schon – zum Vereinen „Zusammenführen mit“ nutzen.`);
        return;
      }
      await tax.saveTag({ ...tag, name, groupId: res.values.groupId || null, color: res.values.color || null });
      await refresh();
    }

    async function newGroup() {
      const res = await formDialog({
        title: 'Neue Gruppe',
        body: nameField('', 'z. B. Saisonphase') + colorField('color', tax.PALETTE, tax.PALETTE[data.groups.length % tax.PALETTE.length].id),
        confirmLabel: 'Anlegen',
      });
      const name = res?.values.name?.trim();
      if (!name) return;
      await tax.createGroup(name, res.values.color);
      await refresh();
    }

    async function editGroup(id) {
      const group = data.groups.find((g) => g.id === id);
      if (!group) return;
      const res = await formDialog({
        title: 'Gruppe bearbeiten',
        body: nameField(group.name, 'Name') + colorField('color', tax.PALETTE, group.color),
        extra: [{ label: 'Löschen', value: 'delete', variant: 'destructive-soft' }],
      });
      if (!res) return;
      if (res.action === 'delete') {
        const n = data.tags.filter((t) => t.groupId === id).length;
        const ok = await confirmDialog({
          title: `Gruppe „${group.name}“ löschen?`,
          message: n ? `Ihre ${plural(n, 'Tag bleibt', 'Tags bleiben')} erhalten und ${n === 1 ? 'landet' : 'landen'} unter „Ohne Gruppe“.` : 'Die Gruppe ist leer.',
          confirmLabel: 'Löschen',
          danger: true,
        });
        if (!ok) return;
        await tax.deleteGroup(id);
        await refresh();
        return;
      }
      const name = res.values.name?.trim();
      if (!name) { toast('Der Name darf nicht leer sein.'); return; }
      await tax.saveGroup({ ...group, name, color: res.values.color || group.color });
      await refresh();
    }

    async function newTeam() {
      const res = await formDialog({
        title: 'Neues Team',
        body: nameField('', 'z. B. U11') + colorField('color', tax.PALETTE, tax.PALETTE[data.teams.length % tax.PALETTE.length].id),
        confirmLabel: 'Anlegen',
      });
      const name = res?.values.name?.trim();
      if (!name) return;
      if (tax.findByName(data.teams, name)) { toast(`Das Team „${name}“ gibt es schon.`); return; }
      await tax.createTeam(name, res.values.color);
      toast(`Team „${name}“ angelegt`);
      await refresh();
    }

    async function editTeam(id) {
      const team = data.teams.find((t) => t.id === id);
      if (!team) return;
      const res = await formDialog({
        title: 'Team bearbeiten',
        body: nameField(team.name, 'Name') + colorField('color', tax.PALETTE, team.color),
        extra: [{ label: 'Löschen', value: 'delete', variant: 'destructive-soft' }],
      });
      if (!res) return;
      if (res.action === 'delete') {
        const d = teamDrills.get(id) ?? 0;
        const p = teamPlans.get(id) ?? 0;
        const ok = await confirmDialog({
          title: `Team „${team.name}“ löschen?`,
          message: d || p
            ? `Es wird aus ${plural(d, 'Drill', 'Drills')} entfernt, ${plural(p, 'Plan ist', 'Plans sind')} danach ohne Team. Drills und Plans bleiben.`
            : 'Das Team wird noch nirgends verwendet.',
          confirmLabel: 'Löschen',
          danger: true,
        });
        if (!ok) return;
        await tax.deleteTeam(id);
        toast(`Team „${team.name}“ gelöscht`);
        await refresh();
        return;
      }
      const name = res.values.name?.trim();
      if (!name) { toast('Der Name darf nicht leer sein.'); return; }
      await tax.saveTeam({ ...team, name, color: res.values.color || team.color });
      await refresh();
    }

    const onClick = (event) => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (action === 'tax-new-tag') { newTag(); return; }
      if (action === 'tax-new-group') { newGroup(); return; }
      if (action === 'tax-new-team') { newTeam(); return; }
      const btn = event.target.closest('[data-tax]');
      if (!btn) return;
      const { id } = btn.dataset;
      switch (btn.dataset.tax) {
        case 'new-tag': newTag(btn.dataset.group); break;
        case 'edit-tag': editTag(id); break;
        case 'edit-group': editGroup(id); break;
        case 'edit-team': editTeam(id); break;
        default: break;
      }
    };
    root.addEventListener('click', onClick);
    await refresh();
    return () => root.removeEventListener('click', onClick);
  },
};
