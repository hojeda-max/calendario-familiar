// Controlador de pantalla (etapa 3): decide si se ve la app, el marco de fotos o la pantalla nocturna;
// sincroniza el perfil de pantalla de este dispositivo con el servidor (para cambiarlo a distancia),
// ejecuta las órdenes remotas y envía cada tanto el estado del dispositivo.
import { useSyncExternalStore } from 'react';
import { api } from './api';
import { getPrefs, homeDeviceDisplay, onDisplayChange, pickDisplay, setPrefs, type DisplayProfile } from './prefs';
import { forceSync, getState, setHooks, toast, type ServerStatus } from './store';
import type { Bootstrap, Photo, PhotosData, Settings } from './types';
import { localTime } from './time';
import { lockOnBoot, lockOnStatus } from './lock';
import { navigate } from './router';
import { getOrgData } from './org';
import { battery, enterFullscreen, hasFully, isStandalone, keepScreenAwake, onMotion, setBrightness, setScreenPower, wakeLockActive } from './kiosk';

export type Overlay = 'none' | 'frame' | 'night';
interface DisplayState {
  overlay: Overlay;
  night: boolean;
  dim: number; // opacidad de la capa que oscurece (0 = nada)
  presence: boolean; // hubo movimiento hace instantes (Fully Kiosk)
  identify: string | null;
  manual: boolean; // marco iniciado a mano: al tocar se vuelve a la pantalla anterior
}
let ds: DisplayState = { overlay: 'none', night: false, dim: 0, presence: false, identify: null, manual: false };
const ls = new Set<() => void>();
function set(p: Partial<DisplayState>) {
  const next = { ...ds, ...p };
  if ((Object.keys(p) as (keyof DisplayState)[]).every((k) => next[k] === ds[k])) return;
  ds = next;
  ls.forEach((l) => l());
}
export function useDisplay() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => ds,
  );
}
export const getDisplay = () => ds;

// ---------------- Horario ----------------
export function nightBounds(settings: Pick<Settings, 'dayStart' | 'nightStart'>, p: Pick<DisplayProfile, 'dayStart' | 'nightStart'>) {
  return { dayStart: p.dayStart ?? settings.dayStart, nightStart: p.nightStart ?? settings.nightStart };
}
export function isNightAt(now: Date, settings: Settings, p: DisplayProfile) {
  const { dayStart, nightStart } = nightBounds(settings, p);
  const t = localTime(now, settings.timeZone);
  return dayStart < nightStart ? !(t >= dayStart && t < nightStart) : t >= nightStart && t < dayStart;
}

/** Fotos que entran en el marco según la configuración del hogar. */
export function framePhotos(data: PhotosData | undefined, settings: Settings): Photo[] {
  if (!data) return [];
  const albums = settings.frame.albums;
  return data.photos.filter((p) => p.in_frame && (!albums.length || (p.album_id != null && albums.includes(p.album_id))));
}

// ---------------- Interacción ----------------
let lastInteraction = Date.now();
let presenceUntil = 0;
const bootAt = Date.now();
let closing: (() => void) | null = null;
/** Cierra el marco o la pantalla nocturna. El toque que lo cierra no debe llegar a lo que hay debajo. */
function dismissOverlay() {
  if (closing) return;
  const swallow = (ev: Event) => {
    ev.stopPropagation();
    ev.preventDefault();
    close();
  };
  const close = () => {
    window.removeEventListener('click', swallow, true);
    clearTimeout(t);
    closing = null;
    set({ overlay: 'none', manual: false });
    recompute();
  };
  window.addEventListener('click', swallow, true);
  const t = window.setTimeout(close, 700); // tecla o rueda: no hay "click"
  closing = close;
}
function interacted() {
  lastInteraction = Date.now();
  if (ds.presence) set({ presence: false });
  if (getPrefs().autoFullscreen) enterFullscreen();
  if (ds.overlay !== 'none' || ds.manual) dismissOverlay();
  else recompute();
}
/** Encender el marco a mano (botón o pedido remoto). */
export function startFrame() {
  lastInteraction = Date.now();
  set({ manual: true });
  recompute();
}
export function wake() {
  interacted();
}

