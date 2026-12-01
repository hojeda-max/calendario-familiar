// Sincronización incremental con Google Calendar.
//
// Estrategia:
// - Por cada calendario habilitado se usa events.list con syncToken (cambios desde la última vez).
// - Se pide singleEvents=false: los eventos recurrentes llegan como "maestro" (con RRULE) y,
//   cuando cambian, se piden sus repeticiones a events.instances dentro de una ventana
//   [-120 días, +400 días]. Así las excepciones y cancelaciones las resuelve Google, sin
//   reimplementar RRULE.
// - Una vez por día se vuelven a pedir las repeticiones para correr la ventana.
// - Si Google responde 410 (token inválido) se hace una sincronización completa.
import { q, tx, bumpVersion } from './db.js';
import { gapi, GoogleApiError, GoogleAuthError } from './google.js';
import { getSettings } from './settings.js';
import { zonedToUtc } from './tz.js';
import { eventDiffers, eventNews, type Actor, type EventSnap } from './notify.js';

const WINDOW_PAST_DAYS = 120;
const WINDOW_FUTURE_DAYS = 400;
const KEEP_PAST_DAYS = 400;

export interface CalendarRow {
  id: number;
  account_id: number;
  google_id: string;
  access_role: string;
  sync_token: string | null;
  time_zone: string | null;
  instances_refreshed_at: Date | null;
}

// Google siempre incluye el desfase horario; por las dudas, si falta se interpreta en la zona del evento.
function parseDateTime(v: string, tz: string) {
  if (/(Z|[+-]\d\d:\d\d)$/.test(v)) return new Date(v);
  return zonedToUtc(v.slice(0, 10), v.slice(11, 16), tz);
}

const writable = (role: string) => role === 'owner' || role === 'writer';

function toRow(cal: CalendarRow, ev: any, tz: string) {
  const allDay = Boolean(ev.start?.date);
  let startAt: Date, endAt: Date;
  if (allDay) {
    startAt = zonedToUtc(ev.start.date, '00:00', tz);
    endAt = zonedToUtc(ev.end?.date ?? ev.start.date, '00:00', tz);
  } else {
    startAt = parseDateTime(ev.start.dateTime, ev.start.timeZone ?? tz);
    endAt = parseDateTime(ev.end?.dateTime ?? ev.start.dateTime, ev.end?.timeZone ?? ev.start.timeZone ?? tz);
  }
  const organizerOk = !ev.organizer || Boolean(ev.organizer.self) || Boolean(ev.guestsCanModify);
  return {
    google_id: ev.id,
    ical_uid: ev.iCalUID ?? null,
    recurring_event_id: ev.recurringEventId ?? null,
    is_master: Array.isArray(ev.recurrence) && ev.recurrence.length > 0,
    summary: ev.summary ?? '(Sin título)',
    description: ev.description ?? null,
    location: ev.location ?? null,
    all_day: allDay,
    start_at: startAt,
    end_at: endAt,
    start_date: allDay ? ev.start.date : null,
    end_date: allDay ? ev.end?.date ?? ev.start.date : null,
    recurrence: ev.recurrence ?? null,
    original_start: ev.originalStartTime ? ev.originalStartTime.dateTime ?? ev.originalStartTime.date : null,
    etag: ev.etag ?? null,
    html_link: ev.htmlLink ?? null,
    color_id: ev.colorId ?? null,
    editable: Boolean(writable(cal.access_role) && organizerOk && !ev.locked),
    reminders: ev.reminders ?? null,
    time_zone: ev.start?.timeZone ?? null,
    updated: ev.updated ? new Date(ev.updated) : null,
  };
}

type Db = { query: (text: string, params?: unknown[]) => Promise<any> };
const dbq: Db = { query: (t, p) => q(t, p) };

async function upsert(db: Db, cal: CalendarRow, ev: any, tz: string) {
  const r = toRow(cal, ev, tz);
  await db.query(
    `INSERT INTO events (calendar_id, google_id, ical_uid, recurring_event_id, is_master, summary, description, location,
       all_day, start_at, end_at, start_date, end_date, recurrence, original_start, etag, html_link, editable, reminders, time_zone, updated, color_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
     ON CONFLICT (calendar_id, google_id) DO UPDATE SET
       ical_uid=EXCLUDED.ical_uid, recurring_event_id=EXCLUDED.recurring_event_id, is_master=EXCLUDED.is_master,
       summary=EXCLUDED.summary, description=EXCLUDED.description, location=EXCLUDED.location, all_day=EXCLUDED.all_day,
       start_at=EXCLUDED.start_at, end_at=EXCLUDED.end_at, start_date=EXCLUDED.start_date, end_date=EXCLUDED.end_date,
       recurrence=EXCLUDED.recurrence, original_start=EXCLUDED.original_start, etag=EXCLUDED.etag, html_link=EXCLUDED.html_link,
       editable=EXCLUDED.editable, reminders=EXCLUDED.reminders, time_zone=EXCLUDED.time_zone, updated=EXCLUDED.updated, color_id=EXCLUDED.color_id`,
    [cal.id, r.google_id, r.ical_uid, r.recurring_event_id, r.is_master, r.summary, r.description, r.location, r.all_day,
     r.start_at, r.end_at, r.start_date, r.end_date, r.recurrence, r.original_start, r.etag, r.html_link, r.editable,
     r.reminders ? JSON.stringify(r.reminders) : null, r.time_zone, r.updated, r.color_id],
  );
}

