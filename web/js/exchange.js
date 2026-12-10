// Austausch zwischen Trainern: .drill- und .plan-Dateien.
// Auf Windows und iPad identisch, verschlüsselt (nur mit CoachD lesbar),
// mit allen Daten – ein Plan nimmt seine Drills und deren Tags mit.
//
// Aufbau der Datei:  "COACHD" | Format (1 Byte) | Flags (1 Byte, Bit 0 = gzip) | IV (12 Byte) | AES-GCM-Daten

import { newDrill, upgradeDrill, uid } from './drill/model.js';
import { attachBackground, isImageFile, loadImageFile } from './drill/background.js';
import * as store from './store.js';
import * as tax from './taxonomy.js';
import { esc, formDialog, toast } from './ui.js';
import { VERSION } from './version.js';
import { importCoachThemPdf } from './coachthem-import.js';
import { isPdfFile } from './coachthem.js';
import { PdfError } from './pdf/reader.js';
import { requireEdit } from './license.js';
import { BACKUP_EXTENSION, isBackupFile, restoreBackup } from './backup.js';

const MAGIC = 'COACHD';
const FORMAT = 1;
const FLAG_GZIP = 1;
const HEADER = MAGIC.length + 2;
// Fester App-Schlüssel: macht die Dateien nur für CoachD lesbar.
// (Hat nichts mit dem Lizenz-Schlüssel zu tun.)
const APP_KEY_SEED = 'CoachD Austausch-Dateien v1 · Eishockey · drill+plan';
export const EXTENSIONS = ['drill', 'plan'];

let keyPromise = null;
function appKey() {
  keyPromise ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(APP_KEY_SEED))
    .then((raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']));
  return keyPromise;
}

async function pipe(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ── Verpacken / Entpacken ──
export async function encodeFile(payload) {
  let data = new TextEncoder().encode(JSON.stringify(payload));
  let flags = 0;
  if (typeof CompressionStream !== 'undefined') {
    data = await pipe(data, new CompressionStream('gzip'));
    flags |= FLAG_GZIP;
  }
  const header = new Uint8Array(HEADER);
  header.set(new TextEncoder().encode(MAGIC), 0);
  header[MAGIC.length] = FORMAT;
  header[MAGIC.length + 1] = flags;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, await appKey(), data));
  const out = new Uint8Array(HEADER + iv.length + cipher.length);
  out.set(header, 0);
  out.set(iv, HEADER);
  out.set(cipher, HEADER + iv.length);
  return out;
}

export class ExchangeError extends Error {}

export async function decodeFile(bytes) {
  const magic = new TextDecoder().decode(bytes.slice(0, MAGIC.length));
  if (magic !== MAGIC) throw new ExchangeError('Das ist keine CoachD-Datei.');
  const header = bytes.slice(0, HEADER);
  if (header[MAGIC.length] > FORMAT) throw new ExchangeError('Die Datei stammt aus einer neueren CoachD-Version. Bitte aktualisiere CoachD.');
  const iv = bytes.slice(HEADER, HEADER + 12);
  let data;
  try {
    data = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: header }, await appKey(), bytes.slice(HEADER + 12)));
  } catch {
    throw new ExchangeError('Die Datei ist beschädigt.');
  }
  if (header[MAGIC.length + 1] & FLAG_GZIP) {
    if (typeof DecompressionStream === 'undefined') throw new ExchangeError('Dieses Gerät kann die Datei nicht entpacken. Bitte aktualisiere das System.');
    data = await pipe(data, new DecompressionStream('gzip'));
  }
  const payload = JSON.parse(new TextDecoder().decode(data));
  if (payload?.format !== 'coachd' || !['drill', 'plan', 'backup'].includes(payload.kind)) throw new ExchangeError('Die Datei enthält keinen Drill und keinen Plan.');
  return payload;
}

