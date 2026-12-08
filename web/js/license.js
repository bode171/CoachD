// Lizenz: ID des Geräts, Freischaltcode prüfen (Ed25519), Ablauf, Schutz gegen Zurückstellen der Uhr.
// Ohne gültige Lizenz läuft CoachD im Nur-Lesen-Modus: ansehen und als PDF sichern geht,
// Anlegen und Bearbeiten nicht. Formate: siehe keygen/lizenz.py.

import { verify } from './ed25519.js';
import { isTauri } from './platform.js';
import * as store from './store.js';
import { esc, formDialog, toast } from './ui.js';

// Öffentlicher Schlüssel des CoachD-Keygen (der geheime liegt nur beim Keygen).
const PUBLIC_KEY = 'e71c745991298fa5f44cbb6c8d7c6a971c33de4bac939939d31a60b55615fc87';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SALT = [0, 7]; // 0 = Windows, 1 = iPad / Web
const FOREVER = 0xffff;
const REMIND_DAYS = 30;
const CLOCK_TOLERANCE = 2 * 86400000; // Zeitzonen, Reisen
const LS_ID = 'coachd-install-id';
const LS_CODE = 'coachd-license';
const LS_SEEN = 'coachd-last-seen';
const LS_REMINDED = 'coachd-license-reminded';
const LS_REVOKED = 'coachd-revoked';
// Sperrliste: iPad/Web holt sie von der eigenen Adresse (GitHub Pages).
// Windows braucht die volle Adresse (GitHub Pages).
const REVOCATION_URL = 'https://bode171.github.io/CoachD/sperrliste.json';

export class ReadOnlyError extends Error {
  constructor() { super('Nur-Lesen-Modus'); }
}

const state = {
  id: '', platform: 1, status: 'none', name: '', expires: null, issued: null, error: '',
};
const listeners = new Set();

// ── Hilfen ──────────────────────────────────────────────────────────────

const hex = (s) => Uint8Array.from(s.match(/../g).map((h) => parseInt(h, 16)));
const dayNumber = (date) => Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(2020, 0, 1)) / 86400000);
const dayToDate = (n) => new Date(Date.UTC(2020, 0, 1) + n * 86400000);
export const formatDay = (n) => (n === FOREVER ? 'unbegrenzt'
  : dayToDate(n).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }));

function checkChar(data, platform) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += (i + 1) * ALPHABET.indexOf(data[i]);
  return ALPHABET[(sum + SALT[platform]) % 32];
}

/** 55 Bit (aus Bytes) → 11 Zeichen + Prüfzeichen. */
function idFromBytes(bytes, platform) {
  let bits = 0n;
  for (let i = 0; i < 7; i++) bits = (bits << 8n) | BigInt(bytes[i]);
  bits >>= 1n; // 56 → 55 Bit
  let data = '';
  for (let i = 10; i >= 0; i--) data += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return data + checkChar(data, platform);
}