// ---------------- Decisión ----------------
let lastOverlay: Overlay = 'none';
function recompute() {
  const st = getState();
  const boot = st.boot;
  if (!boot || st.status !== 'ready') return;
  const p = getPrefs();
  const s = boot.settings;
  const now = new Date();
  const night = isNightAt(now, s, p);
  const idle = Date.now() - lastInteraction;
  const photos = s.modules.photos ? framePhotos(getOrgData<PhotosData>('photos'), s).length : 0;
  const presence = Date.now() < presenceUntil;

  let overlay: Overlay = 'none';
  if (ds.manual && photos > 0) overlay = 'frame'; // pedido a mano: también de noche
  else if (night && (p.night === 'clock' || p.night === 'black')) {
    if (idle >= 60_000) overlay = 'night';
  } else if (photos > 0) {
    const allow = !night || p.nightPhotos;
    const after = p.mode === 'frame' ? 60_000 : p.frameIdleMin * 60_000;
    if (allow && p.mode !== 'calendar' && idle >= after) overlay = 'frame';
  }
  // Al encenderse solo el marco o la pantalla nocturna, por detrás vuelve al inicio (el calendario).
  if (overlay !== 'none' && lastOverlay === 'none' && !ds.manual && !document.querySelector('[role=dialog]') && location.pathname !== '/') navigate('/');
  if (overlay !== lastOverlay) {
    lastOverlay = overlay;
    queueHeartbeat();
  }
  set({ overlay, night, presence, dim: night && p.night === 'dim' ? p.nightDim : 0 });

  // Lo que depende del dispositivo.
  setBrightness(night ? p.brightnessNight : p.brightnessDay);
  const dark = overlay === 'night' && p.night === 'black' && !presence;
  setScreenPower(!dark);
  keepScreenAwake(p.keepAwake && !dark);
  document.documentElement.classList.toggle('hide-cursor', p.hideCursor);
}

// ---------------- Perfil sincronizado ----------------
// La revisión conocida y los cambios aún no enviados se guardan en el navegador: si la página se recarga
// justo después de un cambio, no se pierde ni lo pisa la versión anterior del servidor.
const ls_get = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
};
const ls_set = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* nada */
  }
};
let knownRev: number = ls_get('cf-display-rev', -1);
let pending: Partial<DisplayProfile> = ls_get('cf-display-pending', {});
const setKnownRev = (r: number) => {
  knownRev = r;
  ls_set('cf-display-rev', r);
};
const setPending = (p: Partial<DisplayProfile>) => {
  pending = p;
  ls_set('cf-display-pending', p);
};
let pushTimer: number | undefined;
function queuePush(changed: Partial<DisplayProfile>) {
  if (getState().demo) return;
  setPending({ ...pending, ...changed });
  window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(pushProfile, 1200);
}
async function pushProfile() {
  if (!Object.keys(pending).length || getState().status !== 'ready') return;
  const body = pending;
  setPending({});
  try {
    const r = await api<{ rev: number; display: Partial<DisplayProfile> | null }>('/api/devices/me/display', { method: 'PUT', body });
    // El servidor devuelve el perfil combinado (puede traer cambios hechos a distancia): se aplica antes de
    // dar la revisión por conocida, sin pisar lo que se cambió acá mientras tanto.
    if (r.display) {
      const merged = pickDisplay(r.display);
      for (const k of Object.keys(pending)) delete (merged as Record<string, unknown>)[k];
      setPrefs(merged, { fromServer: true });
    }
    setKnownRev(r.rev);
  } catch {
    setPending({ ...body, ...pending }); // se reintenta en la próxima consulta de estado
  }
}

function adoptBoot(boot: Bootstrap) {
  if (!getState().demo) lockOnBoot(boot);
  if (getState().demo || !boot.device) return recompute();
  if (boot.device.display) {
    if (boot.device.rev !== knownRev) {
      // Lo del servidor gana, salvo lo que este dispositivo cambió y todavía no envió.
      const server = pickDisplay(boot.device.display as Partial<DisplayProfile>);
      for (const k of Object.keys(pending)) delete (server as Record<string, unknown>)[k];
      setPrefs(server, { fromServer: true });
      setKnownRev(boot.device.rev);
    }
  } else if (knownRev === -1 || !Object.keys(pending).length) {
    // Primera vez: la tablet del hogar arranca con valores pensados para estar siempre encendida.
    const first = !ls_get('cf-display-init', false);
    ls_set('cf-display-init', true);
    if (first && boot.principal.kind === 'device') setPrefs(homeDeviceDisplay(), { fromServer: true });
    setPending({ ...pickDisplay(getPrefs()), ...pending });
  }
  if (Object.keys(pending).length) pushProfile();
  recompute();
  queueHeartbeat();
}

let lastCmd = (() => {
  try {
    return localStorage.getItem('cf-last-cmd');
  } catch {
    return null;
  }
})();
let fetchingMe = false;
async function onStatus(s: ServerStatus) {
  lockOnStatus(s);
  if (Object.keys(pending).length) await pushProfile();
  const needProfile = s.displayRev !== undefined && s.displayRev !== knownRev && !Object.keys(pending).length;
  const needCmd = !!s.commandId && s.commandId !== lastCmd;
  if ((!needProfile && !needCmd) || fetchingMe) return;
  fetchingMe = true;
  try {
    const me = await api<{ display: Partial<DisplayProfile> | null; rev: number; name: string; command: { id: string; type: string; at: string } | null }>('/api/devices/me');
    if (me.display && me.rev !== knownRev && !Object.keys(pending).length) {
      setPrefs(pickDisplay(me.display), { fromServer: true });
      toast('La configuración de pantalla se actualizó desde otro dispositivo', 'info');
      setKnownRev(me.rev);
    }
    if (me.command && me.command.id !== lastCmd) await runCommand(me.command, me.name);
  } catch {
    /* se reintenta en la próxima consulta */
  } finally {
    fetchingMe = false;
    recompute();
  }
}

