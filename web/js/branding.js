// Branding für PDFs und Ausdrucke: eigene Überschrift (z. B. Vereinsname) und eigenes Logo.
// Liegt in den Einstellungen dieses Geräts (meta „branding“) und wandert mit der Sicherung.

import * as store from './store.js';

const EMPTY = { heading: '', logo: null };
let current = EMPTY;

/** branding = { heading, logo: { src: JPEG-Data-URL, w, h } | null } */
const clean = (b) => ({
  heading: String(b?.heading ?? '').slice(0, 80),
  logo: /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b?.logo?.src ?? '') && b.logo.w > 0 && b.logo.h > 0
    ? { src: b.logo.src, w: Number(b.logo.w), h: Number(b.logo.h) } : null,
});

export async function loadBranding() {
  current = clean(await store.meta.get('branding'));
}

export const branding = () => current;
export const hasBranding = () => Boolean(current.heading.trim() || current.logo);

export async function setBranding(changes) {
  current = clean({ ...current, ...changes });
  await store.meta.set('branding', current);
}