async function removeEvent(db: Db, cal: CalendarRow, googleId: string) {
  await db.query('DELETE FROM events WHERE calendar_id = $1 AND (google_id = $2 OR recurring_event_id = $2)', [cal.id, googleId]);
}

/** Pide a Google todas las repeticiones de un evento recurrente dentro de la ventana y las reemplaza. */
export async function refreshInstances(cal: CalendarRow, masterId: string, tz: string) {
  const now = Date.now();
  const timeMin = new Date(now - WINDOW_PAST_DAYS * 864e5).toISOString();
  const timeMax = new Date(now + WINDOW_FUTURE_DAYS * 864e5).toISOString();
  const items: any[] = [];
  let pageToken: string | undefined;
  do {
    const page = await gapi(cal.account_id, `/calendars/${encodeURIComponent(cal.google_id)}/events/${encodeURIComponent(masterId)}/instances`, {
      query: { timeMin, timeMax, maxResults: 2500, pageToken, showDeleted: false },
    });
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  await tx(async (c) => {
    await c.query('DELETE FROM events WHERE calendar_id = $1 AND recurring_event_id = $2', [cal.id, masterId]);
    for (const it of items) if (it.status !== 'cancelled') await upsert(c, cal, { ...it, recurrence: undefined }, tz);
  });
}

/** Aplica un evento recibido de Google (por sync o como respuesta a una escritura). */
export async function applyGoogleEvent(
  cal: CalendarRow,
  ev: any,
  tz: string,
  opts: { refreshMasters: Set<string>; notify?: { actor: Actor | null } },
) {
  // Para avisar de la novedad se mira cómo estaba el evento antes (si ya lo teníamos).
  const before = opts.notify ? await snapshot(cal.id, ev.id) : null;
  if (ev.status === 'cancelled') {
    await removeEvent(dbq, cal, ev.id);
    if (before && opts.notify) await eventNews('deleted', before, cal, opts.notify.actor);
    return;
  }
  // Los eventos sin fecha de inicio (raros) no se pueden mostrar.
  if (!ev.start) return;
  const isMaster = Array.isArray(ev.recurrence) && ev.recurrence.length > 0;
  if (!isMaster && !ev.recurringEventId) {
    const end = ev.end?.dateTime ?? ev.end?.date;
    if (end && new Date(end).getTime() < Date.now() - KEEP_PAST_DAYS * 864e5) return;
  }
  await upsert(dbq, cal, ev, tz);
  if (isMaster) opts.refreshMasters.add(ev.id);
  if (opts.notify) {
    // Si el etag es el mismo, es el eco de un cambio que ya conocíamos (por ejemplo, uno hecho desde la app).
    if (before && before.etag && before.etag === ev.etag) return;
    const after = await snapshot(cal.id, ev.id);
    if (!after) return;
    if (!before) await eventNews('created', after, cal, opts.notify.actor);
    else if (eventDiffers(before, after)) await eventNews('updated', after, cal, opts.notify.actor);
  }
}

async function snapshot(calId: number, googleId: string): Promise<(EventSnap & { etag: string | null }) | null> {
  const { rows } = await q(
    `SELECT google_id, ical_uid, summary, location, description, all_day, start_at, end_at, start_date, is_master, recurring_event_id, color_id, etag, recurrence
       FROM events WHERE calendar_id = $1 AND google_id = $2`,
    [calId, googleId],
  );
  return rows[0] ?? null;
}

const running = new Map<number, Promise<SyncResult>>();
export interface SyncResult {
  changed: number;
  full: boolean;
}

export function syncCalendar(calId: number): Promise<SyncResult> {
  const existing = running.get(calId);
  if (existing) return existing;
  const p = doSync(calId).finally(() => running.delete(calId));
  running.set(calId, p);
  return p;
}

async function doSync(calId: number): Promise<SyncResult> {
  const { rows } = await q<CalendarRow>('SELECT * FROM calendars WHERE id = $1', [calId]);
  const cal = rows[0];
  if (!cal) return { changed: 0, full: false };
  const { timeZone } = await getSettings();
  const tz = timeZone;
  let full = !cal.sync_token;
  let changed = 0;
  const refreshMasters = new Set<string>();
  try {
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;
    if (full) await q('DELETE FROM events WHERE calendar_id = $1', [cal.id]);
    for (;;) {
      let page: any;
      try {
        page = await gapi(cal.account_id, `/calendars/${encodeURIComponent(cal.google_id)}/events`, {
          query: full
            ? { maxResults: 2500, singleEvents: false, showDeleted: false, pageToken }
            : { maxResults: 2500, syncToken: cal.sync_token!, pageToken },
        });
      } catch (e) {
        if (e instanceof GoogleApiError && e.status === 410 && !full) {
          // El token de sincronización expiró: se rehace la sincronización completa.
          full = true;
          cal.sync_token = null;
          pageToken = undefined;
          refreshMasters.clear();
          await q('DELETE FROM events WHERE calendar_id = $1', [cal.id]);
          continue;
        }
        throw e;
      }
      for (const ev of page.items ?? []) {
        // En una sincronización completa (primera vez o token vencido) no se avisa: no son novedades.
        await applyGoogleEvent(cal, ev, tz, { refreshMasters, notify: full ? undefined : { actor: null } });
        changed++;
      }
      pageToken = page.nextPageToken;
      nextSyncToken = page.nextSyncToken;
      if (!pageToken) break;
    }

    const needsWindowRefresh = !cal.instances_refreshed_at || Date.now() - new Date(cal.instances_refreshed_at).getTime() > 864e5;
    if (needsWindowRefresh) {
      const masters = await q<{ google_id: string }>('SELECT google_id FROM events WHERE calendar_id = $1 AND is_master', [cal.id]);
      for (const m of masters.rows) refreshMasters.add(m.google_id);
    }
    for (const id of refreshMasters) await refreshInstances(cal, id, tz);

    await q(
      `UPDATE calendars SET sync_token = $2, last_synced_at = now(), last_error = NULL
         ${needsWindowRefresh ? ', instances_refreshed_at = now()' : ''} WHERE id = $1`,
      [cal.id, nextSyncToken ?? null],
    );
    if (changed > 0 || full) await bumpVersion();
    return { changed, full };
  } catch (e: any) {
    const msg = e instanceof GoogleAuthError ? 'La cuenta necesita volver a vincularse' : e?.message ?? String(e);
    await q('UPDATE calendars SET last_error = $2 WHERE id = $1', [cal.id, msg]);
    if (e instanceof GoogleApiError && e.status === 404) {
      // El calendario ya no está disponible para esta cuenta (se dejó de compartir, por ejemplo).
      await q('UPDATE calendars SET removed = true WHERE id = $1', [cal.id]);
    }
    throw e;
  }
}

/** Sincroniza todos los calendarios habilitados. Se llama periódicamente. */
export async function syncAll() {
  const { rows } = await q<{ id: number }>(
    `SELECT c.id FROM calendars c JOIN google_accounts a ON a.id = c.account_id
      WHERE c.enabled AND NOT c.removed AND a.status = 'ok'`,
  );
  const errors: string[] = [];
  for (const r of rows) {
    try {
      await syncCalendar(r.id);
    } catch (e: any) {
      errors.push(e?.message ?? String(e));
    }
  }
  lastSyncAll = { at: new Date(), errors };
  return lastSyncAll;
}
export let lastSyncAll: { at: Date; errors: string[] } | null = null;

/** Descubre (o actualiza) la lista de calendarios disponibles de una cuenta. */
export async function discoverCalendars(accountId: number) {
  const items: any[] = [];
  let pageToken: string | undefined;
  do {
    const page = await gapi(accountId, '/users/me/calendarList', { query: { maxResults: 250, pageToken, showHidden: true } });
    items.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  const seen: string[] = [];
  for (const c of items) {
    seen.push(c.id);
    await q(
      `INSERT INTO calendars (account_id, google_id, summary, google_color, access_role, time_zone, is_primary)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (account_id, google_id) DO UPDATE SET summary = EXCLUDED.summary, google_color = EXCLUDED.google_color,
         access_role = EXCLUDED.access_role, time_zone = EXCLUDED.time_zone, is_primary = EXCLUDED.is_primary, removed = false`,
      [accountId, c.id, c.summaryOverride ?? c.summary ?? c.id, c.backgroundColor ?? null, c.accessRole, c.timeZone ?? null, Boolean(c.primary)],
    );
  }
  await q('UPDATE calendars SET removed = true WHERE account_id = $1 AND NOT (google_id = ANY($2))', [accountId, seen]);
  // Si el rol cambió (por ejemplo, ahora solo lectura), recalculamos permisos en la próxima sync completa.
  return items.length;
}

let timer: NodeJS.Timeout | null = null;
let discoverCounter = 0;
export async function startScheduler() {
  const tick = async () => {
    try {
      // Cada ~30 ciclos refrescamos la lista de calendarios (nombres, permisos, nuevos compartidos).
      if (discoverCounter++ % 30 === 0) {
        const accs = await q<{ id: number }>(`SELECT id FROM google_accounts WHERE status = 'ok'`);
        for (const a of accs.rows) await discoverCalendars(a.id).catch(() => {});
      }
      await syncAll();
    } catch (e) {
      console.error('Error en la sincronización periódica', e);
    } finally {
      const { syncIntervalSec } = await getSettings().catch(() => ({ syncIntervalSec: 120 }));
      timer = setTimeout(tick, syncIntervalSec * 1000);
    }
  };
  if (timer) clearTimeout(timer);
  timer = setTimeout(tick, 3000);
}
