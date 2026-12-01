// PIN opcional de ESTE dispositivo. Si está activado, la app arranca bloqueada y se vuelve a bloquear tras
// un rato sin uso (o a mano). Mientras está bloqueada solo se ve el reloj (y, si se eligió, las fotos).
// El PIN lo comprueba el servidor (con límite de intentos). Para poder desbloquear sin conexión se guarda
// en el navegador una huella derivada del PIN (PBKDF2), nunca el PIN.
import { useSyncExternalStore } from 'react';
import { api, OfflineError } from './api';
import type { Bootstrap } from './types';
import type { ServerStatus } from './store';
import { stopSpeaking } from './speech';

export interface LockConfig {
  enabled: boolean;
  lockMin: number;
  showPhotos: boolean;
  length: number | null; // cuántos números tiene el PIN (para entrar sola al completarlo)
  rev: number;
}
export const LOCK_MINUTES = [1, 2, 5, 10, 15, 30, 60];
const OFF: LockConfig = { enabled: false, lockMin: 5, showPhotos: false, length: null, rev: -1 };
interface Saved {
  config: LockConfig;
  local?: { salt: string; hash: string; rev: number };
}
const KEY = 'cf-lock';

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    if (s?.config) return s;
  } catch {
    /* nada */
  }
  return { config: OFF };
}
let saved = load();
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    /* sin almacenamiento: vale hasta recargar */
  }
}
export function forgetLock() {
  saved = { config: OFF };
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nada */
  }
}

// ---------------- Estado ----------------
interface LockState {
  config: LockConfig;
  locked: boolean;
}
// Al abrir la app, si este dispositivo tiene PIN, se arranca bloqueado (antes de mostrar nada).
let st: LockState = { config: saved.config, locked: saved.config.enabled };
const ls = new Set<() => void>();
function set(p: Partial<LockState>) {
  // Al bloquearse se corta cualquier lectura en voz alta (resumen del día, asistente…).
  if (p.locked && !st.locked) stopSpeaking();
  st = { ...st, ...p };
  ls.forEach((l) => l());
}
export const getLock = () => st;
export function useLock() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => st,
  );
}

/** Aplica la configuración que manda el servidor (al arrancar, o porque se cambió desde otro dispositivo). */
export function applyLockConfig(c: LockConfig, opts: { pin?: string } = {}) {
  const was = st.config;
  saved.config = c;
  // Si cambió en otro lado, la huella guardada queda con la revisión vieja: sin conexión no sirve
  // hasta el próximo desbloqueo con conexión, que la rehace (el PIN pudo haber cambiado).
  if (!c.enabled) delete saved.local;
  save();
  if (opts.pin) rememberPin(opts.pin, c.rev);
  // Si lo activaron a distancia, se bloquea ya. Si lo quitaron, se desbloquea.
  const locked = c.enabled ? st.locked || (!was.enabled && !opts.pin) : false;
  // No se toca el plazo de inactividad: una actualización de fondo no cuenta como uso.
  set({ config: c, locked });
}

export function lockOnBoot(boot: Bootstrap) {
  const c = boot.device?.lock;
  if (c) applyLockConfig(c);
}
let fetching = false;
export async function lockOnStatus(s: ServerStatus) {
  if (s.lockRev === undefined || s.lockRev === st.config.rev || fetching) return;
  fetching = true;
  try {
    applyLockConfig(await api<LockConfig>('/api/devices/me/lock'));
  } catch {
    /* se reintenta en la próxima consulta */
  } finally {
    fetching = false;
  }
}

// ---------------- Bloquear ----------------
let lastInteraction = Date.now();
const touch = () => {
  lastInteraction = Date.now();
};
export function lockNow() {
  if (st.config.enabled && !st.locked) set({ locked: true });
}
function check() {
  if (st.config.enabled && !st.locked && Date.now() - lastInteraction >= st.config.lockMin * 60_000) lockNow();
}
export function setupLock() {
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
  window.setInterval(check, 10_000);
  // Al volver a la app (celular), se revisa enseguida: el tiempo afuera cuenta como tiempo sin uso.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
  window.addEventListener('pageshow', check);
}

// ---------------- Desbloquear ----------------
const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
async function derive(pin: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 120_000 }, key, 256);
  return b64(bits);
}
async function rememberPin(pin: string, rev: number) {
  try {
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    saved.local = { salt, hash: await derive(pin, salt), rev };
    save();
  } catch {
    /* sin WebCrypto: solo se podrá desbloquear con conexión */
  }
}

// Sin conexión, el límite de intentos lo lleva el propio dispositivo.
let offlineFails = 0;
let offlineUntil = 0;

/** Intenta desbloquear. Devuelve null si entró, o el mensaje para mostrar. */
export async function unlock(pin: string): Promise<string | null> {
  try {
    await api('/api/devices/me/unlock', { method: 'POST', body: { pin } });
  } catch (e) {
    if (!(e instanceof OfflineError)) return (e as Error).message;
    // Sin conexión: se compara con la huella guardada.
    if (Date.now() < offlineUntil) return `Demasiados intentos. Esperá ${Math.ceil((offlineUntil - Date.now()) / 1000)} segundos.`;
    if (!saved.local || saved.local.rev !== st.config.rev) return 'Sin conexión: no se puede comprobar el PIN. Probá de nuevo cuando vuelva internet.';
    let ok = false;
    try {
      ok = (await derive(pin, saved.local.salt)) === saved.local.hash;
    } catch {
      ok = false;
    }
    if (!ok) {
      offlineFails++;
      if (offlineFails >= 5) offlineUntil = Date.now() + Math.min(30_000 * 2 ** (offlineFails - 5), 15 * 60_000);
      return 'PIN incorrecto';
    }
  }
  offlineFails = 0;
  if (!saved.local || saved.local.rev !== st.config.rev) rememberPin(pin, st.config.rev);
  touch();
  set({ locked: false });
  return null;
}

// ---------------- Configurar (desde "Este dispositivo") ----------------
export async function saveLock(body: { pin?: string; currentPin?: string; lockMin: number; showPhotos: boolean }) {
  const c = await api<LockConfig>('/api/devices/me/lock', { method: 'PUT', body });
  applyLockConfig(c, { pin: body.pin });
  if (!body.pin && saved.local) {
    saved.local.rev = c.rev;
    save();
  }
}
export async function removeLock(currentPin: string) {
  applyLockConfig(await api<LockConfig>('/api/devices/me/lock/remove', { method: 'POST', body: { currentPin } }));
}