export const formatId = (raw) => `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;

const cleanCode = (text) => String(text).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1')
  .split('').filter((c) => ALPHABET.includes(c)).join('');

function base32Decode(chars) {
  let bits = 0n;
  for (const c of chars) bits = (bits << 5n) | BigInt(ALPHABET.indexOf(c));
  const len = Math.floor((chars.length * 5) / 8);
  bits >>= BigInt(chars.length * 5 - len * 8);
  const out = new Uint8Array(len);
  for (let i = len - 1; i >= 0; i--) { out[i] = Number(bits & 0xffn); bits >>= 8n; }
  return out;
}

// ── Geräte-ID ───────────────────────────────────────────────────────────

async function deviceId() {
  if (isTauri) {
    try {
      const guid = await window.__TAURI__.core.invoke('machine_id');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`CoachD-Rechner|${guid}`)));
      return { id: idFromBytes(hash, 0), platform: 0 };
    } catch (err) {
      console.warn('Rechner-ID nicht lesbar, nehme Installations-ID', err);
    }
  }
  // iPad / Browser: zufällige Installations-ID, doppelt abgelegt
  let id = await store.meta.get('installId').catch(() => null);
  if (!id) id = localStorage.getItem(LS_ID);
  if (!id || id.length !== 12) id = idFromBytes(crypto.getRandomValues(new Uint8Array(7)), 1);
  await store.meta.set('installId', id).catch(() => {});
  try { localStorage.setItem(LS_ID, id); } catch { /* privat */ }
  return { id, platform: 1 };
}

// ── Code prüfen ─────────────────────────────────────────────────────────

/** Code lesen und prüfen. Liefert die Felder oder { error }. */
export async function readCode(text, id = state.id) {
  const chars = cleanCode(text);
  if (chars.length < 130) return { error: 'Der Code ist unvollständig. Kopiere ihn bitte komplett.' };
  const bytes = base32Decode(chars);
  if (bytes[0] !== 1) return { error: 'Dieser Code ist für eine andere CoachD-Version.' };
  const nameLen = bytes[18];
  const end = 19 + nameLen;
  if (bytes.length < end + 64) return { error: 'Der Code ist unvollständig. Kopiere ihn bitte komplett.' };
  const payload = bytes.subarray(0, end);
  const ok = await verify(bytes.subarray(end, end + 64), payload, hex(PUBLIC_KEY));
  if (!ok) return { error: 'Der Code ist ungültig. Prüfe, ob er vollständig kopiert ist.' };
  const codeId = new TextDecoder().decode(bytes.subarray(1, 13));
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const fields = {
    id: codeId,
    expires: view.getUint16(13),
    issued: view.getUint16(15),
    platform: bytes[17],
    name: new TextDecoder().decode(bytes.subarray(19, end)),
  };
  if (codeId !== id) return { ...fields, error: `Der Code gehört zu einer anderen ID (${formatId(codeId)}).` };
  return fields;
}

// ── Uhr ─────────────────────────────────────────────────────────────────

async function lastSeen() {
  const a = Number(await store.meta.get('lastSeen').catch(() => 0)) || 0;
  const b = Number(localStorage.getItem(LS_SEEN)) || 0;
  return Math.max(a, b);
}

async function remember(time) {
  await store.meta.set('lastSeen', time).catch(() => {});
  try { localStorage.setItem(LS_SEEN, String(time)); } catch { /* privat */ }
}

/** Uhr plausibel? Merkt sich das späteste gesehene Datum. */
async function clockOk() {
  const now = Date.now();
  const seen = await lastSeen();
  if (now < seen - CLOCK_TOLERANCE) return false;
  if (now > seen) await remember(now);
  return true;
}

/** Wenn Internet da ist: Serverzeit (Date-Kopf) gegen die Geräteuhr halten. Nur Web/iPad. */
async function onlineClockCheck() {
  if (isTauri || !navigator.onLine) return;
  try {
    const res = await fetch(`./index.html?t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
    const server = Date.parse(res.headers.get('date') ?? '');
    if (!server) return;
    if (server > (await lastSeen())) await remember(server);
    if (server > Date.now() + CLOCK_TOLERANCE) await refresh();
  } catch { /* offline */ }
}

// ── Zustand ─────────────────────────────────────────────────────────────

// ── Sperrliste ──────────────────────────────────────────────────────────

const revocationHash = async (id) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(`CoachD-Sperre|${id}`)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20);

/** Gemerkter Stand: { stand, revoked } (in IndexedDB und localStorage). */
async function revocationMemo() {
  const a = await store.meta.get('revocation').catch(() => null);
  let b = null;
  try { b = JSON.parse(localStorage.getItem(LS_REVOKED) ?? 'null'); } catch { /* kaputt */ }
  // Gesperrt gewinnt; sonst der neuere Stand
  if (a?.revoked || b?.revoked) return { stand: [a?.stand, b?.stand].filter(Boolean).sort().at(-1), revoked: true };
  return [a, b].filter(Boolean).sort((x, y) => (x.stand < y.stand ? -1 : 1)).at(-1) ?? { stand: '', revoked: false };
}

async function saveRevocation(memo) {
  await store.meta.set('revocation', memo).catch(() => {});
  try { localStorage.setItem(LS_REVOKED, JSON.stringify(memo)); } catch { /* privat */ }
}

/** Signierte Sperrliste prüfen und anwenden. Liefert true, wenn sich etwas geändert hat. */
export async function applyRevocationList(list) {
  if (list?.v !== 1 || !Array.isArray(list.ids) || typeof list.stand !== 'string' || typeof list.sig !== 'string') return false;
  const message = new TextEncoder().encode(`CoachD-Sperrliste|1|${list.stand}|${list.ids.join(',')}`);
  if (!/^[0-9a-f]{128}$/.test(list.sig) || !(await verify(hex(list.sig), message, hex(PUBLIC_KEY)))) return false;
  const memo = await revocationMemo();
  if (memo.stand && list.stand < memo.stand) return false; // alte Liste
  const revoked = list.ids.includes(await revocationHash(state.id));
  await saveRevocation({ stand: list.stand, revoked });
  return revoked !== memo.revoked;
}

