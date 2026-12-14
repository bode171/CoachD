// Wiederverwendbare Bausteine im CoachD-Stil. Liefern HTML-Strings.
// Alles, was von Nutzern kommt (Namen, Texte), IMMER mit esc() einsetzen.

import { icon } from './icons.js';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** variant: primary | secondary | ghost */
export function button({ label, variant = 'secondary', icon: iconName, action }) {
  return `<button type="button" class="btn btn--${variant}" data-action="${esc(action)}">`
       + `${iconName ? icon(iconName, 16) : ''}<span>${esc(label)}</span></button>`;
}

/** Reihe von Filter-Chips, genau einer ist gewählt. */
export function chips(group, labels) {
  const items = labels.map((label, i) =>
    `<button type="button" class="chip" aria-pressed="${i === 0}" data-value="${esc(label)}">${esc(label)}</button>`);
  return `<div class="chips" role="group" data-chips="${esc(group)}">${items.join('')}</div>`;
}

export function searchField(placeholder) {
  return `<label class="search">${icon('search', 16)}`
       + `<span class="visually-hidden">${esc(placeholder)}</span>`
       + `<input type="search" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false"></label>`;
}

export function emptyState({ icon: iconName, title, text, actions = '', compact = false }) {
  return `<div class="empty${compact ? ' empty--compact' : ''}">`
       + `<div class="empty__badge">${icon(iconName, 34)}</div>`
       + `<h2 class="empty__title">${esc(title)}</h2>`
       + `<p class="empty__text">${esc(text)}</p>`
       + (actions ? `<div class="empty__actions">${actions}</div>` : '')
       + '</div>';
}

export function page({ title, subtitle, actions = '', body = '' }) {
  return `<section class="page">`
       + `<header class="page__header"><div class="page__titles">`
       + `<h1 class="page__title">${esc(title)}</h1><p class="page__subtitle">${esc(subtitle)}</p></div>`
       + (actions ? `<div class="page__actions">${actions}</div>` : '')
       + `</header><div class="page__body">${body}</div></section>`;
}

/** Rückfrage im CoachD-Stil. Liefert true (bestätigt) oder false. */
export function confirmDialog({ title, message, confirmLabel = 'OK', cancelLabel = 'Abbrechen', danger = false }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'dialog-backdrop';
    backdrop.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title">`
      + `<h2 class="dialog__title" id="dialog-title">${esc(title)}</h2>`
      + `<p class="dialog__text">${esc(message)}</p>`
      + `<div class="dialog__actions"><button type="button" class="btn btn--secondary" data-result="0">${esc(cancelLabel)}</button>`
      + `<button type="button" class="btn ${danger ? 'btn--destructive' : 'btn--primary'}" data-result="1">${esc(confirmLabel)}</button></div></div>`;

    const onKey = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(false); }
      if (event.key === 'Enter') { event.stopPropagation(); event.preventDefault(); close(true); }
    };
    const close = (result) => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(result);
    };
    backdrop.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-result]');
      if (btn) close(btn.dataset.result === '1');
      else if (event.target === backdrop) close(false);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    backdrop.querySelector('[data-result="1"]').focus();
  });
}

let toastTimer;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2600);
}

/** Farbauswahl als Runde Felder (für Formular-Dialoge). */
export function colorField(name, palette, selected) {
  const current = selected ?? palette[0].id;
  return `<div class="field"><span class="field__label">Farbe</span><div class="swatches" role="radiogroup" aria-label="Farbe">`
    + palette.map((c) => `<label class="swatch-radio" title="${esc(c.label)}">`
      + `<input type="radio" name="${esc(name)}" value="${esc(c.id)}"${c.id === current ? ' checked' : ''}>`
      + `<span class="swatch" style="background:${esc(c.id)}" aria-label="${esc(c.label)}"></span></label>`).join('')
    + '</div></div>';
}

/**
 * Dialog mit Formular. body: HTML mit Feldern (name="…").
 * extra: zusätzliche Knöpfe links, z. B. [{ label: 'Löschen', value: 'delete', variant: 'destructive-soft' }].
 * Liefert { action: 'save' | extra.value, values: { name: wert } } oder null (abgebrochen).
 */
export function formDialog({ title, body, confirmLabel = 'Sichern', cancelLabel = 'Abbrechen', extra = [], wide = false }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'dialog-backdrop';
    const extras = extra.map((x) =>
      `<button type="button" class="btn btn--${esc(x.variant || 'secondary')}" data-result="${esc(x.value)}">${esc(x.label)}</button>`).join('');
    backdrop.innerHTML = `<form class="dialog dialog--form${wide ? ' dialog--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="dialog-title" novalidate>`
      + `<h2 class="dialog__title" id="dialog-title">${esc(title)}</h2><div class="dialog__body">${body}</div>`
      + `<div class="dialog__actions">${extras ? `<div class="dialog__extra">${extras}</div>` : ''}`
      + `<button type="button" class="btn btn--secondary" data-result="cancel">${esc(cancelLabel)}</button>`
      + `<button type="submit" class="btn btn--primary">${esc(confirmLabel)}</button></div></form>`;
    const form = backdrop.querySelector('form');
    const values = () => {
      const out = {};
      for (const el of form.elements) {
        if (!el.name) continue;
        if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) continue;
        out[el.name] = el.value;
      }
      return out;
    };
    const onKey = (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); close(null); }
    };
    const close = (result) => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(result);
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close({ action: 'save', values: values() });
    });
    backdrop.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-result]');
      if (btn) close(btn.dataset.result === 'cancel' ? null : { action: btn.dataset.result, values: values() });
      else if (event.target === backdrop) close(null);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.append(backdrop);
    (form.querySelector('input[type="text"], input:not([type]), textarea, select') ?? form.querySelector('[type="submit"]')).focus();
  });
}
