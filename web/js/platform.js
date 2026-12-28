// Auf welcher Plattform läuft CoachD gerade?

/** Windows-App (Tauri-Hülle) */
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** iPad – neuere iPads melden sich in Safari als „Macintosh“, haben aber Touch. */
export const isIPad = /iPad/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Vom Home-Bildschirm gestartet (installierte PWA) */
export const isStandalone = window.matchMedia('(display-mode: standalone)').matches
  || window.navigator.standalone === true;

export function platformLabel() {
  if (isTauri) return 'Windows-App';
  if (isIPad) return isStandalone ? 'iPad-App (Home-Bildschirm)' : 'iPad – Safari (noch nicht installiert)';
  return isStandalone ? 'Installierte Web-App' : 'Browser';
}

/**
 * Bittet den Browser, die Daten nicht automatisch zu löschen.
 * Wichtig auf dem iPad: Safari darf sonst Daten selten genutzter Websites entfernen.
 * @returns {Promise<boolean|null>} true = dauerhaft, false = kann geleert werden, null = unbekannt
 */
export async function requestPersistentStorage() {
  if (isTauri || !navigator.storage?.persist) return null;
  try {
    return (await navigator.storage.persisted()) || (await navigator.storage.persist());
  } catch {
    return null;
  }
}

export async function storageStatus() {
  if (isTauri) return 'Lokal auf diesem PC';
  if (!navigator.storage?.persisted) return 'Unbekannt';
  try {
    return (await navigator.storage.persisted())
      ? 'Dauerhaft auf diesem Gerät'
      : 'Kann vom System geleert werden – auf dem iPad zum Home-Bildschirm hinzufügen';
  } catch {
    return 'Unbekannt';
  }
}

/** Service Worker für Offline-Betrieb – nur in der PWA, nicht in Tauri und nicht beim Entwickeln. */
export function registerServiceWorker() {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (isTauri || local || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((registration) => {
    // Auf dem iPad bleibt die App oft tagelang im Hintergrund: beim Zurückkommen nach einer neuen Version sehen
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration.update().catch(() => {});
    });
  }).catch((err) => console.warn('Service Worker:', err));
  reloadOnUpdate();
}

/** Neue Version geladen → neu starten, aber nie in einem offenen Drill, Plan oder Dialog. */
export function reloadOnUpdate() {
  if (!navigator.serviceWorker.controller) return; // erster Besuch, nichts zu ersetzen
  let timer = null;
  const tryReload = () => {
    if (/^#\/(drill|plan)\//.test(location.hash) || document.querySelector('.dialog-backdrop')) return;
    clearInterval(timer);
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { timer ??= setInterval(tryReload, 1500); });
}
