// Die Bereiche der App. Route „#/<id>/<arg>“ → PAGES[id].render(arg) + mount(root, arg).
// mount darf eine Aufräum-Funktion (auch per Promise) zurückgeben.

import { APP_NAME, VERSION } from './version.js';
import { platformLabel, storageStatus } from './platform.js';
import { button, chips, emptyState, esc, page, searchField } from './ui.js';
import { editorSkeleton, mountEditor } from './drill/editor.js';
import { libraryPage } from './library-page.js';
import { tagsPage } from './tags-page.js';
import { planEditorSkeleton, mountPlanEditor } from './plan/editor.js';
import { plansPage } from './plan/plans-page.js';
import * as store from './store.js';
import { upgradeDrill } from './drill/model.js';
import { openPdfExport } from './pdf/export.js';
import { drillDoc, headerPreview, planDoc } from './pdf/layout.js';
import { brandingFields, mountBranding } from './branding-form.js';
import { autoBackupInfo } from './auto-backup.js';
import { createBackup, lastBackupText, pickBackup, stamp } from './backup.js';
import { canEdit, formatId, licenseState, openLicenseDialog, statusText } from './license.js';

export const NAV_MAIN = [
  { id: 'drills', label: 'Drills', icon: 'drills' },
  { id: 'plans', label: 'Plans', icon: 'plans' },
  { id: 'tags', label: 'Tags & Teams', icon: 'tag' },
];
export const NAV_FOOTER = [
  { id: 'settings', label: 'Einstellungen', icon: 'settings' },
];

// Nur-Lesen-Modus: statt des Editors die PDF-Ansicht (ansehen, sichern, teilen)
const readOnlySkeleton = () => '<div class="editor-host"><p class="editor-loading">Nur lesen – Ansicht wird geladen …</p></div>';

async function showReadOnly(kind, id) {
  const back = kind === 'drill' ? '#/drills' : '#/plans';
  const onClose = () => { if (location.hash.startsWith(`#/${kind}/`)) location.hash = back; };
  if (kind === 'drill') {
    const stored = await store.drills.get(id);
    if (!stored) { location.hash = back; return; }
    const drill = upgradeDrill(stored);
    openPdfExport({ doc: drillDoc(drill), fileName: `Drill ${drill.name || ''}`, onClose, title: 'Nur lesen' });
    return;
  }
  const plan = await store.plans.get(id);
  if (!plan) { location.hash = back; return; }
  const drills = new Map((await store.drills.all()).map((d) => [d.id, upgradeDrill(d)]));
  const team = plan.teamId ? (await store.teams.get(plan.teamId))?.name ?? '' : '';
  const fileName = [plan.isTemplate ? 'Vorlage' : plan.date, plan.name || 'Plan'].filter(Boolean).join(' ');
  const view = openPdfExport({ doc: planDoc(plan, drills, team), fileName, allowLayout: true, onClose, title: 'Nur lesen' });
  return () => view.overlay.isConnected && view.overlay.remove();
}

const drillEditor = {
  title: 'Drill',
  fullscreen: true,
  nav: 'drills',
  render: () => (canEdit() ? editorSkeleton() : readOnlySkeleton()),
  mount: (root, id) => (canEdit() ? mountEditor(root, id) : showReadOnly('drill', id)),
};

const planEditor = {
  title: 'Plan',
  fullscreen: true,
  nav: 'plans',
  render: () => (canEdit() ? planEditorSkeleton() : readOnlySkeleton()),
  mount: (root, id) => (canEdit() ? mountPlanEditor(root, id) : showReadOnly('plan', id)),
};

function licenseCard() {
  const s = licenseState();
  const locked = !canEdit();
  return `<div class="card"><div class="card__head"><h2 class="card__title">Lizenz</h2>`
    + `<button type="button" class="btn btn--${locked || s.status === 'expiring' ? 'primary' : 'secondary'}" data-license="enter">`
    + `${s.status === 'none' ? 'Freischalten …' : 'Code eingeben …'}</button></div>`
    + `<dl class="rows"><dt>Status</dt><dd class="${locked ? 'license-status is-locked' : 'license-status'}">${esc(statusText(s))}</dd>`
    + (s.name ? `<dt>Lizenz für</dt><dd>${esc(s.name)}</dd>` : '')
    + `<dt>${s.platform === 0 ? 'Rechner-ID' : 'Installations-ID'}</dt><dd class="license-id__value">${esc(formatId(s.id))}</dd></dl>`
    + (locked ? '<p class="card__note">Ohne gültige Lizenz kannst du Drills und Plans ansehen und als PDF sichern, aber nichts anlegen oder ändern.</p>' : '')
    + '</div>';
}