async function runCommand(cmd: { id: string; type: string; at: string }, name: string) {
  lastCmd = cmd.id;
  try {
    localStorage.setItem('cf-last-cmd', cmd.id);
  } catch {
    /* nada */
  }
  // Una orden vieja (el dispositivo estuvo apagado) se descarta.
  const fresh = Date.now() - Date.parse(cmd.at) < 15 * 60_000;
  await heartbeat(cmd.id);
  if (!fresh) return;
  switch (cmd.type) {
    case 'reload':
      location.reload();
      break;
    case 'frame':
      startFrame();
      break;
    case 'calendar':
      interacted();
      navigate('/');
      break;
    case 'sync':
      forceSync();
      break;
    case 'identify':
      interacted();
      set({ identify: name });
      setTimeout(() => set({ identify: null }), 15_000);
      break;
  }
}

// ---------------- Estado del dispositivo ----------------
let hbTimer: number | undefined;
let lastHb = 0;
function queueHeartbeat() {
  window.clearTimeout(hbTimer);
  const wait = Math.max(2_000, 20_000 - (Date.now() - lastHb));
  hbTimer = window.setTimeout(() => heartbeat(), wait);
}
async function photosCached() {
  try {
    const c = await caches.open('photos');
    return (await c.keys()).filter((r) => r.url.endsWith('/full')).length;
  } catch {
    return null;
  }
}
async function heartbeat(ackCommand?: string) {
  const st = getState();
  if (st.demo || st.status !== 'ready') return;
  lastHb = Date.now();
  window.clearTimeout(hbTimer);
  hbTimer = window.setTimeout(() => heartbeat(), 5 * 60_000);
  const b = await battery();
  const path = location.pathname;
  const showing = ds.overlay === 'frame' ? 'frame' : ds.overlay === 'night' ? (getPrefs().night === 'black' ? 'off' : 'night') : path === '/' || path.startsWith('/calendario') ? 'calendar' : 'module';
  const status = {
    appVersion: __APP_VERSION__.slice(0, 60),
    screen: `${screen.width}×${screen.height}`,
    showing,
    path: path.slice(0, 60),
    standalone: isStandalone(),
    fully: hasFully(),
    wakeLock: wakeLockActive(),
    battery: b.level,
    plugged: b.plugged,
    outbox: st.outbox.length,
    online: st.online,
    uptimeMin: Math.round((Date.now() - bootAt) / 60_000),
    photosCached: await photosCached(),
  };
  await api('/api/devices/me/heartbeat', { method: 'POST', body: { status, ackCommand } }).catch(() => {});
}

// ---------------- Arranque ----------------
export function setupDisplay() {
  onDisplayChange((changed) => {
    queuePush(changed);
    recompute();
  });
  setHooks({ status: onStatus, boot: adoptBoot });
  ['pointerdown', 'keydown', 'wheel'].forEach((e) => window.addEventListener(e, interacted, { passive: true, capture: true }));
  onMotion(() => {
    presenceUntil = Date.now() + 60_000;
    recompute();
  });
  window.setInterval(recompute, 15_000);
  // Al cerrar o recargar la página, se envía lo pendiente sin esperar.
  window.addEventListener('pagehide', () => {
    if (!Object.keys(pending).length || getState().demo) return;
    fetch('/api/devices/me/display', {
      method: 'PUT', keepalive: true, credentials: 'same-origin',
      headers: { 'x-requested-with': 'calendario', 'content-type': 'application/json' }, body: JSON.stringify(pending),
    }).catch(() => {});
  });
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && recompute());

  // Modo quiosco: sin menú contextual ni enlaces que lleven fuera de la app.
  window.addEventListener('contextmenu', (e) => getPrefs().kiosk && e.preventDefault());
  document.addEventListener(
    'click',
    (e) => {
      if (!getPrefs().kiosk) return;
      const a = (e.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null;
      if (a && new URL(a.href, location.href).origin !== location.origin) {
        e.preventDefault();
        toast('En la tablet del hogar no se abren páginas externas. Abrilo desde el celular.', 'info');
      }
    },
    true,
  );
}
/** Para que el controlador reaccione cuando cambian las fotos o la configuración. */
export const refreshDisplay = () => recompute();
