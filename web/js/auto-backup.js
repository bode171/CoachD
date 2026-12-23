// Automatische Sicherung (nur Windows-App): eine .coachd-Datei pro Tag in Dokumente\CoachD-Sicherungen.
// Der Ordner liegt außerhalb der App-Daten und übersteht deshalb auch eine Deinstallation.
// Ist die Bibliothek leer, obwohl es Sicherungen gibt, bietet CoachD die neueste zum Wiederherstellen an.

import * as store from './store.js';
import { backupFile, localDay, restoreBackup } from './backup.js';
import { decodeFile } from './exchange.js';
import { canEdit, onLicenseChange } from './license.js';
import { isTauri } from './platform.js';

const CHECK_MS = 5 * 60 * 1000;
const START_MS = 5000;
const invoke = (...args) => window.__TAURI__.core.invoke(...args);

/** Kennung dieser Datenbank im Dateinamen: Nach einem Datenverlust überschreibt der neue Stand nie die alten Dateien. */
async function databaseKey() {
  let key = await store.meta.get('autoBackupKey');
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await store.meta.set('autoBackupKey', key);
  }
  return key;
}

let running = null;
/** Sichern, wenn sich seit dem letzten Mal etwas geändert hat. */
export function autoBackup() {
  running ??= write().catch((err) => console.error('Automatische Sicherung fehlgeschlagen', err)).finally(() => { running = null; });
  return running;
}

async function write() {
  const { file, drills, plans, content } = await backupFile();
  if (!drills && !plans) return; // nie einen leeren Stand sichern
  const name = `CoachD-Auto ${localDay()} ${await databaseKey()}.coachd`;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content)));
  const mark = `${name}|${[...digest].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const last = await store.meta.get('autoBackup');
  if (last?.mark === mark && (await listBackups()).includes(name)) return;
  await invoke('auto_backup_write', new Uint8Array(await file.arrayBuffer()), { headers: { 'x-name': encodeURIComponent(name) } });
  await store.meta.set('autoBackup', { mark, at: new Date().toISOString() });
}

/** Dateinamen, neueste zuerst. */
const listBackups = () => invoke('auto_backup_list');

export async function autoBackupInfo() {
  if (!isTauri) return null;
  const last = await store.meta.get('autoBackup');
  return { at: last?.at ?? null, folder: await invoke('auto_backup_folder') };
}

let offered = false;
async function offerRestore() {
  if (offered || !canEdit()) return;
  offered = true;
  const [drills, plans] = await Promise.all([store.drills.all(), store.plans.all()]);
  if (drills.length || plans.length) return;
  const [newest] = await listBackups();
  if (!newest || (await store.meta.get('restoreDeclined')) === newest) return;
  const payload = await decodeFile(new Uint8Array(await invoke('auto_backup_read', { name: newest })));
  if (payload.kind !== 'backup') return;
  const done = await restoreBackup(payload, 'CoachD ist leer, aber auf diesem PC gibt es noch eine automatische Sicherung.');
  if (done) location.reload();
  else await store.meta.set('restoreDeclined', newest);
}

/** Nach dem Start aufrufen (nach dem Lizenz-Dialog). */
export function startAutoBackup() {
  if (!isTauri) return;
  const offer = () => offerRestore().catch((err) => console.error('Sicherung nicht lesbar', err));
  offer();
  onLicenseChange(offer);
  setTimeout(autoBackup, START_MS);
  setInterval(autoBackup, CHECK_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autoBackup(); });
}