/** Wenn Internet da ist: Sperrliste holen. */
async function checkRevocations() {
  if (!navigator.onLine) return;
  const url = isTauri ? REVOCATION_URL : './sperrliste.json';
  if (!url) return;
  try {
    const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    if (await applyRevocationList(await res.json())) await refresh();
  } catch { /* offline oder Liste fehlt */ }
}

async function refresh() {
  const before = `${state.status}|${state.expires}`;
  const today = dayNumber(new Date());
  Object.assign(state, { status: 'none', name: '', expires: null, issued: null, error: '' });
  if (!(await clockOk())) state.status = 'clock';
  else if ((await revocationMemo()).revoked) state.status = 'revoked';
  else {
    const code = (await store.meta.get('license').catch(() => null)) ?? localStorage.getItem(LS_CODE);
    if (code) {
      const lic = await readCode(code);
      if (lic.error) Object.assign(state, { status: 'invalid', error: lic.error });
      else {
        Object.assign(state, { name: lic.name, expires: lic.expires, issued: lic.issued });
        if (lic.expires !== FOREVER && today > lic.expires) state.status = 'expired';
        else if (lic.expires !== FOREVER && lic.expires - today <= REMIND_DAYS) state.status = 'expiring';
        else state.status = 'valid';
      }
    }
  }
  document.body.classList.toggle('is-readonly', !canEdit());
  if (before !== `${state.status}|${state.expires}`) listeners.forEach((fn) => fn(state));
  return state;
}

export const licenseState = () => ({ ...state });
export const canEdit = () => state.status === 'valid' || state.status === 'expiring';
export const daysLeft = () => (state.expires == null || state.expires === FOREVER ? null : state.expires - dayNumber(new Date()));
export function onLicenseChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function statusText(s = state) {
  switch (s.status) {
    case 'valid': return s.expires === FOREVER ? 'Freigeschaltet (unbegrenzt)' : `Freigeschaltet bis ${formatDay(s.expires)}`;
    case 'expiring': {
      const left = s.expires - dayNumber(new Date());
      return `Läuft am ${formatDay(s.expires)} ab (${left === 0 ? 'heute' : left === 1 ? 'morgen' : `in ${left} Tagen`})`;
    }
    case 'expired': return `Abgelaufen am ${formatDay(s.expires)} – nur lesen`;
    case 'clock': return 'Datum ungültig – nur lesen';
    case 'invalid': return 'Lizenz ungültig – nur lesen';
    case 'revoked': return 'Lizenz gesperrt – nur lesen';
    default: return 'Noch nicht freigeschaltet – nur lesen';
  }
}

/** Code übernehmen. Liefert true oder zeigt den Fehler. */
export async function applyCode(text) {
  if ((await revocationMemo()).revoked) return 'Diese ID ist gesperrt. Wende dich bitte an Dennis.';
  const lic = await readCode(text);
  if (lic.error) return lic.error;
  if (lic.expires !== FOREVER && dayNumber(new Date()) > lic.expires) return `Der Code ist am ${formatDay(lic.expires)} abgelaufen.`;
  const code = cleanCode(text);
  await store.meta.set('license', code);
  try { localStorage.setItem(LS_CODE, code); } catch { /* privat */ }
  await refresh();
  return true;
}

// ── Dialoge ─────────────────────────────────────────────────────────────

const ipadNote = () => (state.platform === 1
  ? '<p class="dialog__note">Wichtig am iPad: Löschst du CoachD vom Home-Bildschirm, sind ID, Lizenz und Daten weg. '
    + 'Sichere deine Drills und Plans vorher als Datei (Teilen / Exportieren).</p>'
  : '');

