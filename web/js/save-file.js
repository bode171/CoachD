// Dateien sichern – überall gleich:
// Windows (Programm und Chrome/Edge): „Speichern unter“-Fenster, das im zuletzt benutzten Ordner aufgeht.
// iPad: Teilen-Menü mit „In Dateien sichern“ (merkt sich den Ordner selbst). Sonst: normaler Download.

import * as store from './store.js';
import { toast } from './ui.js';

export const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const hasPicker = () => typeof window.showSaveFilePicker === 'function' && !isIos();
const inTauri = () => Boolean(window.__TAURI__);

export const canShareFile = (file) => {
  try { return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); } catch { return false; }
};

/** Öffnet „Speichern unter“. kind (z. B. 'pdf') trennt die gemerkten Ordner. */
async function pickTarget(name, { kind, description, accept }) {
  const metaKey = `saveTarget:${kind}`;
  const options = { suggestedName: name, types: [{ description, accept }] };
  // Die zuletzt gesicherte Datei zeigt auf den Ordner, in dem das Fenster aufgehen soll
  const last = await store.meta.get(metaKey).catch(() => null);
  let handle;
  try {
    handle = await window.showSaveFilePicker(last ? { ...options, startIn: last } : options);
  } catch (err) {
    if (err?.name === 'AbortError' || !last) throw err;
    handle = await window.showSaveFilePicker(options); // gemerkter Ordner nicht mehr brauchbar
  }
  store.meta.set(metaKey, handle).catch(console.warn);
  return handle;
}

export async function shareFile(file) {
  try {
    await navigator.share({ files: [file], title: file.name });
    return 'shared';
  } catch (err) {
    if (err?.name === 'AbortError') return 'cancelled';
    throw err;
  }
}

/**
 * Datei sichern. makeFile liefert die Datei – sie entsteht erst nach der Ordnerwahl,
 * weil das Fenster direkt auf das Tippen folgen muss.
 * Ergebnis: 'saved' | 'shared' | 'cancelled'; Fehler werden geworfen.
 */
export async function saveFile(name, makeFile, type) {
  if (hasPicker()) {
    let handle = null;
    try {
      handle = await pickTarget(name, type);
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      if (inTauri()) throw err; // dort gibt es keinen verlässlichen Download als Ersatz
      console.warn('Speichern unter nicht möglich, nutze Download', err);
    }
    if (handle) {
      const file = await makeFile();
      const writable = await handle.createWritable();
      await writable.write(file);
      await writable.close();
      toast(`„${handle.name}“ gesichert`);
      return 'saved';
    }
  }
  const file = await makeFile();
  if (canShareFile(file)) {
    try {
      return await shareFile(file);
    } catch (err) {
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
  toast(`„${file.name}“ in „Downloads“ gesichert`);
  return 'saved';
}
