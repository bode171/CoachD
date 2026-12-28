// Tags (in Gruppen) und Teams: anlegen, umbenennen, löschen, zusammenführen.
// Drills speichern nur die IDs (drill.tags, drill.teams); Plans Tags und ein Team (plan.tags, plan.teamId).

import * as store from './store.js';
import { uid } from './drill/model.js';

/** Farben für Gruppen, Tags und Teams (gut lesbar auf Weiß). */
export const PALETTE = [
  { id: '#0A64D6', label: 'Blau' },
  { id: '#1F8A70', label: 'Grün' },
  { id: '#6E3AD6', label: 'Lila' },
  { id: '#E07A00', label: 'Orange' },
  { id: '#D70015', label: 'Rot' },
  { id: '#C2367A', label: 'Pink' },
  { id: '#0E8FA3', label: 'Türkis' },
  { id: '#6E6E73', label: 'Grau' },
];

const DEFAULT_GROUPS = [
  ['Skill', '#0A64D6'],
  ['Spielsituation', '#6E3AD6'],
  ['Zone', '#0E8FA3'],
  ['Goalie', '#1F8A70'],
  ['Altersklasse', '#E07A00'],
  ['Saisonphase', '#C2367A'],
];

const byName = (a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' });
const sameName = (a, b) => a.trim().localeCompare(b.trim(), 'de', { sensitivity: 'base' }) === 0;

let readyPromise = null;

/**
 * Einmal pro Start: Standard-Gruppen anlegen (nur beim allerersten Mal) und
 * Text-Tags älterer Drills in echte Tags umwandeln.
 */
export function ready() {
  readyPromise ??= (async () => {
    if (!(await store.meta.get('groupsSeeded'))) {
      const existing = await store.tagGroups.all();
      if (!existing.length) {
        await store.systemWrite(() => store.tagGroups.putAll(DEFAULT_GROUPS.map(([name, color], order) => ({ id: uid(), name, color, order }))));
      }
      await store.meta.set('groupsSeeded', true);
    }
    const drills = await store.drills.all();
    const legacy = drills.filter((d) => (d.schema ?? 1) < 2);
    if (legacy.length) {
      const tags = await store.tags.all();
      const created = [];
      for (const drill of legacy) {
        drill.tags = (drill.tags ?? []).map((name) => {
          const text = String(name).trim();
          if (!text) return null;
          let tag = [...tags, ...created].find((t) => sameName(t.name, text));
          if (!tag) {
            tag = { id: uid(), name: text, groupId: null, color: null };
            created.push(tag);
          }
          return tag.id;
        }).filter(Boolean);
        drill.tags = [...new Set(drill.tags)];
        drill.teams ??= [];
        drill.schema = 2;
      }
      await store.systemWrite(async () => {
        if (created.length) await store.tags.putAll(created);
        await store.drills.putAll(legacy);
      });
    }
  })();
  return readyPromise;
}

/** Alles auf einmal laden, sortiert. */
export async function load() {
  await ready();
  const [groups, tags, teams] = await Promise.all([store.tagGroups.all(), store.tags.all(), store.teams.all()]);
  groups.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || byName(a, b));
  tags.sort(byName);
  teams.sort(byName);
  return { groups, tags, teams };
}

/** Farbe eines Tags: eigene Farbe, sonst die seiner Gruppe, sonst Grau. */
export function tagColor(tag, groups) {
  return tag?.color || groups.find((g) => g.id === tag?.groupId)?.color || '#6E6E73';
}

export const findByName = (list, name) => list.find((x) => sameName(x.name, name));

// ── Tags ────────────────────────────────────────────────────────────────

export async function createTag(name, groupId = null, color = null) {
  const tags = await store.tags.all();
  const existing = findByName(tags, name);
  if (existing) return existing;
  const tag = { id: uid(), name: name.trim(), groupId, color };
  await store.tags.put(tag);
  return tag;
}

export const saveTag = (tag) => store.tags.put(tag);

/** Drills oder Plans, die eine Bedingung erfüllen, ändern und speichern. */
async function updateWhere(collection, test, change) {
  const items = (await collection.all()).filter(test);
  items.forEach(change);
  if (items.length) await collection.putAll(items);
}
/** Tag in allen Drills und Plans ersetzen; targetId = null entfernt ihn. */
async function replaceTag(tagId, targetId) {
  for (const collection of [store.drills, store.plans]) {
    await updateWhere(collection, (x) => x.tags?.includes(tagId), (x) => {
      x.tags = [...new Set(x.tags.map((t) => (t === tagId ? targetId : t)).filter(Boolean))];
    });
  }
}

export async function deleteTag(tagId) {
  await replaceTag(tagId, null);
  await store.tags.remove(tagId);
}

/** Tag `sourceId` in `targetId` aufgehen lassen: Drills und Plans bekommen den Ziel-Tag, die Quelle verschwindet. */
export async function mergeTags(sourceId, targetId) {
  if (sourceId === targetId) return;
  await replaceTag(sourceId, targetId);
  await store.tags.remove(sourceId);
}

// ── Gruppen ─────────────────────────────────────────────────────────────

export async function createGroup(name, color) {
  const groups = await store.tagGroups.all();
  const group = { id: uid(), name: name.trim(), color, order: Math.max(-1, ...groups.map((g) => g.order ?? 0)) + 1 };
  await store.tagGroups.put(group);
  return group;
}

export const saveGroup = (group) => store.tagGroups.put(group);

/** Gruppe löschen – ihre Tags bleiben erhalten (ohne Gruppe). */
export async function deleteGroup(groupId) {
  const tags = (await store.tags.all()).filter((t) => t.groupId === groupId);
  tags.forEach((t) => { t.groupId = null; });
  if (tags.length) await store.tags.putAll(tags);
  await store.tagGroups.remove(groupId);
}

// ── Teams ───────────────────────────────────────────────────────────────

export async function createTeam(name, color) {
  const team = { id: uid(), name: name.trim(), color };
  await store.teams.put(team);
  return team;
}

export const saveTeam = (team) => store.teams.put(team);

export async function deleteTeam(teamId) {
  await updateWhere(store.drills, (d) => d.teams?.includes(teamId), (d) => { d.teams = d.teams.filter((t) => t !== teamId); });
  await updateWhere(store.plans, (p) => p.teamId === teamId, (p) => { p.teamId = null; });
  await store.teams.remove(teamId);
}

// ── Nutzung ─────────────────────────────────────────────────────────────

/**
 * Wie oft und wann zuletzt ein Drill in einem Plan vorkam (Vorlagen zählen nicht).
 * Plan: { date: 'JJJJ-MM-TT', isTemplate, items: [{ drillId, minutes }] }
 * → Map drillId → { count, last: 'JJJJ-MM-TT' | null }
 */
export function drillUsage(plans) {
  const usage = new Map();
  for (const plan of plans) {
    if (plan.isTemplate) continue;
    const seen = new Set();
    for (const item of plan.items ?? []) {
      if (!item.drillId || seen.has(item.drillId)) continue;
      seen.add(item.drillId);
      const u = usage.get(item.drillId) ?? { count: 0, last: null };
      u.count += 1;
      if (plan.date && (!u.last || plan.date > u.last)) u.last = plan.date;
      usage.set(item.drillId, u);
    }
  }
  return usage;
}