function backupCard() {
  return `<div class="card"><div class="card__head"><h2 class="card__title">Sicherung</h2>`
    + `<div class="card__buttons"><button type="button" class="btn btn--secondary" data-backup="restore">Wiederherstellen …</button>`
    + `<button type="button" class="btn btn--primary" data-backup="create">Sicherung erstellen …</button></div></div>`
    + `<p class="card__text">Speichert alle Drills, Plans, Tags und Teams in einer Datei – in einem Ordner deiner Wahl, `
    + `z. B. auf einem USB-Stick, in OneDrive oder auf dem iPad unter „In Dateien sichern“. `
    + `Mit der Datei holst du alles zurück, auch auf einem anderen Gerät.</p>`
    + `<dl class="rows"><dt>Letzte Sicherung von Hand</dt><dd data-slot="last-backup">…</dd></dl></div>`;
}

function brandingCard() {
  return `<div class="card"><div class="card__head"><h2 class="card__title">Branding für PDF und Druck</h2></div>`
    + `<p class="card__text">Steht oben auf jeder Seite, wenn du Plans oder Drills als PDF sicherst oder druckst. `
    + `Ohne eigenes Logo erscheint das CoachD-Logo. Du kannst es auch direkt im PDF- und Druckfenster ändern.</p>`
    + brandingFields()
    + `<div class="branding__preview" data-slot="branding" role="img" aria-label="Vorschau der Kopfzeile"></div></div>`;
}

const THEMES = [['light', 'Hell'], ['dark', 'Dunkel'], ['system', 'Wie das System']];

const settings = {
  title: 'Einstellungen',
  render: () => page({
    title: 'Einstellungen',
    subtitle: 'Darstellung, Sicherung, Lizenz und Programminfo',
    body: `<div class="card"><div class="card__head"><h2 class="card__title">Darstellung</h2></div>`
        + `<div class="setting-row"><div><div class="setting-row__label">Erscheinungsbild</div>`
        + `<div class="setting-row__hint">„Wie das System“ folgt der Einstellung von Windows bzw. iPadOS. Die Eisfläche bleibt immer hell.</div></div>`
        + `<div class="segmented" role="radiogroup" aria-label="Erscheinungsbild">`
        + THEMES.map(([value, label]) => `<button type="button" role="radio" data-theme-choice="${value}">${esc(label)}</button>`).join('')
        + `</div></div></div>`
        + brandingCard()
        + backupCard()
        + licenseCard()
        + `<div class="card"><div class="card__head"><h2 class="card__title">Gerät</h2></div>`
        + `<dl class="rows"><dt>Plattform</dt><dd>${esc(platformLabel())}</dd>`
        + `<dt>Speicher</dt><dd data-slot="storage">…</dd></dl></div>`
        + `<div class="card about"><img src="assets/logo/coachd-logo.svg" alt="" width="144" height="81">`
        + `<div><div class="about__name">${esc(APP_NAME)}</div>`
        + `<div class="about__meta">Version ${esc(VERSION)}</div>`
        + `<div class="about__meta">Eishockey-Trainingsplaner</div></div></div>`,
  }),
  async mount(root) {
    const buttons = [...root.querySelectorAll('[data-theme-choice]')];
    const mark = () => {
      const current = window.coachdTheme?.get() ?? 'system';
      for (const b of buttons) {
        b.setAttribute('aria-pressed', String(b.dataset.themeChoice === current));
        b.setAttribute('aria-checked', String(b.dataset.themeChoice === current));
      }
    };
    for (const b of buttons) {
      b.addEventListener('click', () => { window.coachdTheme?.set(b.dataset.themeChoice); mark(); });
    }
    mark();
    mountBranding(root, () => { root.querySelector('[data-slot="branding"]').innerHTML = headerPreview(); });
    root.querySelector('[data-license="enter"]').addEventListener('click', () => openLicenseDialog());
    const backupSlot = root.querySelector('[data-slot="last-backup"]');
    const showLastBackup = async () => { backupSlot.textContent = await lastBackupText(); };
    root.querySelector('[data-backup="create"]').addEventListener('click', async () => { if (await createBackup()) showLastBackup(); });
    root.querySelector('[data-backup="restore"]').addEventListener('click', () => pickBackup());
    showLastBackup();
    autoBackupInfo().then((auto) => {
      if (!auto) return;
      backupSlot.insertAdjacentHTML('afterend', `<dt>Automatische Sicherung</dt><dd>${esc(auto.at ? stamp(auto.at) : 'Noch keine')}</dd>`
        + `<dt>Automatisch gesichert in</dt><dd>${esc(auto.folder)}</dd>`);
    }).catch(console.error);
    const slot = root.querySelector('[data-slot="storage"]');
    slot.textContent = await storageStatus();
  },
};

export const PAGES = {
  drills: libraryPage, drill: drillEditor, plans: plansPage, plan: planEditor, tags: tagsPage, settings,
};
export const DEFAULT_PAGE = 'drills';