/** Dialog: ID anzeigen, Code eingeben. */
export async function openLicenseDialog({ intro = '' } = {}) {
  for (;;) {
    const body = `${intro ? `<p class="dialog__text">${esc(intro)}</p>` : ''}`
      + `<div class="license-id"><div><div class="field__label">Deine ${state.platform === 0 ? 'Rechner-ID' : 'Installations-ID'}</div>`
      + `<div class="license-id__value" data-license-id>${esc(formatId(state.id))}</div></div>`
      + `<button type="button" class="btn btn--secondary" data-copy-id>Kopieren</button></div>`
      + '<p class="dialog__note">Schick diese ID an Dennis. Du bekommst einen Freischaltcode zurück.</p>'
      + `<label class="field"><span class="field__label">Freischaltcode</span>`
      + `<textarea class="input textarea license-code" name="code" rows="4" spellcheck="false" autocapitalize="characters" autocomplete="off" placeholder="Code hier einfügen"></textarea></label>`
      + `<p class="dialog__note">Status: ${esc(statusText())}</p>${ipadNote()}`;
    const pending = formDialog({ title: 'Lizenz', body, confirmLabel: 'Freischalten', cancelLabel: 'Schließen' });
    document.querySelector('[data-copy-id]')?.addEventListener('click', async (event) => {
      try {
        await navigator.clipboard.writeText(formatId(state.id));
        event.target.textContent = 'Kopiert';
      } catch {
        const el = document.querySelector('[data-license-id]');
        getSelection().selectAllChildren(el);
      }
    });
    document.querySelector('.license-code')?.focus();
    const result = await pending;
    if (!result) return false;
    const code = result.values.code ?? '';
    if (!code.trim()) return false;
    const ok = await applyCode(code);
    if (ok === true) {
      toast(state.expires === FOREVER ? 'Freigeschaltet – unbegrenzt' : `Freigeschaltet bis ${formatDay(state.expires)}`);
      return true;
    }
    intro = ok; // Fehler anzeigen und erneut fragen
  }
}

/** Vor dem Anlegen/Bearbeiten aufrufen. false = gesperrt (Hinweis wurde gezeigt). */
export function requireEdit() {
  if (canEdit()) return true;
  showReadOnlyDialog();
  return false;
}

let readOnlyOpen = false;
export async function showReadOnlyDialog() {
  if (readOnlyOpen) return;
  readOnlyOpen = true;
  try {
    const reason = state.status === 'clock'
      ? 'Das Datum des Geräts liegt vor einem schon einmal gesehenen Datum. Stell Datum und Uhrzeit richtig ein und starte CoachD neu.'
      : `${statusText()}. Ansehen und als PDF sichern geht weiter – zum Anlegen und Bearbeiten brauchst du einen gültigen Freischaltcode.`;
    const result = await formDialog({
      title: 'Nur-Lesen-Modus',
      body: `<p class="dialog__text">${esc(reason)}</p>`,
      confirmLabel: state.status === 'clock' ? 'OK' : 'Code eingeben',
      cancelLabel: 'Schließen',
    });
    if (result && state.status !== 'clock') await openLicenseDialog();
  } finally {
    readOnlyOpen = false;
  }
}

/** Erinnerung einmal am Tag, wenn die Lizenz in ≤ 30 Tagen abläuft. */
async function remind() {
  if (state.status !== 'expiring') return;
  const today = String(dayNumber(new Date()));
  if (localStorage.getItem(LS_REMINDED) === today) return;
  try { localStorage.setItem(LS_REMINDED, today); } catch { /* privat */ }
  const days = daysLeft();
  const result = await formDialog({
    title: 'Lizenz läuft bald ab',
    body: `<p class="dialog__text">Deine Lizenz läuft ${days === 0 ? 'heute' : days === 1 ? 'morgen' : `in ${days} Tagen`} ab `
      + `(am ${esc(formatDay(state.expires))}). Schick Dennis deine ID ${esc(formatId(state.id))} für einen neuen Code – deine Daten bleiben erhalten.</p>`,
    confirmLabel: 'Code eingeben',
    cancelLabel: 'Später',
  });
  if (result) await openLicenseDialog();
}

// ── Start ───────────────────────────────────────────────────────────────

/** Beim Start: ID ermitteln, Lizenz prüfen, Schreibschutz einrichten. */
export async function initLicense() {
  Object.assign(state, await deviceId());
  store.setWriteGuard(() => {
    if (!canEdit()) throw new ReadOnlyError();
  });
  await refresh();
  window.addEventListener('unhandledrejection', (event) => {
    if (event.reason instanceof ReadOnlyError) {
      event.preventDefault();
      showReadOnlyDialog();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh().then(remind);
  });
  setInterval(() => { refresh(); checkRevocations(); }, 60 * 60 * 1000);
  window.addEventListener('online', checkRevocations);
  onlineClockCheck();
  checkRevocations();
  return state;
}

/** Nach dem Aufbau der Oberfläche: erster Start → Lizenz-Dialog, sonst ggf. Erinnerung. */
export async function greet() {
  if (state.status === 'none') {
    await openLicenseDialog({ intro: 'Willkommen bei CoachD! Zum Freischalten brauchst du einen Code von Dennis. Bis dahin kannst du CoachD ansehen.' });
  } else if (!canEdit()) showReadOnlyDialog();
  else remind();
}
