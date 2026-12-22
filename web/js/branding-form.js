// Eingabe fürs Branding (Überschrift, Logo) – in den Einstellungen und im PDF-/Druckfenster.

import { branding, setBranding } from './branding.js';
import { loadImageFile } from './drill/background.js';
import { canEdit, requireEdit } from './license.js';
import { esc, toast } from './ui.js';

export function brandingFields() {
  return `<div class="branding"><label class="field"><span class="field__label">Überschrift</span>`
    + `<input class="input" type="text" maxlength="80" placeholder="z. B. Vereinsname oder Team" data-branding="heading" value="${esc(branding().heading)}"${canEdit() ? '' : ' disabled'}></label>`
    + `<div class="card__buttons"><button type="button" class="btn btn--destructive-soft" data-branding="remove">Logo entfernen</button>`
    + `<button type="button" class="btn btn--secondary" data-branding="logo">Logo wählen …</button></div></div>`;
}

/** Felder aus brandingFields() in root verbinden; onChange nach jeder Änderung (und einmal zu Beginn). */
export function mountBranding(root, onChange) {
  const el = (name) => root.querySelector(`[data-branding="${name}"]`);
  const show = () => {
    el('remove').hidden = !branding().logo;
    onChange();
  };
  const change = async (changes) => {
    try {
      const saved = setBranding(changes);
      show();
      await saved;
    } catch (err) {
      console.error(err);
      toast('Das Branding konnte nicht gesichert werden.');
    }
  };
  el('heading').addEventListener('input', (event) => change({ heading: event.target.value }));
  el('remove').addEventListener('click', () => { if (requireEdit()) change({ logo: null }); });
  el('logo').addEventListener('click', () => {
    if (!requireEdit()) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.remove();
      if (!file) return;
      try {
        await change({ logo: await loadImageFile(file, 900) });
      } catch (err) {
        console.error(err);
        toast('Das Bild konnte nicht gelesen werden.');
      }
    });
    document.body.append(input);
    input.click();
  });
  show();
}
