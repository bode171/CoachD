// Start der App: Navigation aufbauen, Seiten anzeigen, Offline-Modus einrichten.

import { icon } from './icons.js';
import { DEFAULT_PAGE, NAV_FOOTER, NAV_MAIN, PAGES } from './pages.js';
import { registerServiceWorker, requestPersistentStorage } from './platform.js';
import * as store from './store.js';
import { startAutoBackup } from './auto-backup.js';
import { loadBranding } from './branding.js';
import { newDrill } from './drill/model.js';
import { createPlanFlow } from './plan/plans-page.js';
import { confirmLeave, hasUnsavedChanges } from './doc-session.js';
import { connectDesktopShell, importFiles, isImportable, pickAndImport } from './exchange.js';
import { esc, toast } from './ui.js';
import { APP_NAME, VERSION } from './version.js';
import { canEdit, greet, initLicense, licenseState, onLicenseChange, requireEdit } from './license.js';

const content = document.getElementById('content');

function navItem({ id, label, icon: iconName }) {
  return `<a class="nav__item" href="#/${id}" data-page="${id}" title="${esc(label)}">`
       + `${icon(iconName)}<span class="nav__label">${esc(label)}</span></a>`;
}

function buildNav() {
  document.getElementById('nav-main').innerHTML = NAV_MAIN.map(navItem).join('');
  document.getElementById('nav-footer').innerHTML = NAV_FOOTER.map(navItem).join('');
  document.getElementById('app-version').textContent = `${APP_NAME} ${VERSION}`;
}

function parseHash() {
  const [id = '', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const arg = rest.length ? decodeURIComponent(rest.join('/')) : undefined;
  return id in PAGES ? { id, arg } : { id: DEFAULT_PAGE, arg: undefined };
}

let cleanup = null;
let routeToken = 0;
let shownHash = location.hash;

function route() {
  const token = ++routeToken;
  shownHash = location.hash;
  const previous = cleanup;
  cleanup = null;
  previous?.();

  const { id, arg } = parseHash();
  const pageDef = PAGES[id];
  content.innerHTML = pageDef.render(arg);
  content.scrollTop = 0;
  document.body.classList.toggle('is-editor', Boolean(pageDef.fullscreen));
  document.title = id === DEFAULT_PAGE ? APP_NAME : `${pageDef.title} – ${APP_NAME}`;
  const navId = pageDef.nav ?? id;
  for (const link of document.querySelectorAll('.nav__item')) {
    if (link.dataset.page === navId) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  Promise.resolve(pageDef.mount?.(content, arg))
    .then((fn) => {
      if (typeof fn !== 'function') return;
      if (token === routeToken) cleanup = fn;
      else fn(); // inzwischen weiternavigiert
    })
    .catch((err) => {
      console.error(err);
      toast('Da ist etwas schiefgelaufen.');
    });
}

async function createDrill() {
  const drill = newDrill();
  await store.drills.put(drill);
  location.hash = `#/drill/${encodeURIComponent(drill.id)}`;
}

// Platzhalter, bis die Funktionen gebaut sind
const editing = (fn) => (...args) => { if (requireEdit()) fn(...args); };
const ACTIONS = {
  'new-drill': editing(createDrill),
  'new-plan': editing(createPlanFlow),
  import: editing(pickAndImport),
};

document.addEventListener('click', (event) => {
  const chip = event.target.closest('[data-chips] .chip');
  if (chip) {
    for (const other of chip.parentElement.querySelectorAll('.chip')) {
      other.setAttribute('aria-pressed', String(other === chip));
    }
    chip.parentElement.dispatchEvent(new CustomEvent('chipchange', { bubbles: true, detail: chip.dataset.value }));
    return;
  }
  const actionEl = event.target.closest('[data-action]');
  if (actionEl) ACTIONS[actionEl.dataset.action]?.(actionEl);
});

// Ungesicherte Änderungen im Editor: erst nachfragen, dann weiter.
let asking = false;
async function onHashChange() {
  const target = location.hash;
  if (target === shownHash) return;
  if (hasUnsavedChanges()) {
    history.replaceState(null, '', shownHash || location.pathname);
    if (asking) return;
    asking = true;
    const ok = await confirmLeave().finally(() => { asking = false; });
    if (!ok) return;
    history.pushState(null, '', target);
  }
  route();
}

window.addEventListener('hashchange', onHashChange);

// .drill/.plan-Dateien aufs Fenster ziehen (Windows)
const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes('Files');
window.addEventListener('dragover', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  document.body.classList.add('is-file-over');
});
window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('is-file-over');
});
window.addEventListener('drop', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  document.body.classList.remove('is-file-over');
  const files = [...event.dataTransfer.files];
  const ours = files.filter(isImportable);
  if (ours.length) importFiles(ours);
  else toast('Importieren kannst du .drill- und .plan-Dateien sowie Bilder.');
});

// Hinweis in der Seitenleiste: Nur-Lesen-Modus oder Lizenz läuft bald ab
function renderLicenseNote() {
  const s = licenseState();
  document.querySelector('.license-note')?.remove();
  if (canEdit() && s.status !== 'expiring') return;
  const label = s.status === 'expiring' ? 'Lizenz läuft ab' : 'Nur lesen';
  document.getElementById('nav-footer').insertAdjacentHTML('afterbegin',
    `<a class="nav__item license-note${canEdit() ? '' : ' is-locked'}" href="#/settings" title="${esc(label)}">`
    + `${icon('lock')}<span class="nav__label">${esc(label)}</span></a>`);
}

async function start() {
  buildNav();
  try {
    await initLicense();
  } catch (err) {
    console.error('Lizenz-Prüfung fehlgeschlagen', err);
  }
  await loadBranding().catch(console.error);
  renderLicenseNote();
  onLicenseChange(() => { renderLicenseNote(); if (!hasUnsavedChanges()) route(); });
  route();
  await greet().catch(console.error);
  startAutoBackup();
}

start();
connectDesktopShell();
registerServiceWorker();
requestPersistentStorage();
