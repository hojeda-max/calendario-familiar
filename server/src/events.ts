import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { bumpVersion, q } from './db.js';
import { gapi, GoogleApiError, GoogleAuthError } from './google.js';
import { requireAuth } from './auth.js';
import { getSettings } from './settings.js';
import { applyGoogleEvent, refreshInstances, syncCalendar, type CalendarRow } from './sync.js';
import { addDays } from './tz.js';
import { HttpError } from './errors.js';
import { actorOf, eventNews, type Actor } from './notify.js';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const eventInput = z.object({
  // Id opcional generado por el cliente (base32hex): evita duplicados si un envío sin conexión se reintenta.
  clientId: z.string().regex(/^[a-v0-9]{10,64}$/).optional(),
  calendarId: z.number().int(),
  summary: z.string().trim().min(1).max(300),
  allDay: z.boolean(),
  startDate: date,
  endDate: date,
  startTime: time.optional(),
  endTime: time.optional(),
  location: z.string().max(500).optional().default(''),
  description: z.string().max(8000).optional().default(''),
  recurrence: z.enum(['none', 'daily', 'weekly', 'weekdays', 'monthly', 'yearly', 'keep']).default('none'),
  reminder: z.union([z.literal('default'), z.literal('none'), z.number().int().min(0).max(40320)]).default('default'),
});
type EventInput = z.infer<typeof eventInput>;

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

function buildRecurrence(kind: EventInput['recurrence'], startDate: string): string[] | undefined {
  const dow = DAY_CODES[new Date(startDate + 'T12:00:00Z').getUTCDay()];
  switch (kind) {
    case 'none': return [];
    case 'daily': return ['RRULE:FREQ=DAILY'];
    case 'weekly': return [`RRULE:FREQ=WEEKLY;BYDAY=${dow}`];
    case 'weekdays': return ['RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'];
    case 'monthly': return ['RRULE:FREQ=MONTHLY'];
    case 'yearly': return ['RRULE:FREQ=YEARLY'];
    default: return undefined;
  }
}

function buildReminders(r: EventInput['reminder']) {
  if (r === 'default') return { useDefault: true };
  if (r === 'none') return { useDefault: false, overrides: [] };
  return { useDefault: false, overrides: [{ method: 'popup', minutes: r }] };
}

function buildTimes(input: EventInput, tz: string) {
  if (input.allDay) {
    // En Google la fecha de fin de un evento de día completo es exclusiva.
    return { start: { date: input.startDate }, end: { date: addDays(input.endDate, 1) } };
  }
  if (!input.startTime || !input.endTime) throw new HttpError(400, 'Faltan los horarios');
  if (`${input.endDate}T${input.endTime}` <= `${input.startDate}T${input.startTime}`) {
    throw new HttpError(400, 'La hora de finalización debe ser posterior al inicio');
  }
  return {
    start: { dateTime: `${input.startDate}T${input.startTime}:00`, timeZone: tz },
    end: { dateTime: `${input.endDate}T${input.endTime}:00`, timeZone: tz },
  };
}


async function loadCalendar(id: number): Promise<CalendarRow & { enabled: boolean; summary: string; only_color: string | null }> {
  const { rows } = await q('SELECT * FROM calendars WHERE id = $1 AND NOT removed', [id]);
  if (!rows[0]) throw new HttpError(404, 'Calendario no encontrado');
  return rows[0];
}
const writable = (c: CalendarRow) => c.access_role === 'owner' || c.access_role === 'writer';
const evPath = (cal: CalendarRow, id?: string) =>
  `/calendars/${encodeURIComponent(cal.google_id)}/events${id ? '/' + encodeURIComponent(id) : ''}`;

async function applyAndRefresh(cal: CalendarRow, ev: any, actor?: Actor | null) {
  const { timeZone } = await getSettings();
  const masters = new Set<string>();
  await applyGoogleEvent(cal, ev, timeZone, { refreshMasters: masters, notify: actor !== undefined ? { actor } : undefined });
  for (const m of masters) await refreshInstances(cal, m, timeZone);
  await bumpVersion();
}

