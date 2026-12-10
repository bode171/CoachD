// Sicherung: alle Drills, Plans, Tags, Tag-Gruppen und Teams in einer .coachd-Datei.
// Gespeichert wird, wo du willst: Windows mit „Speichern unter“, iPad über „In Dateien sichern“.
// Wiederherstellen: ergänzen (Neueres gewinnt) oder alles durch die Sicherung ersetzen.
// Lizenz und Einstellungen sind nicht in der Sicherung.

import * as store from './store.js';
import * as tax from './taxonomy.js';
import { upgradeDrill } from './drill/model.js';
import { confirmDialog, esc, formDialog, toast } from './ui.js';
import { VERSION } from './version.js';
import { ExchangeError, decodeFile, deliverFile, encodeFile } from './exchange.js';
import { requireEdit } from './license.js';

export const BACKUP_EXTENSION = 'coachd';
export const isBackupFile = (name) => String(name).toLowerCase().endsWith(`.${BACKUP_EXTENSION}`);

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const stamp = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`;
};

export async function backupFile() {
  const [drills, plans, tags, tagGroups, teams] = await Promise.all(
    [store.drills, store.plans, store.tags, store.tagGroups, store.teams].map((c) => c.all()));
  const payload = { format: 'coachd', kind: 'backup', version: 1, app: VERSION, exportedAt: new Date().toISOString(),
    drills, plans, tags, tagGroups, teams };
  const file = new File([await encodeFile(payload)], `CoachD-Sicherung ${today()}.${BACKUP_EXTENSION}`, { type: 'application/octet-stream' });
  return { file, drills: drills.length, plans: plans.length };
}

/** Windows/Chromium: „Speichern unter“ mit Ordnerwahl. iPad: Teilen-Menü („In Dateien sichern“). */
async function saveWithChoice(file) {
  if (typeof window.showSaveFilePicker === 'function' && !isIos()) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: file.name,
        types: [{ description: 'CoachD-Sicherung', accept: { 'application/octet-stream': [`.${BACKUP_EXTENSION}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(file);
      await writable.close();
      return 'saved';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      console.warn('Speichern unter nicht möglich, nutze Download', err);
    }
  }
  return deliverFile(file);
}

/** Sicherung erstellen – geht auch ohne Lizenz (deine Daten gehören dir). */
export async function createBackup() {
  try {
    const { file, drills, plans } = await backupFile();
    const result = await saveWithChoice(file);
    if (result === 'cancelled') return false;
    await store.meta.set('lastBackup', new Date().toISOString());
    toast(`Sicherung erstellt: ${plural(drills, 'Drill', 'Drills')}, ${plural(plans, 'Plan', 'Plans')}`);
    return true;
  } catch (err) {
    console.error(err);
    toast('Die Sicherung konnte nicht erstellt werden.');
    return false;
  }
}

export const lastBackup = () => store.meta.get('lastBackup');
export const lastBackupText = async () => {
  const iso = await lastBackup();
  return iso ? stamp(iso) : 'Noch keine';
};

const newer = (a, b) => (a.updatedAt ?? a.createdAt ?? '') > (b.updatedAt ?? b.createdAt ?? '');
const sameName = (a, b) => String(a ?? '').trim().localeCompare(String(b ?? '').trim(), 'de', { sensitivity: 'base' }) === 0;

/** Alles löschen und den Stand der Sicherung übernehmen. */
async function replaceAll(b) {
  const collections = [store.drills, store.plans, store.tags, store.tagGroups, store.teams];
  for (const c of collections) await c.clear();
  await store.tagGroups.putAll(b.tagGroups ?? []);
  await store.tags.putAll(b.tags ?? []);
  await store.teams.putAll(b.teams ?? []);
  await store.drills.putAll((b.drills ?? []).map(upgradeDrill));
  await store.plans.putAll(b.plans ?? []);
  return { drills: b.drills?.length ?? 0, plans: b.plans?.length ?? 0 };
}