// ── Exportieren ──
async function taxonomyFor(drills, plan) {
  const taxo = await tax.load();
  const tagIds = new Set(drills.flatMap((d) => d.tags ?? []));
  const teamIds = new Set([...drills.flatMap((d) => d.teams ?? []), plan?.teamId].filter(Boolean));
  const groupName = (id) => taxo.groups.find((g) => g.id === id);
  return {
    tags: taxo.tags.filter((t) => tagIds.has(t.id)).map((t) => {
      const g = groupName(t.groupId);
      return { id: t.id, name: t.name, color: t.color ?? null, group: g ? { name: g.name, color: g.color ?? null } : null };
    }),
    teams: taxo.teams.filter((t) => teamIds.has(t.id)).map((t) => ({ id: t.id, name: t.name, color: t.color ?? null })),
  };
}

const safeName = (text) => String(text || 'CoachD').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'CoachD';

export async function drillFile(drill) {
  const payload = { format: 'coachd', kind: 'drill', version: FORMAT, app: VERSION, exportedAt: new Date().toISOString(),
    drill: structuredClone(drill), ...(await taxonomyFor([drill], null)) };
  return new File([await encodeFile(payload)], `${safeName(drill.name)}.drill`, { type: 'application/octet-stream' });
}

export async function planFile(plan) {
  const ids = [...new Set(plan.items.map((it) => it.drillId))];
  const drills = (await Promise.all(ids.map((id) => store.drills.get(id)))).filter(Boolean);
  const payload = { format: 'coachd', kind: 'plan', version: FORMAT, app: VERSION, exportedAt: new Date().toISOString(),
    plan: structuredClone(plan), drills, ...(await taxonomyFor(drills, plan)) };
  const name = [plan.isTemplate ? 'Vorlage' : plan.date, plan.name].filter(Boolean).join(' ');
  return new File([await encodeFile(payload)], `${safeName(name)}.plan`, { type: 'application/octet-stream' });
}

/** iPad: Teilen-Menü (WhatsApp, Mail, AirDrop, Dateien). Sonst: Datei sichern (Downloads). */
export async function deliverFile(file) {
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      console.warn('Teilen nicht möglich, sichere stattdessen', err);
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  toast(`„${file.name}“ gesichert`);
  return 'saved';
}

export async function shareDrill(drill) {
  try { await deliverFile(await drillFile(drill)); } catch (err) { console.error(err); toast('Die Datei konnte nicht erstellt werden.'); }
}
export async function sharePlan(plan) {
  try { await deliverFile(await planFile(plan)); } catch (err) { console.error(err); toast('Die Datei konnte nicht erstellt werden.'); }
}