function mapGoogleError(e: unknown): never {
  if (e instanceof HttpError) throw e;
  if (e instanceof GoogleAuthError) throw new HttpError(503, 'La cuenta de Google necesita volver a vincularse desde Configuración');
  if (e instanceof GoogleApiError) {
    if (e.status === 0) throw new HttpError(503, 'No hay conexión con Google. Probá de nuevo en un momento.');
    if (e.status === 403) throw new HttpError(403, 'No tenés permisos para modificar este evento en Google Calendar');
    if (e.status === 412) throw new HttpError(409, 'El evento cambió en otro dispositivo. Ya se actualizó: revisalo y volvé a intentar.');
    if (e.status === 404 || e.status === 410) throw new HttpError(404, 'El evento ya no existe en Google Calendar');
    throw new HttpError(502, `Google Calendar respondió: ${e.message}`);
  }
  throw e;
}

export const eventColumns = `e.id, e.calendar_id, e.google_id, e.ical_uid, e.recurring_event_id, e.summary, e.description, e.location,
  e.all_day, e.start_at, e.end_at, e.start_date, e.end_date, e.original_start, e.etag, e.html_link, e.editable, e.reminders, e.updated`;

export async function eventRoutes(app: FastifyInstance) {
  app.get('/api/events', { preHandler: requireAuth }, async (req) => {
    const { start, end } = z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) }).parse(req.query);
    if (new Date(end).getTime() - new Date(start).getTime() > 120 * 864e5) throw new HttpError(400, 'Rango demasiado amplio');
    const { rows } = await q(
      `SELECT ${eventColumns}, m.recurrence AS series_recurrence
         FROM events e
         JOIN calendars c ON c.id = e.calendar_id AND c.enabled AND NOT c.removed
                          AND (c.only_color IS NULL OR e.color_id = c.only_color)
         LEFT JOIN events m ON m.calendar_id = e.calendar_id AND m.google_id = e.recurring_event_id AND m.is_master
        WHERE NOT e.is_master AND e.start_at < $2 AND e.end_at > $1
        ORDER BY e.all_day DESC, e.start_at, e.end_at`,
      [start, end],
    );
    return { events: rows };
  });

  app.post('/api/events', { preHandler: requireAuth }, async (req) => {
    const input = eventInput.parse(req.body);
    const cal = await loadCalendar(input.calendarId);
    if (!writable(cal)) throw new HttpError(403, 'Ese calendario es de solo lectura');
    const { timeZone } = await getSettings();
    const body: any = {
      summary: input.summary,
      location: input.location || undefined,
      description: input.description || undefined,
      ...buildTimes(input, timeZone),
      reminders: buildReminders(input.reminder),
    };
    if (input.clientId) body.id = input.clientId;
    // Si el calendario solo muestra un color, el evento nuevo se crea con ese color para que se vea.
    if (cal.only_color) body.colorId = cal.only_color;
    const rec = buildRecurrence(input.recurrence, input.startDate);
    if (rec && rec.length) body.recurrence = rec;
    let ev;
    try {
      ev = await gapi(cal.account_id, evPath(cal), { method: 'POST', body });
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 409 && input.clientId) {
        // Ya existía (reintento de un envío sin conexión): no se duplica.
        ev = await gapi(cal.account_id, evPath(cal, input.clientId)).catch(mapGoogleError);
      } else mapGoogleError(e);
    }
    await applyAndRefresh(cal, ev, actorOf(req));
    return { ok: true, googleId: ev.id };
  });

  app.patch('/api/events/:id', { preHandler: requireAuth }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { scope, etag, ...rest } = z
      .object({ scope: z.enum(['single', 'all']).default('single'), etag: z.string().optional() })
      .passthrough()
      .parse(req.body);
    const input = eventInput.parse(rest);
    const { rows } = await q('SELECT * FROM events WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) throw new HttpError(404, 'Evento no encontrado');
    if (!row.editable) throw new HttpError(403, 'No tenés permisos para modificar este evento');
    const cal = await loadCalendar(row.calendar_id);
    const { timeZone } = await getSettings();

    try {
      const common = {
        summary: input.summary,
        location: input.location,
        description: input.description,
        reminders: buildReminders(input.reminder),
      };
      if (scope === 'all' && row.recurring_event_id) {
        // Toda la serie: se conserva la fecha de inicio de la serie y se aplican horario y datos nuevos.
        const master = await gapi(cal.account_id, evPath(cal, row.recurring_event_id));
        const seriesStart: string = master.start.date ?? master.start.dateTime.slice(0, 10);
        const days = Math.round((Date.parse(input.endDate) - Date.parse(input.startDate)) / 864e5);
        const times = buildTimes({ ...input, startDate: seriesStart, endDate: addDays(seriesStart, days) }, timeZone);
        const body: any = { ...common, ...times };
        const rec = buildRecurrence(input.recurrence, seriesStart);
        // Con 'none' la serie deja de repetirse y queda un evento único.
        if (rec) body.recurrence = rec;
        const ev = await gapi(cal.account_id, evPath(cal, row.recurring_event_id), { method: 'PATCH', body });
        await applyAndRefresh(cal, ev, actorOf(req));
        return { ok: true };
      }

      const body: any = { ...common, ...buildTimes(input, timeZone) };
      if (!row.recurring_event_id) {
        const rec = buildRecurrence(input.recurrence, input.startDate);
        if (rec) body.recurrence = rec;
      }
      let ev = await gapi(cal.account_id, evPath(cal, row.google_id), { method: 'PATCH', body, ifMatch: etag ?? row.etag ?? undefined });
      await applyAndRefresh(cal, ev, actorOf(req));

      // Cambio de integrante/calendario.
      if (input.calendarId !== row.calendar_id) {
        const target = await loadCalendar(input.calendarId);
        if (!writable(target)) throw new HttpError(403, 'El calendario de destino es de solo lectura');
        if (row.recurring_event_id) throw new HttpError(400, 'Para mover un evento repetido a otro calendario, editá toda la serie desde Google Calendar');
        if (target.account_id === cal.account_id) {
          ev = await gapi(cal.account_id, `${evPath(cal, row.google_id)}/move`, { method: 'POST', query: { destination: target.google_id } });
          await q('DELETE FROM events WHERE id = $1', [row.id]);
          await applyAndRefresh(target, ev);
        } else {
          // Cuentas distintas: se crea en el destino y se elimina del origen.
          const copy = { ...body, recurrence: ev.recurrence };
          const created = await gapi(target.account_id, evPath(target), { method: 'POST', body: copy });
          await gapi(cal.account_id, evPath(cal, row.google_id), { method: 'DELETE' });
          await q('DELETE FROM events WHERE id = $1', [row.id]);
          await applyAndRefresh(target, created);
        }
      }
      return { ok: true };
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 412) syncCalendar(cal.id).catch(() => {});
      mapGoogleError(e);
    }
  });

  app.delete('/api/events/:id', { preHandler: requireAuth }, async (req) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { scope } = z.object({ scope: z.enum(['single', 'all']).default('single') }).parse(req.query);
    const { rows } = await q('SELECT * FROM events WHERE id = $1', [id]);
    const row = rows[0];
    if (!row) return { ok: true }; // ya no existe: nada que hacer
    const cal = await loadCalendar(row.calendar_id);
    if (!writable(cal)) throw new HttpError(403, 'Ese calendario es de solo lectura');
    const target = scope === 'all' && row.recurring_event_id ? row.recurring_event_id : row.google_id;
    const snap = (await q('SELECT * FROM events WHERE calendar_id = $1 AND google_id = $2', [cal.id, target])).rows[0] ?? row;
    try {
      await gapi(cal.account_id, evPath(cal, target), { method: 'DELETE' });
    } catch (e) {
      if (!(e instanceof GoogleApiError && (e.status === 404 || e.status === 410))) mapGoogleError(e);
    }
    await q('DELETE FROM events WHERE calendar_id = $1 AND (google_id = $2 OR recurring_event_id = $2)', [cal.id, target]);
    await bumpVersion();
    await eventNews('deleted', snap, cal, actorOf(req));
    return { ok: true };
  });
}
