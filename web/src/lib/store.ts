// Estado global liviano (sin librerías): datos del hogar, eventos en caché,
// conexión, cola de cambios sin conexión y avisos.
import { useSyncExternalStore } from 'react';
import { api, ApiError, OfflineError } from './api';
import { idbClear, idbGet, idbSet } from './idb';
import type { Bootstrap, CalEvent, EventInput } from './types';
import { demoBootstrap, demoEvents } from './demo';
import { addDays, localDate, startOfWeek, zonedToUtc } from './time';
import { resyncPush } from './push';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'ok';
}

export interface OutboxOp {
  opId: string;
  type: 'create' | 'update' | 'delete' | 'api';
  eventId?: number | string;
  body?: unknown;
  scope?: 'single' | 'all';
  label: string;
  // Solo para type 'api' (tareas, compras, menú, fechas).
  method?: string;
  path?: string;
}

interface State {
  status: 'loading' | 'anon' | 'ready';
  loginError: string | null;
  boot: Bootstrap | null;
  demo: boolean;
  events: CalEvent[];
  eventsVersion: number; // cambia cada vez que cambia la lista local
  online: boolean;
  lastSyncedAt: string | null;
  lastContactAt: string | null;
  syncing: boolean;
  needsReauth: number;
  outbox: OutboxOp[];
  toasts: Toast[];
  googleConfigured: boolean;
  orgVersion: number; // versión de tareas/compras/menú/fechas en el servidor
  photoVersion: number; // versión de las fotos y álbumes
}

/** Respuesta de /api/status. */
export interface ServerStatus {
  version: number;
  orgVersion?: number;
  photoVersion?: number;
  displayRev?: number;
  lockRev?: number;
  commandId?: string | null;
  lastSyncedAt: string | null;
  accountsNeedingReauth: number;
}
let statusHook: ((s: ServerStatus) => void) | null = null;
let bootHook: ((b: Bootstrap) => void) | null = null;
/** Los usa display.ts (perfil de pantalla y órdenes remotas) sin crear dependencias circulares. */
export function setHooks(h: { status?: (s: ServerStatus) => void; boot?: (b: Bootstrap) => void }) {
  if (h.status) statusHook = h.status;
  if (h.boot) bootHook = h.boot;
}

let state: State = {
  status: 'loading',
  loginError: null,
  boot: null,
  demo: false,
  events: [],
  eventsVersion: 0,
  online: navigator.onLine,
  lastSyncedAt: null,
  lastContactAt: null,
  syncing: false,
  needsReauth: 0,
  outbox: [],
  toasts: [],
  googleConfigured: true,
  orgVersion: 0,
  photoVersion: 0,
};
const listeners = new Set<() => void>();
function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export const getState = () => state;
export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(state),
  );
}

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') {
  const t = { id: ++toastId, text, kind };
  set({ toasts: [...state.toasts, t].slice(-3) });
  setTimeout(() => set({ toasts: state.toasts.filter((x) => x.id !== t.id) }), kind === 'error' ? 7000 : 3500);
}

// ---------- Rango cargado ----------
let currentRange: { start: string; end: string } | null = null; // ISO
let knownVersion = -1;

function persistEvents() {
  if (state.demo) return;
  idbSet('events', state.events);
}
function setEvents(events: CalEvent[]) {
  set({ events, eventsVersion: state.eventsVersion + 1 });
  persistEvents();
}

function mergeRange(fetched: CalEvent[], start: string, end: string) {
  const s = Date.parse(start);
  const e = Date.parse(end);
  const keep = state.events.filter((ev) => ev.pending || !(Date.parse(ev.start_at) < e && Date.parse(ev.end_at) > s));
  // Se limita la caché a ~3000 eventos para no crecer sin control.
  const all = [...keep, ...fetched];
  setEvents(all.length > 3000 ? all.slice(all.length - 3000) : all);
}

