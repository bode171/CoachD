// Sichern wie gewohnt: Änderungen landen erst mit „Sichern“ im Drill oder Plan,
// „Sichern als …“ legt eine Kopie an und lässt das Original unverändert.
// Solange etwas ungesichert ist, liegt ein Notfall-Entwurf in der Datenbank
// (falls die App abstürzt oder das iPad sie beendet).

import * as store from './store.js';
import { esc, formDialog } from './ui.js';

const DRAFT_DELAY = 600;
let active = null;

/** Hat der geöffnete Editor ungesicherte Änderungen? (für den Router) */
export const hasUnsavedChanges = () => Boolean(active?.isDirty());

/**
 * Vor dem Seitenwechsel: fragt „Sichern / Nicht sichern / Abbrechen“.
 * Liefert true, wenn weiternavigiert werden darf.
 */
export async function confirmLeave() {
  return active ? active.guard() : true;
}

/** Zeitpunkt kurz und deutsch: „heute 18:42“ oder „8.12. 18:42“. */
function when(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const today = new Date().toDateString() === d.toDateString();
  return today ? `heute ${time}` : `${d.getDate()}.${d.getMonth() + 1}. ${time}`;
}

/**
 * kind: 'drill' | 'plan'; label(): Name für Rückfragen; getData(): aktueller Stand;
 * save(): sichert (ruft danach markSaved); onStatus(dirty): Anzeige aktualisieren.
 */
export function createDocSession({ kind, id, label, getData, save, onStatus }) {
  const draftKey = `draft:${kind}:${id}`;
  let dirty = false;
  let draftTimer = null;
  let disposed = false;

  function writeDraft() {
    clearTimeout(draftTimer);
    draftTimer = null;
    if (!dirty || disposed) return Promise.resolve();
    return store.meta.set(draftKey, { data: getData(), at: new Date().toISOString() }).catch(console.error);
  }

  function markDirty() {
    if (!dirty) { dirty = true; onStatus(true); }
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, DRAFT_DELAY);
  }

  async function markSaved() {
    dirty = false;
    clearTimeout(draftTimer);
    draftTimer = null;
    onStatus(false);
    await store.meta.remove(draftKey).catch(console.error);
  }

  async function guard() {
    if (!dirty) return true;
    const result = await formDialog({
      title: 'Änderungen sichern?',
      body: `<p class="dialog__text">„${esc(label())}“ hat Änderungen, die noch nicht gesichert sind.</p>`,
      confirmLabel: 'Sichern',
      extra: [{ value: 'discard', label: 'Nicht sichern', variant: 'secondary' }],
    });
    if (!result) return false;
    if (result.action === 'discard') await markSaved();
    else await save();
    return !dirty;
  }

  /** Beim Öffnen: Gibt es einen Entwurf, der jünger ist als der gesicherte Stand? */
  async function takeDraft(updatedAt) {
    const draft = await store.meta.get(draftKey);
    if (!draft) return null;
    if (updatedAt && draft.at <= updatedAt) { await store.meta.remove(draftKey); return null; }
    const result = await formDialog({
      title: 'Ungesicherte Änderungen gefunden',
      body: `<p class="dialog__text">Von „${esc(label())}“ gibt es Änderungen von ${esc(when(draft.at))}, `
        + 'die nicht gesichert wurden. Möchtest du sie wiederherstellen?</p>',
      confirmLabel: 'Wiederherstellen',
      cancelLabel: 'Verwerfen',
    });
    if (!result) { await store.meta.remove(draftKey); return null; }
    return draft.data;
  }

  const onBeforeUnload = (event) => {
    if (!dirty) return;
    writeDraft();
    event.preventDefault();
    event.returnValue = '';
  };
  const onHide = () => { if (dirty) writeDraft(); };
  const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onVisibility);

  const session = {
    markDirty, markSaved, guard, takeDraft,
    isDirty: () => dirty,
    dispose() {
      if (dirty) writeDraft();
      disposed = true;
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      if (active === session) active = null;
    },
  };
  active = session;
  return session;
}