/** Fehlendes ergänzen; gibt es einen Eintrag schon, gewinnt der neuere Stand. Tags mit gleichem Namen werden zusammengelegt. */
async function mergeInto(b) {
  const cur = await tax.load();
  const groupMap = new Map();
  const newGroups = [];
  for (const g of b.tagGroups ?? []) {
    const hit = cur.groups.find((x) => x.id === g.id) ?? cur.groups.find((x) => sameName(x.name, g.name));
    if (hit) groupMap.set(g.id, hit.id);
    else { groupMap.set(g.id, g.id); newGroups.push(g); }
  }
  const tagMap = new Map();
  const newTags = [];
  for (const t of b.tags ?? []) {
    const groupId = t.groupId ? groupMap.get(t.groupId) ?? null : null;
    const hit = cur.tags.find((x) => x.id === t.id) ?? cur.tags.find((x) => sameName(x.name, t.name));
    if (hit) tagMap.set(t.id, hit.id);
    else { tagMap.set(t.id, t.id); newTags.push({ ...t, groupId }); }
  }
  const teamMap = new Map();
  const newTeams = [];
  for (const t of b.teams ?? []) {
    const hit = cur.teams.find((x) => x.id === t.id) ?? cur.teams.find((x) => sameName(x.name, t.name));
    if (hit) teamMap.set(t.id, hit.id);
    else { teamMap.set(t.id, t.id); newTeams.push(t); }
  }
  if (newGroups.length) await store.tagGroups.putAll(newGroups);
  if (newTags.length) await store.tags.putAll(newTags);
  if (newTeams.length) await store.teams.putAll(newTeams);

  const pick = async (items, collection, map) => {
    const existing = new Map((await collection.all()).map((x) => [x.id, x]));
    const out = [];
    for (const item of items ?? []) {
      const have = existing.get(item.id);
      if (!have || newer(item, have)) out.push(map(item));
    }
    if (out.length) await collection.putAll(out);
    return out.length;
  };
  const drills = await pick(b.drills, store.drills, (d) => upgradeDrill({ ...structuredClone(d),
    tags: (d.tags ?? []).map((id) => tagMap.get(id)).filter(Boolean),
    teams: (d.teams ?? []).map((id) => teamMap.get(id)).filter(Boolean) }));
  const plans = await pick(b.plans, store.plans, (p) => ({ ...structuredClone(p),
    teamId: p.teamId ? teamMap.get(p.teamId) ?? null : null }));
  return { drills, plans };
}

/** Inhalt einer Sicherungsdatei wiederherstellen (nach Rückfrage). Liefert true, wenn etwas übernommen wurde. */
export async function restoreBackup(payload) {
  if (!requireEdit()) return false;
  const nd = payload.drills?.length ?? 0;
  const np = payload.plans?.length ?? 0;
  const answer = await formDialog({
    title: 'Sicherung wiederherstellen',
    body: `<p class="dialog__text">Die Sicherung vom ${esc(stamp(payload.exportedAt))} enthält `
      + `${esc(plural(nd, 'Drill', 'Drills'))} und ${esc(plural(np, 'Plan', 'Plans'))}.</p>`
      + '<p class="dialog__text"><strong>Ergänzen:</strong> Deine jetzigen Drills und Plans bleiben. '
      + 'Was fehlt, kommt dazu; gibt es etwas doppelt, gilt der neuere Stand.</p>'
      + '<p class="dialog__text"><strong>Alles ersetzen:</strong> CoachD wird genau auf den Stand der Sicherung gesetzt.</p>',
    confirmLabel: 'Ergänzen',
    extra: [{ value: 'replace', label: 'Alles ersetzen …', variant: 'destructive-soft' }],
  });
  if (!answer) return false;
  if (answer.action === 'replace') {
    const ok = await confirmDialog({
      title: 'Alles ersetzen?',
      message: 'Alle Drills, Plans, Tags und Teams, die jetzt in CoachD sind, werden gelöscht und durch die Sicherung ersetzt. '
        + 'Das lässt sich nicht rückgängig machen. Tipp: Erstelle vorher eine Sicherung vom jetzigen Stand.',
      confirmLabel: 'Alles ersetzen',
      danger: true,
    });
    if (!ok) return false;
  }
  try {
    const r = answer.action === 'replace' ? await replaceAll(payload) : await mergeInto(payload);
    toast(answer.action === 'replace'
      ? `Wiederhergestellt: ${plural(r.drills, 'Drill', 'Drills')}, ${plural(r.plans, 'Plan', 'Plans')}`
      : (r.drills || r.plans
        ? `Ergänzt: ${plural(r.drills, 'Drill', 'Drills')}, ${plural(r.plans, 'Plan', 'Plans')}`
        : 'Alles war schon aktuell – nichts geändert'));
    return true;
  } catch (err) {
    console.error(err);
    toast('Die Sicherung konnte nicht wiederhergestellt werden.');
    return false;
  }
}

/** Sicherungsdatei auswählen (iPad: Dateien-App) und wiederherstellen. */
export function pickBackup() {
  if (!requireEdit()) return;
  const input = document.createElement('input');
  input.type = 'file';
  // iPadOS kennt .coachd nicht und würde die Datei sonst ausgrauen
  if (!isIos()) input.accept = `.${BACKUP_EXTENSION}`;
  input.style.display = 'none';
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.remove();
    if (!file) return;
    try {
      const payload = await decodeFile(new Uint8Array(await file.arrayBuffer()));
      if (payload.kind !== 'backup') {
        toast('Das ist keine Sicherung. Drills und Plans öffnest du über „Importieren“.');
        return;
      }
      if (await restoreBackup(payload)) location.hash = '#/drills';
    } catch (err) {
      console.error(err);
      toast(err instanceof ExchangeError ? err.message : 'Die Datei konnte nicht gelesen werden.');
    }
  });
  document.body.append(input);
  input.click();
}