export async function loadRange(start: string, end: string, force = false) {
  const same = currentRange && currentRange.start === start && currentRange.end === end;
  currentRange = { start, end };
  if (state.demo) return;
  if (same && !force) return;
  try {
    const { events } = await api<{ events: CalEvent[] }>(`/api/events?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
    if (currentRange.start !== start || currentRange.end !== end) return; // llegó tarde
    mergeRange(events, start, end);
    markOnline();
  } catch (e) {
    handleNetError(e);
  }
}

function markOnline() {
  const now = new Date().toISOString();
  if (!state.demo) idbSet('lastContact', now);
  if (!state.online) {
    set({ online: true, lastContactAt: now });
    flushOutbox();
  } else set({ lastContactAt: now });
}
function handleNetError(e: unknown) {
  if (e instanceof OfflineError || (e instanceof ApiError && e.status >= 502)) {
    if (state.online) set({ online: false });
    return;
  }
  if (e instanceof ApiError && e.status === 401) {
    set({ status: 'anon', boot: null });
    return;
  }
  if (e instanceof ApiError) toast(e.message, 'error');
}

// ---------- Inicio ----------
export async function init() {
  const params = new URLSearchParams(location.search);
  const err = params.get('error');
  if (err) {
    set({ loginError: err });
    toast(err, 'error');
    params.delete('error');
    history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
  }
  if (localStorage.getItem('cf-demo') === '1') return startDemo();

  // Primero mostramos lo que haya en caché (arranque instantáneo y sin conexión).
  const [cachedBoot, cachedEvents, outbox, lastContact] = await Promise.all([
    idbGet<Bootstrap>('boot'),
    idbGet<CalEvent[]>('events'),
    idbGet<OutboxOp[]>('outbox'),
    idbGet<string>('lastContact'),
  ]);
  if (cachedBoot) set({ boot: normalizeBoot(cachedBoot), status: 'ready', events: cachedEvents ?? [], outbox: outbox ?? [], lastSyncedAt: null, lastContactAt: lastContact ?? null });

  try {
    const boot = await api<Bootstrap>('/api/bootstrap');
    applyBoot(boot);
    markOnline();
    prefetchForOffline();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      const me = await api<{ googleConfigured: boolean }>('/api/me').catch(() => ({ googleConfigured: true }));
      set({ status: 'anon', boot: null, googleConfigured: me.googleConfigured });
      return;
    }
    set({ online: false });
    if (!cachedBoot) set({ status: 'anon' });
  }
  startPolling();
}

/** Completa valores nuevos que una caché guardada por una versión anterior puede no tener. */
function normalizeBoot(boot: Bootstrap): Bootstrap {
  const st = boot.settings as Partial<Bootstrap['settings']> & Bootstrap['settings'];
  const defaultsM = { tasks: true, shopping: true, meals: true, special: true, routines: true, photos: true, assistant: true };
  const defaultsW = { countdowns: true, holidays: true, meals: true, tasks: true, routines: true, summary: true };
  const defaultsS = { weeklyGoals: {}, goalBonus: 5, speak: true };
  const defaultsA = {
    routinePrompt: true, morningTime: '07:30', nightTime: '20:00', dailySummary: true, summaryTime: '07:15', summarySpeak: false,
    shoppingFromMenu: false, shoppingDay: 7, shoppingTime: '18:00', birthdayTasks: true, birthdayDays: 7, overlapWarning: true,
  };
  const defaultsF = { intervalSec: 20, order: 'random', transition: 'zoom', fit: 'cover', showClock: true, showWeather: true, showCaption: true, showNextEvent: true, albums: [] };
  return {
    ...boot,
    settings: {
      ...st,
      modules: Object.assign(defaultsM, st.modules),
      widgets: Object.assign(defaultsW, st.widgets ?? {}),
      frame: Object.assign(defaultsF, st.frame ?? {}) as Bootstrap['settings']['frame'],
      stars: Object.assign(defaultsS, st.stars ?? {}),
      automations: Object.assign(defaultsA, st.automations ?? {}),
    },
  };
}

function applyBoot(raw: Bootstrap) {
  const boot = normalizeBoot(raw);
  knownVersion = boot.version;
  if (boot.orgVersion !== undefined && boot.orgVersion !== state.orgVersion) set({ orgVersion: boot.orgVersion });
  set({ boot, status: 'ready', googleConfigured: boot.googleConfigured, needsReauth: boot.accounts.filter((a) => a.status !== 'ok').length });
  idbSet('boot', boot);
  bootHook?.(boot);
  resyncPush(boot.principal.kind);
}

export async function refreshBoot() {
  if (state.demo) return;
  try {
    applyBoot(await api<Bootstrap>('/api/bootstrap'));
  } catch (e) {
    handleNetError(e);
  }
}

// ---------- Sondeo liviano de cambios ----------
let pollTimer: number | undefined;
let fastPollers = 0;
function schedulePoll() {
  window.clearInterval(pollTimer);
  // Más seguido mientras alguien mira una lista compartida (p. ej., compras desde dos celulares).
  pollTimer = window.setInterval(poll, fastPollers > 0 ? 8_000 : 30_000);
}
let listening = false;
function startPolling() {
  schedulePoll();
  if (listening) return;
  listening = true;
  window.addEventListener('online', () => poll());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && poll());
}
/** Pide consultas de cambios más frecuentes mientras la pantalla que lo llama está abierta. */
export function fastPoll(on: boolean) {
  fastPollers += on ? 1 : -1;
  if (state.status === 'ready' && !state.demo) schedulePoll();
}

export async function poll() {
  if (state.demo || state.status !== 'ready') return;
  try {
    const s = await api<ServerStatus>('/api/status', { timeoutMs: 15_000 });
    markOnline();
    // Primero se envían los cambios pendientes, para no pisarlos con datos del servidor.
    if (state.outbox.length) await flushOutbox();
    set({ lastSyncedAt: s.lastSyncedAt, needsReauth: s.accountsNeedingReauth });
    if (s.orgVersion !== undefined && s.orgVersion !== state.orgVersion) set({ orgVersion: s.orgVersion });
    if (s.photoVersion !== undefined && s.photoVersion !== state.photoVersion) set({ photoVersion: s.photoVersion });
    statusHook?.(s);
    if (s.version !== knownVersion) {
      await refreshBoot();
      if (currentRange) await loadRange(currentRange.start, currentRange.end, true);
    }
  } catch (e) {
    handleNetError(e);
  }
}

export async function forceSync() {
  if (state.demo) {
    toast('En el modo demostración no hay sincronización real');
    return;
  }
  set({ syncing: true });
  try {
    const r = await api<{ ok: boolean; errors: string[] }>('/api/sync', { method: 'POST', timeoutMs: 120_000 });
    if (!r.ok) toast('Algunos calendarios no se pudieron sincronizar: ' + r.errors[0], 'error');
    else toast('Calendarios sincronizados', 'ok');
    await poll();
  } catch (e) {
    handleNetError(e);
    if (e instanceof OfflineError) toast('Sin conexión: se sincronizará al volver Internet', 'error');
  } finally {
    set({ syncing: false });
  }
}

// ---------- Cambios en eventos ----------
const base32hex = '0123456789abcdefghijklmnopqrstuv';
export const newClientId = () => {
  const b = crypto.getRandomValues(new Uint8Array(20));
  return Array.from(b, (x) => base32hex[x % 32]).join('');
};

function pendingEventFrom(input: EventInput, id: string | number, prev?: CalEvent): CalEvent {
  const tz = state.boot!.settings.timeZone;
  const start = input.allDay ? zonedToUtc(input.startDate, '00:00', tz) : zonedToUtc(input.startDate, input.startTime!, tz);
  const end = input.allDay ? zonedToUtc(addDays(input.endDate, 1), '00:00', tz) : zonedToUtc(input.endDate, input.endTime!, tz);
  return {
    ...(prev ?? ({} as CalEvent)),
    id,
    calendar_id: input.calendarId,
    google_id: prev?.google_id ?? String(id),
    ical_uid: prev?.ical_uid ?? null,
    recurring_event_id: prev?.recurring_event_id ?? null,
    summary: input.summary,
    description: input.description,
    location: input.location,
    all_day: input.allDay,
    start_at: start.toISOString(),
    end_at: end.toISOString(),
    start_date: input.allDay ? input.startDate : null,
    end_date: input.allDay ? addDays(input.endDate, 1) : null,
    original_start: prev?.original_start ?? null,
    etag: prev?.etag ?? null,
    html_link: prev?.html_link ?? null,
    editable: true,
    reminders: null,
    series_recurrence: prev?.series_recurrence ?? null,
    pending: prev ? 'update' : 'create',
  };
}

async function saveOutbox(outbox: OutboxOp[]) {
  set({ outbox });
  if (!state.demo) await idbSet('outbox', outbox);
}

async function send(op: OutboxOp) {
  if (op.type === 'api') return api(op.path!, { method: op.method, body: op.body });
  if (op.type === 'create') return api('/api/events', { method: 'POST', body: op.body });
  if (op.type === 'update') return api(`/api/events/${op.eventId}`, { method: 'PATCH', body: op.body });
  return api(`/api/events/${op.eventId}?scope=${op.scope ?? 'single'}`, { method: 'DELETE' });
}

/** Ejecuta un cambio. Si no hay conexión, lo deja en la cola y lo muestra como pendiente. */
async function mutate(op: OutboxOp, optimistic: () => void) {
  if (state.demo) {
    optimistic();
    return true;
  }
  try {
    await send(op);
    markOnline();
    if (op.type !== 'api') await refreshAfterWrite();
    return true;
  } catch (e) {
    if (e instanceof OfflineError || (e instanceof ApiError && e.status === 503 && !navigator.onLine)) {
      set({ online: false });
      optimistic();
      await saveOutbox([...state.outbox, op]);
      toast('Sin conexión: el cambio quedó pendiente y se enviará solo', 'info');
      return true;
    }
    if (e instanceof ApiError && e.status === 409) await refreshAfterWrite();
    toast(e instanceof Error ? e.message : 'No se pudo guardar', 'error');
    return false;
  }
}

async function refreshAfterWrite() {
  if (currentRange) await loadRange(currentRange.start, currentRange.end, true);
  const s = await api<{ version: number }>('/api/status').catch(() => null);
  if (s) knownVersion = s.version;
}

let flushing = false;
export async function flushOutbox() {
  if (flushing || !state.outbox.length || state.demo) return;
  flushing = true;
  let sentAll = false;
  try {
    // Se trabaja siempre sobre la cola actual (no una copia): lo que se agregue mientras se envía no se pierde.
    while (state.outbox.length) {
      const op = state.outbox[0];
      try {
        await send(op);
      } catch (e) {
        if (e instanceof OfflineError) break;
        toast(`No se pudo enviar "${op.label}": ${(e as Error).message}`, 'error');
      }
      await saveOutbox(state.outbox.filter((o) => o.opId !== op.opId));
    }
    sentAll = !state.outbox.length;
    if (sentAll) {
      setEvents(state.events.filter((e) => !e.pending));
      await refreshAfterWrite();
      // Fuerza a las pantallas de tareas/compras/menú a releer los datos ya confirmados.
      set({ orgVersion: state.orgVersion + 0.5 });
      toast('Cambios pendientes enviados', 'ok');
    }
  } finally {
    flushing = false;
  }
  // Si llegó algo nuevo justo al terminar, se envía también.
  if (!sentAll && state.outbox.length && state.online) flushOutbox();
}

// Los cambios con conexión también se envían de a uno y en orden (p. ej., crear una lista y enseguida
// agregarle un producto): cada envío espera al anterior.
let apiChain: Promise<unknown> = Promise.resolve();

/** Cambio de tareas/compras/menú/fechas: se aplica en pantalla al instante y, sin conexión, queda en cola. */
export function apiMutate(method: string, path: string, body: unknown, label: string, optimistic: () => void): Promise<boolean> {
  optimistic();
  if (state.demo) return Promise.resolve(true);
  const op: OutboxOp = { opId: newClientId(), type: 'api', method, path, body, label };
  const run = async () => {
    // Si ya hay cambios esperando, este va detrás de ellos para respetar el orden (p. ej., crear y luego completar).
    if (state.outbox.length) {
      await saveOutbox([...state.outbox, op]);
      flushOutbox();
      return true;
    }
    try {
      await send(op);
      markOnline();
      return true;
    } catch (e) {
      if (e instanceof OfflineError || (e instanceof ApiError && e.status >= 502 && !navigator.onLine)) {
        set({ online: false });
        await saveOutbox([...state.outbox, op]);
        return true;
      }
      if (e instanceof ApiError && e.status === 401) set({ status: 'anon', boot: null });
      else toast(e instanceof Error ? e.message : 'No se pudo guardar', 'error');
      // Se vuelve a leer del servidor para deshacer el cambio optimista.
      set({ orgVersion: state.orgVersion + 0.5 });
      return false;
    }
  };
  const p = apiChain.then(run, run);
  apiChain = p.catch(() => {});
  return p;
}

export function createEvent(input: EventInput) {
  const clientId = newClientId();
  const body = { ...input, clientId };
  return mutate({ opId: clientId, type: 'create', body, label: input.summary }, () => {
    const ev = pendingEventFrom(input, state.demo ? Date.now() : 'p-' + clientId);
    if (state.demo) ev.pending = undefined;
    setEvents([...state.events, ev]);
  });
}

export function updateEvent(ev: CalEvent, input: EventInput, scope: 'single' | 'all') {
  const body = { ...input, scope, etag: ev.etag ?? undefined };
  return mutate({ opId: newClientId(), type: 'update', eventId: ev.id, body, label: input.summary }, () => {
    const updated = pendingEventFrom(input, ev.id, ev);
    if (state.demo) updated.pending = undefined;
    setEvents(state.events.map((e) => (e.id === ev.id ? updated : e)));
  });
}

export function deleteEvent(ev: CalEvent, scope: 'single' | 'all') {
  return mutate({ opId: newClientId(), type: 'delete', eventId: ev.id, scope, label: ev.summary }, () => {
    const seriesId = scope === 'all' ? ev.recurring_event_id : null;
    setEvents(state.events.filter((e) => e.id !== ev.id && (!seriesId || e.recurring_event_id !== seriesId)));
  });
}

// ---------- Sin conexión: datos de las próximas semanas y de todos los módulos ----------
// Al abrir la app (y cada 6 horas) se guardan en el dispositivo los eventos de −2/+13 semanas y los datos de
// tareas, compras, menú y fechas, aunque esas pantallas no se hayan abierto. Así, sin Internet se puede
// recorrer el calendario y consultar todo lo demás.
let prefetchTimer: number | undefined;
export async function prefetchForOffline() {
  if (state.demo) return;
  window.clearTimeout(prefetchTimer);
  prefetchTimer = window.setTimeout(prefetchForOffline, 6 * 3600_000);
  const tz = state.boot?.settings.timeZone ?? 'America/Argentina/Buenos_Aires';
  const today = localDate(new Date(), tz);
  const start = zonedToUtc(addDays(today, -14), '00:00', tz).toISOString();
  const end = zonedToUtc(addDays(today, 90), '00:00', tz).toISOString();
  try {
    const { events } = await api<{ events: CalEvent[] }>(`/api/events?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`, { timeoutMs: 40_000 });
    mergeRange(events, start, end);
  } catch {
    /* sin conexión: queda lo que ya había */
  }
  const mods = state.boot?.settings.modules;
  const wk = startOfWeek(today);
  const jobs: [string, string, boolean][] = [
    ['tasks', '/api/tasks', !!mods?.tasks],
    [`meals:${wk}`, `/api/meals?start=${wk}&end=${addDays(wk, 7)}`, !!mods?.meals],
    ['shopping', '/api/shopping', !!mods?.shopping],
    ['special', '/api/special', !!mods?.special],
    ['photos', '/api/photos', !!mods?.photos],
  ];
  for (const [key, path, on] of jobs) {
    if (!on) continue;
    // Con cambios sin enviar no se pisa la copia local (se releerá al enviarlos).
    if (state.outbox.some((o) => o.type === 'api')) break;
    const d = await api(path).catch(() => undefined);
    if (d !== undefined) await idbSet('org:' + key, d);
  }
  // Pedir al navegador que no borre los datos guardados (Android puede liberar espacio solo).
  navigator.storage?.persist?.().catch(() => {});
}

// ---------- Sesión ----------
export async function logout() {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
  await idbClear();
  await caches?.delete?.('photos').catch(() => {});
  localStorage.removeItem('cf-demo');
  for (const k of ['cf-display-rev', 'cf-display-pending', 'cf-display-init', 'cf-last-cmd', 'cf-lock']) localStorage.removeItem(k);
  location.href = '/';
}

export function startDemo() {
  try {
    localStorage.setItem('cf-demo', '1');
  } catch {
    /* vista previa sin almacenamiento */
  }
  const boot = demoBootstrap();
  set({ demo: true, boot, status: 'ready', events: demoEvents(boot), online: true, lastSyncedAt: new Date().toISOString() });
}
export function exitDemo() {
  localStorage.removeItem('cf-demo');
  location.href = '/';
}

export function updateBootLocal(patch: Partial<Bootstrap>) {
  if (!state.boot) return;
  const boot = { ...state.boot, ...patch };
  set({ boot });
  if (!state.demo) idbSet('boot', boot);
}

export const todayStr = () => localDate(new Date(), state.boot?.settings.timeZone ?? 'America/Argentina/Buenos_Aires');