// ── Importieren ──
const stamp = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}, ${time} Uhr`;
};

/**
 * Tags und Teams der Datei auf die eigenen abbilden (gleicher Name = gleicher Tag).
 * create = false: nur vergleichen, fehlende Tags bekommen einen Platzhalter.
 */
async function mapTaxonomy(payload, create) {
  const taxo = await tax.load();
  const tagMap = new Map();
  for (const t of payload.tags ?? []) {
    let tag = tax.findByName(taxo.tags, t.name);
    if (!tag && !create) { tagMap.set(t.id, `neu:${t.name}`); continue; }
    if (!tag) {
      let groupId = null;
      if (t.group?.name) {
        let group = tax.findByName(taxo.groups, t.group.name);
        if (!group) { group = await tax.createGroup(t.group.name, t.group.color); taxo.groups.push(group); }
        groupId = group.id;
      }
      tag = await tax.createTag(t.name, groupId, t.color);
      taxo.tags.push(tag);
    }
    tagMap.set(t.id, tag.id);
  }
  // Teams nur übernehmen, wenn es sie hier schon gibt (fremde Mannschaften nicht anlegen)
  const teamMap = new Map();
  for (const t of payload.teams ?? []) {
    const team = tax.findByName(taxo.teams, t.name);
    if (team) teamMap.set(t.id, team.id);
  }
  return { tagMap, teamMap };
}

async function askConflict(label, existing, incoming, remaining) {
  const result = await formDialog({
    title: 'Schon vorhanden',
    body: `<p class="dialog__text">„${esc(label)}“ ist schon in CoachD`
      + `${existing.updatedAt ? ` (dein Stand vom ${esc(stamp(existing.updatedAt))})` : ''}. `
      + `Die Datei hat den Stand vom ${esc(stamp(incoming.updatedAt))}.</p>`
      + (remaining > 0 ? `<label class="check-row"><input type="checkbox" name="all" value="1"> Für alle weiteren (${remaining}) übernehmen</label>` : ''),
    confirmLabel: 'Ersetzen',
    extra: [{ value: 'copy', label: 'Als Kopie behalten', variant: 'secondary' }],
  });
  if (!result) return null;
  return { choice: result.action === 'copy' ? 'copy' : 'replace', all: result.values.all === '1' };
}

const comparable = (obj) => JSON.stringify({ ...obj, updatedAt: undefined, createdAt: undefined });

/**
 * Inhalt einer Datei übernehmen. Erst alle Rückfragen, dann schreiben –
 * bei „Abbrechen“ bleibt alles unverändert. Liefert { kind, id, name, drills } oder null.
 */
export async function importPayload(payload) {
  const incomingDrills = (payload.kind === 'drill' ? [payload.drill] : payload.drills ?? []).map((d) => upgradeDrill(structuredClone(d)));
  const plan = payload.kind === 'plan' ? structuredClone(payload.plan) : null;

  // 1. Konflikte sammeln
  const entries = [];
  for (const d of incomingDrills) entries.push({ type: 'drill', item: d, existing: await store.drills.get(d.id), label: d.name || 'Drill' });
  if (plan) entries.push({ type: 'plan', item: plan, existing: await store.plans.get(plan.id), label: plan.name || 'Plan' });

  // 2. Rückfragen (identische Elemente ohne Rückfrage behalten)
  const mapper = ({ tagMap, teamMap }) => ({
    drill: (d) => ({ ...d,
      tags: (d.tags ?? []).map((id) => tagMap.get(id)).filter(Boolean),
      teams: (d.teams ?? []).map((id) => teamMap.get(id)).filter(Boolean) }),
    plan: (p) => ({ ...p, teamId: p.teamId ? teamMap.get(p.teamId) ?? null : null }),
  });
  const preview = mapper(await mapTaxonomy(payload, false));
  const comparableIncoming = (e) => comparable(e.type === 'drill' ? preview.drill(e.item) : preview.plan(e.item));

  let forAll = null;
  const conflicts = entries.filter((e) => e.existing && comparable(e.existing) !== comparableIncoming(e));
  for (const e of entries) {
    if (!e.existing) e.action = 'new';
    else if (!conflicts.includes(e)) e.action = 'same';
  }
  for (let i = 0; i < conflicts.length; i += 1) {
    const e = conflicts[i];
    if (forAll) { e.action = forAll; continue; }
    const answer = await askConflict(e.label, e.existing, e.item, conflicts.length - i - 1);
    if (!answer) return null;
    e.action = answer.choice;
    if (answer.all) forAll = answer.choice;
  }

  // 3. Schreiben – erst jetzt fehlende Tags anlegen
  const final = mapper(await mapTaxonomy(payload, true));
  for (const e of entries) e.item = e.type === 'drill' ? final.drill(e.item) : final.plan(e.item);
  const now = new Date().toISOString();
  const idMap = new Map();
  const drillsToWrite = [];
  for (const e of entries.filter((x) => x.type === 'drill')) {
    const d = e.item;
    if (e.action === 'same') continue;
    if (e.action === 'copy') {
      const newId = uid();
      idMap.set(d.id, newId);
      d.id = newId;
      d.name = `${d.name || 'Drill'} (Kopie)`;
      d.createdAt = now;
    }
    drillsToWrite.push(d);
  }
  if (drillsToWrite.length) await store.drills.putAll(drillsToWrite);
  let result;
  if (payload.kind === 'plan') {
    const e = entries.find((x) => x.type === 'plan');
    const plan = e.item;
    // Ein unveränderter Plan bleibt, wie er ist (zeigt weiter auf deine Drills)
    if (e.action !== 'same') {
      plan.items = (plan.items ?? []).map((it) => ({ ...it, drillId: idMap.get(it.drillId) ?? it.drillId }));
      if (e.action === 'copy') {
        plan.id = uid();
        plan.name = `${plan.name || 'Plan'} (Kopie)`;
        plan.createdAt = now;
      }
      await store.plans.put(plan);
    }
    result = { kind: 'plan', id: plan.id, name: plan.name, drills: incomingDrills.length, isTemplate: Boolean(plan.isTemplate) };
  } else {
    const d = entries[0].item;
    result = { kind: 'drill', id: d.id, name: d.name, drills: 1 };
  }
  return result;
}

/** Drill-Bild (z. B. aus CoachThem) → neuer Drill mit dem Bild als Hintergrund. */
async function importImage(file) {
  const image = await loadImageFile(file);
  const drill = newDrill();
  drill.name = String(file.name || 'Drill-Bild').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Drill-Bild';
  const step = drill.steps[0];
  step.surface = 'blank';
  step.orientation = image.w >= image.h ? 'landscape' : 'portrait';
  attachBackground(drill, step, image);
  await store.drills.put(drill);
  return { kind: 'drill', id: drill.id, name: drill.name, drills: 1, image: true };
}

export const isImportable = (file) => isExchangeFile(file.name) || isBackupFile(file.name) || isImageFile(file) || isPdfFile(file);

/** Dateien (aus Auswahl, Ablegen oder Doppelklick) importieren und das Ergebnis öffnen. */
export async function importFiles(files) {
  if (!requireEdit()) return;
  const results = [];
  for (const file of files) {
    try {
      if (!(file instanceof Uint8Array) && isImageFile(file)) {
        results.push(await importImage(file));
        continue;
      }
      if (!(file instanceof Uint8Array) && isPdfFile(file)) {
        const result = await importCoachThemPdf(file);
        if (!result) { toast('Import abgebrochen'); return; }
        results.push(result);
        continue;
      }
      const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer());
      const payload = await decodeFile(bytes);
      if (payload.kind === 'backup') {
        // Sicherung: eigene Rückfrage, danach zur Bibliothek
        if (await restoreBackup(payload)) location.hash = '#/drills';
        return;
      }
      const result = await importPayload(payload);
      if (!result) { toast('Import abgebrochen'); return; }
      results.push(result);
    } catch (err) {
      console.error(err);
      const name = file.name ? `„${file.name}“: ` : '';
      toast(err instanceof ExchangeError || err instanceof PdfError ? `${name}${err.message}` : `${name}Die Datei konnte nicht gelesen werden.`);
    }
  }
  if (!results.length) return;
  if (results.length === 1) {
    const r = results[0];
    toast(r.kind === 'plan'
      ? `${r.isTemplate ? 'Vorlage' : 'Plan'} „${r.name}“ importiert (${r.drills} ${r.drills === 1 ? 'Drill' : 'Drills'})`
      : r.image ? `Drill „${r.name}“ aus Bild angelegt` : `Drill „${r.name}“ importiert`);
    location.hash = `#/${r.kind}/${encodeURIComponent(r.id)}`;
  } else {
    toast(`${results.length} Dateien importiert`);
    location.hash = results.some((r) => r.kind === 'plan') ? '#/plans' : '#/drills';
  }
}

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Dateiauswahl öffnen (iPad: Dateien-App). */
export function pickAndImport() {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  // iPadOS kennt .drill/.plan nicht und würde sie sonst ausgrauen
  if (!isIos()) input.accept = [...EXTENSIONS.map((e) => `.${e}`), `.${BACKUP_EXTENSION}`, '.pdf', 'application/pdf', 'image/*'].join(',');
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.remove();
    if (files.length) importFiles(files);
  });
  document.body.append(input);
  input.click();
}

export const isExchangeFile = (name) => EXTENSIONS.some((ext) => String(name).toLowerCase().endsWith(`.${ext}`));

/** Windows: Datei per Doppelklick geöffnet (Tauri-Hülle reicht die Pfade weiter). */
export function connectDesktopShell() {
  const tauri = window.__TAURI__;
  if (!tauri?.core?.invoke) return;
  const openPending = async () => {
    try {
      const paths = await tauri.core.invoke('take_open_files');
      const files = [];
      for (const path of paths) {
        const bytes = new Uint8Array(await tauri.core.invoke('read_open_file', { path }));
        const name = path.split(/[\\/]/).pop();
        files.push(Object.assign(bytes, { name }));
      }
      if (files.length) importFiles(files);
    } catch (err) {
      console.error(err);
    }
  };
  tauri.event?.listen?.('open-files', openPending);
  openPending();
}
