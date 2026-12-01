// Notificaciones al celular (Web Push): llegan al iPhone, al iPad o a la computadora como las de cualquier app,
// siempre que la app esté instalada ("Agregar a inicio" en iPhone/iPad) y se haya aceptado el permiso.
//
// - Gratis: usa los servicios de avisos de Apple, Google y Mozilla. Las claves VAPID se generan solas la primera
//   vez y quedan guardadas (cifradas) en la base; también se pueden fijar con VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY.
// - Cada persona (usuario con cuenta) elige qué recibir. Los dispositivos del hogar (tablet) nunca reciben avisos.
// - Quien hizo el cambio no recibe aviso de su propio cambio.
// - Los cambios seguidos se juntan unos segundos para mandar un solo aviso ("agregó 5 cosas a Supermercado").
import type { FastifyInstance, FastifyRequest } from 'fastify';
import webpush from 'web-push';
import { z } from 'zod';
import { config } from './config.js';
import { decrypt, encrypt } from './crypto.js';
import { q } from './db.js';
import { requireAuth } from './auth.js';
import { getSettings } from './settings.js';
import { HttpError } from './errors.js';
import { addDays, localDate, zonedToUtc } from './tz.js';

// ---------------- Preferencias ----------------
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const prefsSchema = z.object({
  events: z.boolean().default(true), // eventos nuevos, cambiados o borrados
  reminder: z.number().int().min(0).max(1440).default(30), // minutos antes de que empiece (0 = sin aviso)
  allDayReminder: z.boolean().default(true), // eventos de todo el día: aviso a la mañana
  shopping: z.boolean().default(true), // cosas agregadas a una lista de compras
  tasks: z.enum(['mine', 'all', 'off']).default('mine'), // tareas asignadas
  routines: z.boolean().default(true), // rutina completada
  rewards: z.boolean().default(true), // premio canjeado
  dates: z.boolean().default(true), // cumpleaños y aniversarios
  datesBefore: z.number().int().min(0).max(30).default(1), // también N días antes (0 = solo el mismo día)
  morning: z.boolean().default(true), // resumen con los eventos del día
  morningTime: hhmm.default('07:30'),
  shoppingPending: z.boolean().default(true), // recordatorio de lo que falta comprar
  shoppingTime: hhmm.default('18:00'),
  quiet: z.boolean().default(true), // no molestar de noche (los recordatorios sí llegan)
  quietFrom: hhmm.default('22:30'),
  quietTo: hhmm.default('07:00'),
});
export type NotifyPrefs = z.infer<typeof prefsSchema>;
export const defaultPrefs: NotifyPrefs = prefsSchema.parse({});
const readPrefs = (v: unknown): NotifyPrefs => {
  const r = prefsSchema.safeParse({ ...defaultPrefs, ...((v as object) ?? {}) });
  return r.success ? r.data : defaultPrefs;
};

// ---------------- Claves y envío ----------------
let vapid: { publicKey: string; privateKey: string } | null = null;

export async function initPush() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const { rows } = await q<{ value: string }>(`SELECT value FROM meta WHERE key = 'vapid'`);
    if (rows[0]) vapid = JSON.parse(decrypt(rows[0].value));
    else {
      const k = webpush.generateVAPIDKeys();
      await q(`INSERT INTO meta (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING`, [encrypt(JSON.stringify(k))]);
      const again = await q<{ value: string }>(`SELECT value FROM meta WHERE key = 'vapid'`);
      vapid = JSON.parse(decrypt(again.rows[0].value));
    }
  }
  const { rows } = await q(`SELECT count(*)::int AS n FROM push_subscriptions`);
  console.log(`Notificaciones: listas (${rows[0].n} dispositivo${rows[0].n === 1 ? '' : 's'} suscripto${rows[0].n === 1 ? '' : 's'})`);
}

// Apple exige un "sub" https: o mailto:. En producción se usa la dirección pública de la app.
const subject = () => (config.appUrl.startsWith('https://') ? config.appUrl : 'mailto:avisos@calendario-familiar.invalid');

export interface Payload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}
interface SubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Manda un aviso a un dispositivo. Devuelve false si la suscripción ya no sirve (y la borra). */
async function sendOne(sub: SubRow, p: Payload, opts: { urgency?: 'normal' | 'high'; ttl?: number } = {}) {
  if (!vapid) return false;
  try {
    // Se arma el pedido con web-push (cifrado + firma VAPID) y se envía con fetch.
    const d = webpush.generateRequestDetails({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(p), {
      vapidDetails: { subject: subject(), publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: opts.ttl ?? 6 * 3600,
      urgency: opts.urgency ?? 'normal',
      ...(p.tag ? { topic: p.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined } : {}),
    });
    const r = await fetch(d.endpoint, { method: d.method, headers: d.headers as Record<string, string>, body: d.body as any, signal: AbortSignal.timeout(10_000) });
    if (r.status === 404 || r.status === 410 || r.status === 403) {
      // El dispositivo dio de baja el permiso (o se desinstaló la app): no se vuelve a intentar.
      await q('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
      return false;
    }
    if (!r.ok) {
      await q('UPDATE push_subscriptions SET failures = failures + 1, last_error = $2 WHERE endpoint = $1', [sub.endpoint, `HTTP ${r.status}`]);
      return false;
    }
    await q('UPDATE push_subscriptions SET failures = 0, last_ok_at = now(), last_error = NULL WHERE endpoint = $1', [sub.endpoint]);
    return true;
  } catch (e: any) {
    await q('UPDATE push_subscriptions SET failures = failures + 1, last_error = $2 WHERE endpoint = $1', [sub.endpoint, String(e?.message ?? e).slice(0, 200)]).catch(() => {});
    return false;
  }
}

interface Recipient {
  userId: number;
  memberId: number | null;
  prefs: NotifyPrefs;
}

/** Personas con al menos un dispositivo suscripto (en una sesión vigente). */
async function recipients(): Promise<Recipient[]> {
  const { rows } = await q(
    `SELECT DISTINCT u.id, u.member_id, u.notify
       FROM push_subscriptions p JOIN sessions s ON s.id = p.session_id JOIN users u ON u.id = p.user_id
      WHERE s.revoked_at IS NULL AND s.expires_at > now() AND s.kind = 'user'`,
  );
  return rows.map((r) => ({ userId: r.id, memberId: r.member_id, prefs: readPrefs(r.notify) }));
}

async function sendToUser(userId: number, p: Payload, opts?: { urgency?: 'normal' | 'high'; ttl?: number }) {
  const { rows } = await q<SubRow>(
    `SELECT p.endpoint, p.p256dh, p.auth FROM push_subscriptions p JOIN sessions s ON s.id = p.session_id
      WHERE p.user_id = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [userId],
  );
  let ok = 0;
  for (const s of rows) if (await sendOne(s, p, opts)) ok++;
  return ok;
}

const inQuiet = (p: NotifyPrefs, hm: string) =>
  p.quiet && (p.quietFrom <= p.quietTo ? hm >= p.quietFrom && hm < p.quietTo : hm >= p.quietFrom || hm < p.quietTo);

// ---------------- Novedades (con agrupado) ----------------
export type Topic = 'events' | 'shopping' | 'tasks' | 'routines' | 'rewards';
export interface Actor {
  userId: number | null;
  name: string;
}
export const actorOf = (req: FastifyRequest): Actor | null =>
  req.principal ? { userId: req.principal.kind === 'user' ? req.principal.userId : null, name: firstName(req.principal.name) } : null;
const firstName = (s: string) => (s.includes('@') ? s.split('@')[0] : s.split(/\s+/)[0]) || s;

interface Item {
  topic: Topic;
  /** Las novedades con la misma clave de grupo se juntan en un solo aviso. */
  group: string;
  /** Dentro de un grupo, la misma clave reemplaza a la anterior (por ejemplo, un evento editado dos veces). */
  key: string;
  actor: Actor | null;
  /** Integrante al que se refiere (tareas asignadas). */
  memberId?: number | null;
  title: string; // título si el aviso tiene una sola novedad
  line: string; // texto de la novedad
  groupTitle: string; // título si se juntan varias
  url: string;
}

let BATCH_MS = Number(process.env.NOTIFY_BATCH_MS ?? 20_000);
const pending = new Map<string, { items: Map<string, Item>; timer: NodeJS.Timeout }>();

/** Registra una novedad: se manda unos segundos después, junto con las del mismo grupo. Nunca falla. */
export function notify(item: Item) {
  if (!vapid) return;
  const g = pending.get(item.group);
  if (g) {
    g.items.delete(item.key);
    g.items.set(item.key, item);
    return;
  }
  const entry = { items: new Map([[item.key, item]]), timer: setTimeout(() => flush(item.group), BATCH_MS) };
  entry.timer.unref?.();
  pending.set(item.group, entry);
}

/** Manda ya todo lo pendiente (al apagar el servidor y en las pruebas). */
export async function flushAll() {
  for (const k of [...pending.keys()]) {
    clearTimeout(pending.get(k)!.timer);
    await flush(k);
  }
}

const MAX_LINES = 4;
async function flush(group: string) {
  const g = pending.get(group);
  pending.delete(group);
  if (!g || !g.items.size) return;
  try {
    const items = [...g.items.values()];
    const first = items[0];
    const by = first.actor ? ` · ${first.actor.name}` : '';
    const payload: Payload =
      items.length === 1
        ? { title: first.title, body: first.line + by, url: first.url, tag: group }
        : {
            title: first.groupTitle,
            body:
              items.slice(0, MAX_LINES).map((i) => i.line).join('\n') +
              (items.length > MAX_LINES ? `\ny ${items.length - MAX_LINES} más` : '') +
              by,
            url: first.url,
            tag: group,
          };
    const s = await getSettings();
    const hm = hmNow(s.timeZone);
    for (const r of await recipients()) {
      if (first.actor?.userId != null && first.actor.userId === r.userId) continue;
      if (!wants(r, first)) continue;
      if (inQuiet(r.prefs, hm)) continue;
      await sendToUser(r.userId, payload);
    }
  } catch (e: any) {
    console.warn('Notificaciones:', e?.message ?? e);
  }
}

function wants(r: Recipient, it: Item) {
  const p = r.prefs;
  switch (it.topic) {
    case 'events': return p.events;
    case 'shopping': return p.shopping;
    case 'routines': return p.routines;
    case 'rewards': return p.rewards;
    case 'tasks':
      if (p.tasks === 'off') return false;
      if (p.tasks === 'all' || r.memberId == null) return true;
      // Las tareas sin responsable (o de "Familia") le llegan a todos.
      return it.memberId == null || it.memberId === r.memberId;
  }
}

const hmNow = (tz: string, d = new Date()) => d.toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

// ---------------- Novedades de cada módulo ----------------
const fmtWhen = (row: { all_day: boolean; start_at: Date; start_date: string | null }, tz: string) => {
  if (row.all_day && row.start_date) {
    return new Date(row.start_date + 'T12:00:00Z').toLocaleDateString('es-AR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
  }
  const d = new Date(row.start_at);
  const day = d.toLocaleDateString('es-AR', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${hmNow(tz, d)}`;
};

export interface EventSnap {
  google_id: string;
  ical_uid: string | null;
  summary: string;
  location: string | null;
  description: string | null;
  all_day: boolean;
  start_at: Date;
  end_at: Date;
  start_date: string | null;
  is_master: boolean;
  recurring_event_id: string | null;
  color_id: string | null;
  recurrence?: string[] | null;
}

/** Evento creado, cambiado o borrado (desde la app o desde Google Calendar). */
export async function eventNews(kind: 'created' | 'updated' | 'deleted', ev: EventSnap, cal: { id: number }, actor: Actor | null) {
  if (!vapid) return;
  try {
    // Solo eventos que se ven en la app y que no terminaron hace rato.
    const c = await q(`SELECT enabled, only_color, google_id FROM calendars WHERE id = $1`, [cal.id]);
    const cr = c.rows[0];
    if (!cr?.enabled) return;
    if (cr.only_color && ev.color_id !== cr.only_color) return;
    if (String(cr.google_id).endsWith('#holiday@group.v.calendar.google.com')) return;
    if (!ev.is_master && new Date(ev.end_at).getTime() < Date.now() - 3600_000) return;
    const { timeZone } = await getSettings();
    const repeats = ev.is_master ? ' (se repite)' : '';
    const verb = { created: 'Nuevo evento', updated: 'Evento cambiado', deleted: 'Evento borrado' }[kind];
    const emoji = { created: '📅', updated: '✏️', deleted: '🗑️' }[kind];
    const key = `${ev.ical_uid ?? ev.google_id}`;
    notify({
      topic: 'events',
      group: `ev:${actor?.userId ?? actor?.name ?? 'google'}`,
      key,
      actor: actor ?? { userId: null, name: 'Google Calendar' },
      title: `${emoji} ${verb}`,
      line: `${ev.summary}${repeats} · ${fmtWhen(ev, timeZone)}`,
      groupTitle: '📅 Cambios en el calendario',
      url: '/calendario',
    });
  } catch (e: any) {
    console.warn('Notificaciones (evento):', e?.message ?? e);
  }
}

/** ¿Cambió algo que le importe a la familia? (título, horario, lugar o descripción) */
export function eventDiffers(a: EventSnap, b: EventSnap) {
  return (
    a.summary !== b.summary ||
    (a.location ?? '') !== (b.location ?? '') ||
    (a.description ?? '') !== (b.description ?? '') ||
    a.all_day !== b.all_day ||
    (a.recurrence ?? []).join('\n') !== (b.recurrence ?? []).join('\n') ||
    new Date(a.start_at).getTime() !== new Date(b.start_at).getTime() ||
    new Date(a.end_at).getTime() !== new Date(b.end_at).getTime()
  );
}

export function shoppingNews(item: { id: string; name: string; qty: string; listId: string; listName: string; listIcon: string | null }, actor: Actor | null) {
  const icon = item.listIcon || '🛒';
  notify({
    topic: 'shopping',
    group: `shop:${item.listId}:${actor?.userId ?? actor?.name ?? ''}`,
    key: item.id,
    actor,
    title: `${icon} ${item.listName}`,
    line: `${item.qty ? item.qty + ' ' : ''}${item.name}`,
    groupTitle: `${icon} ${item.listName}: cosas nuevas`,
    url: '/compras',
  });
}

export async function taskNews(t: { id: string; title: string; icon: string | null; member_id: number | null; due_date: string | null }, actor: Actor | null) {
  if (!vapid) return;
  const m = t.member_id ? await q('SELECT name FROM members WHERE id = $1', [t.member_id]) : null;
  const who = m?.rows[0]?.name as string | undefined;
  const due = t.due_date ? ` · para el ${new Date(t.due_date + 'T12:00:00Z').toLocaleDateString('es-AR', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' })}` : '';
  notify({
    topic: 'tasks',
    group: `task:${t.member_id ?? 'x'}:${actor?.userId ?? actor?.name ?? ''}`,
    key: t.id,
    actor,
    memberId: who && /^familia$/i.test(who.trim()) ? null : t.member_id,
    title: who ? `${t.icon ?? '✅'} Tarea para ${who}` : `${t.icon ?? '✅'} Tarea nueva`,
    line: `${t.title}${due}`,
    groupTitle: who ? `✅ Tareas nuevas para ${who}` : '✅ Tareas nuevas',
    url: '/tareas',
  });
}

export async function routineNews(r: { routineId: string; title: string; icon: string | null; memberId: number | null; day: string; stars: number }, actor: Actor | null) {
  if (!vapid) return;
  const m = r.memberId ? await q('SELECT name FROM members WHERE id = $1', [r.memberId]) : null;
  const who = (m?.rows[0]?.name as string | undefined) ?? 'Alguien';
  notify({
    topic: 'routines',
    group: `routine:${r.routineId}:${r.day}`,
    key: r.routineId,
    actor: null, // lo hizo la nena/el nene, no quien tenía la sesión abierta
    title: `${r.icon ?? '🌟'} ¡${who} completó ${r.title}!`,
    line: r.stars > 0 ? `Ya tiene ${r.stars} ⭐ en total.` : 'Todos los pasos listos.',
    groupTitle: `🌟 ${who} completó sus rutinas`,
    url: '/rutinas',
  });
  void actor;
}

export async function rewardNews(r: { ref: string; title: string; icon: string | null; cost: number; memberId: number; left: number }, actor: Actor | null) {
  if (!vapid) return;
  const m = await q('SELECT name FROM members WHERE id = $1', [r.memberId]);
  const who = (m.rows[0]?.name as string | undefined) ?? 'Alguien';
  notify({
    topic: 'rewards',
    group: `reward:${r.ref}`,
    key: r.ref,
    actor: actor?.userId != null ? actor : null,
    title: `${r.icon ?? '🎁'} ${who} canjeó un premio`,
    line: `${r.title} por ${r.cost} ⭐ (le quedan ${r.left}).`,
    groupTitle: `🎁 ${who} canjeó premios`,
    url: '/rutinas',
  });
}

// ---------------- Avisos programados: recordatorios y fechas ----------------
async function onceFor(key: string) {
  const r = await q(`INSERT INTO notify_sent (key) VALUES ($1) ON CONFLICT DO NOTHING`, [key]);
  return (r.rowCount ?? 0) > 0;
}
/** Manda un aviso programado una sola vez; si no llegó a ningún dispositivo, se reintenta en el próximo minuto. */
async function sendOnce(key: string, userId: number, p: Payload, opts?: { urgency?: 'normal' | 'high'; ttl?: number }) {
  if (!(await onceFor(key))) return 0;
  const n = await sendToUser(userId, p, opts);
  if (!n) await q('DELETE FROM notify_sent WHERE key = $1', [key]);
  return n;
}

function nextYearly(date: string, today: string) {
  const y = Number(today.slice(0, 4));
  const md = date.slice(5);
  const fix = (yy: number) => (md === '02-29' && !(yy % 4 === 0 && (yy % 100 !== 0 || yy % 400 === 0)) ? `${yy}-02-28` : `${yy}-${md}`);
  return fix(y) >= today ? fix(y) : fix(y + 1);
}

export async function runScheduled(now = new Date()) {
  if (!vapid) return 0;
  const s = await getSettings();
  const tz = s.timeZone;
  const today = localDate(now, tz);
  const hm = hmNow(tz, now);
  const people = await recipients();
  if (!people.length) return 0;
  let sent = 0;

  // 1) Recordatorio antes de que empiece un evento con horario.
  const maxR = Math.max(0, ...people.map((p) => p.prefs.reminder));
  if (maxR > 0) {
    const { rows } = await q(
      `SELECT DISTINCT ON (COALESCE(e.ical_uid, e.google_id), e.start_at) e.id, e.google_id, e.ical_uid, e.summary, e.location, e.start_at, e.all_day, e.start_date
         FROM events e JOIN calendars c ON c.id = e.calendar_id AND c.enabled AND NOT c.removed
                       AND (c.only_color IS NULL OR e.color_id = c.only_color)
        WHERE NOT e.is_master AND NOT e.all_day AND e.start_at > $1 AND e.start_at <= $1::timestamptz + make_interval(mins => $2)
        ORDER BY COALESCE(e.ical_uid, e.google_id), e.start_at`,
      [now, maxR],
    );
    for (const ev of rows) {
      const mins = Math.round((new Date(ev.start_at).getTime() - now.getTime()) / 60000);
      for (const p of people) {
        const R = p.prefs.reminder;
        // Se avisa al entrar en la ventana; si el servidor estuvo apagado, hasta 10 minutos tarde.
        if (!R || mins > R || mins < Math.max(0, R - 10)) continue;
        const when = mins <= 1 ? 'Empieza ahora' : mins < 60 ? `En ${mins} minutos` : `A las ${hmNow(tz, new Date(ev.start_at))}`;
        sent += await sendOnce(
          `rem:${p.userId}:${ev.ical_uid ?? ev.google_id}:${new Date(ev.start_at).toISOString()}`,
          p.userId,
          { title: `⏰ ${ev.summary}`, body: `${when}${ev.location ? ' · ' + ev.location : ''}`, url: '/calendario', tag: `rem-${ev.id}` },
          { urgency: 'high', ttl: 1800 },
        );
      }
    }
  }

  // 2) Eventos de todo el día: un aviso a la mañana (8 h).
  if (hm >= '08:00' && hm < '12:00') {
    const ppl = people.filter((p) => p.prefs.allDayReminder);
    if (ppl.length) {
      const { rows } = await q(
        `SELECT DISTINCT ON (e.summary) e.summary
           FROM events e JOIN calendars c ON c.id = e.calendar_id AND c.enabled AND NOT c.removed
                         AND (c.only_color IS NULL OR e.color_id = c.only_color)
                         AND c.google_id NOT LIKE '%#holiday@group.v.calendar.google.com'
          WHERE NOT e.is_master AND e.all_day AND e.start_date = $1 ORDER BY e.summary`,
        [today],
      );
      if (rows.length) {
        for (const p of ppl) {
          sent += await sendOnce(`allday:${p.userId}:${today}`, p.userId, {
            title: rows.length === 1 ? `📅 Hoy: ${rows[0].summary}` : `📅 Hoy, todo el día`,
            body: rows.length === 1 ? 'Evento de todo el día' : rows.map((r) => r.summary).join(' · '),
            url: '/calendario',
            tag: `allday-${today}`,
          });
        }
      }
    }
  }

  // 3) Cumpleaños y aniversarios: el mismo día y, si se eligió, unos días antes (a las 9 h).
  if (hm >= '09:00' && hm < '21:00') {
    const ppl = people.filter((p) => p.prefs.dates);
    if (ppl.length) {
      const { rows } = await q(
        `SELECT id, title, kind, emoji, yearly, to_char(date,'YYYY-MM-DD') AS date FROM special_dates WHERE kind IN ('birthday','anniversary')`,
      );
      for (const d of rows) {
        const next = d.yearly ? nextYearly(d.date, today) : d.date;
        if (next < today) continue;
        const icon = d.emoji ?? (d.kind === 'birthday' ? '🎂' : '💐');
        const years = d.yearly && Number(d.date.slice(0, 4)) > 1900 ? Number(next.slice(0, 4)) - Number(d.date.slice(0, 4)) : 0;
        const label = d.kind === 'birthday' && !/^cumple/i.test(d.title) ? `Cumpleaños de ${d.title}` : d.title;
        for (const p of ppl) {
          const days = next === today ? 0 : p.prefs.datesBefore > 0 && next === addDays(today, p.prefs.datesBefore) ? p.prefs.datesBefore : -1;
          if (days < 0) continue;
          sent += await sendOnce(`date:${p.userId}:${d.id}:${next}:${days}`, p.userId, {
            title: days === 0 ? `${icon} ¡Hoy! ${label}` : `${icon} ${label}`,
            body:
              (days === 0 ? 'Es hoy.' : days === 1 ? 'Es mañana.' : `Faltan ${days} días.`) +
              (years > 0 ? ` Cumple${d.kind === 'anniversary' ? 'n' : ''} ${years} año${years === 1 ? '' : 's'}.` : ''),
            url: '/fechas',
            tag: `date-${d.id}-${days}`,
          });
        }
      }
    }
  }

  // 4) Resumen del día: los eventos de hoy, a la hora que eligió cada persona (hasta 3 horas tarde).
  // Fecha del turno de un aviso diario a la hora `from`, si estamos dentro de las 3 horas siguientes
  // (un turno de las 23:30 sigue vigente pasada la medianoche y cuenta como del día anterior).
  const toMin = (x: string) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
  const slot = (from: string) => {
    let d = toMin(hm) - toMin(from);
    let day = today;
    if (d < 0) {
      d += 1440;
      day = addDays(today, -1);
    }
    return d < 180 ? day : null;
  };
  const morningBy = new Map<string, Recipient[]>();
  for (const p of people) {
    const day = p.prefs.morning ? slot(p.prefs.morningTime) : null;
    if (day) morningBy.set(day, [...(morningBy.get(day) ?? []), p]);
  }
  for (const [day, ppl] of morningBy) {
    // Eventos que se ven ese día: de todo el día, o con horario que se superpone con el día (como el calendario).
    const { rows } = await q(
      `SELECT DISTINCT ON (COALESCE(e.ical_uid, e.google_id), e.start_at) e.summary, e.all_day, e.start_at, e.end_at
         FROM events e JOIN calendars c ON c.id = e.calendar_id AND c.enabled AND NOT c.removed
                       AND (c.only_color IS NULL OR e.color_id = c.only_color)
        WHERE NOT e.is_master AND (
              (e.all_day AND e.start_date <= $1 AND e.end_date > $1)
           OR (NOT e.all_day AND e.start_at < $3 AND e.end_at > $2))
        ORDER BY COALESCE(e.ical_uid, e.google_id), e.start_at`,
      [day, zonedToUtc(day, '00:00', tz), zonedToUtc(addDays(day, 1), '00:00', tz)],
    );
    const dayStart = zonedToUtc(day, '00:00', tz).getTime();
    const items = rows
      .sort((a, b) => Number(b.all_day) - Number(a.all_day) || new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
      .map((r) =>
        r.all_day
          ? `Todo el día: ${r.summary}`
          : new Date(r.start_at).getTime() < dayStart
            ? `Hasta las ${hmNow(tz, new Date(r.end_at))}: ${r.summary}`
            : `${hmNow(tz, new Date(r.start_at))} ${r.summary}`,
      );
    const payload: Payload = items.length
      ? {
          title: `☀️ Hoy: ${items.length === 1 ? '1 evento' : `${items.length} eventos`}`,
          body: items.slice(0, 6).join('\n') + (items.length > 6 ? `\ny ${items.length - 6} más` : ''),
          url: '/calendario',
          tag: `morning-${day}`,
        }
      : { title: '☀️ Hoy no hay eventos', body: 'Día libre en el calendario.', url: '/calendario', tag: `morning-${day}` };
    for (const p of ppl) sent += await sendOnce(`morning:${p.userId}:${day}`, p.userId, payload);
  }

  // 5) Compras pendientes: lo que falta comprar, una vez por día (solo si hay algo).
  const shopPpl = people.flatMap((p) => {
    const day = p.prefs.shoppingPending ? slot(p.prefs.shoppingTime) : null;
    return day ? [{ p, day }] : [];
  });
  if (shopPpl.length) {
    const { rows } = await q(
      `SELECT l.name, l.icon, array_agg(i.name ORDER BY i.created_at) AS items
         FROM shopping_items i JOIN shopping_lists l ON l.id = i.list_id
        WHERE NOT i.checked GROUP BY l.id, l.name, l.icon, l.sort ORDER BY l.sort, l.name`,
    );
    const total = rows.reduce((n, r) => n + r.items.length, 0);
    if (total) {
      const line = (r: { name: string; items: string[] }) =>
        `${rows.length > 1 ? r.name + ': ' : ''}${r.items.slice(0, 6).join(', ')}${r.items.length > 6 ? ` y ${r.items.length - 6} más` : ''}`;
      const payload: Payload = {
        title: `${rows.length === 1 ? rows[0].icon || '🛒' : '🛒'} Falta${total === 1 ? '' : 'n'} comprar ${total} cosa${total === 1 ? '' : 's'}`,
        body: rows.slice(0, 4).map(line).join('\n'),
        url: '/compras',
        tag: `shop-pending-${today}`,
      };
      for (const { p, day } of shopPpl) sent += await sendOnce(`shop-pending:${p.userId}:${day}`, p.userId, payload);
    }
  }

  // Limpieza de lo ya enviado.
  if (hm === '04:00') await q(`DELETE FROM notify_sent WHERE at < now() - interval '400 days'`);
  return sent;
}

let timer: NodeJS.Timeout | null = null;
export function startNotifyScheduler() {
  if (timer) return;
  const tick = () => runScheduled().catch((e) => console.warn('Notificaciones programadas:', e?.message ?? e));
  setTimeout(tick, 20_000).unref();
  timer = setInterval(tick, 60_000);
  timer.unref();
}

// ---------------- API ----------------
const subInput = z.object({
  endpoint: z.string().url().max(1000).refine((u) => u.startsWith('https://') || !config.isProd, 'Dirección inválida'),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

function userOnly(req: FastifyRequest) {
  const p = req.principal!;
  if (p.kind !== 'user' || !p.userId) throw new HttpError(403, 'Los dispositivos del hogar no reciben avisos. Entrá con tu cuenta desde tu celular.');
  return p;
}

/** Integrante que más probablemente sea esta persona (por el nombre), para sugerirlo. */
async function guessMember(userId: number) {
  const { rows } = await q(`SELECT name, email FROM users WHERE id = $1`, [userId]);
  const n = String(rows[0]?.name ?? '').toLowerCase();
  if (!n) return null;
  const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const ms = await q(`SELECT id, name FROM members ORDER BY sort, id`);
  const first = norm(n.split(/\s+/)[0]);
  return ms.rows.find((m) => norm(m.name) === first)?.id ?? null;
}

export async function notifyRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };

  app.get('/api/notifications', auth, async (req) => {
    const p = req.principal!;
    if (p.kind !== 'user' || !p.userId) return { available: false, reason: 'device' };
    const [u, subs] = await Promise.all([
      q(`SELECT notify, member_id FROM users WHERE id = $1`, [p.userId]),
      q(`SELECT endpoint, session_id, device, created_at, last_ok_at FROM push_subscriptions WHERE user_id = $1`, [p.userId]),
    ]);
    return {
      available: Boolean(vapid),
      publicKey: vapid?.publicKey ?? null,
      prefs: readPrefs(u.rows[0]?.notify),
      memberId: u.rows[0]?.member_id ?? (u.rows[0]?.notify ? null : await guessMember(p.userId)),
      memberChosen: Boolean(u.rows[0]?.notify),
      endpoints: subs.rows.filter((s) => s.session_id === p.sessionId).map((s) => s.endpoint),
      devices: subs.rows.length,
    };
  });

  app.put('/api/notifications/prefs', auth, async (req) => {
    const p = userOnly(req);
    const b = z.object({ prefs: prefsSchema, memberId: z.number().int().nullable() }).parse(req.body);
    const memberId = b.memberId != null && (await q('SELECT 1 FROM members WHERE id = $1', [b.memberId])).rowCount ? b.memberId : null;
    await q(`UPDATE users SET notify = $2, member_id = $3 WHERE id = $1`, [p.userId, b.prefs, memberId]);
    return { ok: true, prefs: b.prefs, memberId };
  });

  app.post('/api/notifications/subscribe', auth, async (req) => {
    const p = userOnly(req);
    const b = subInput.parse(req.body);
    const ua = String(req.headers['user-agent'] ?? '');
    const device = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'PC' : 'Navegador';
    await q(
      `INSERT INTO push_subscriptions (endpoint, session_id, user_id, p256dh, auth, device) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (endpoint) DO UPDATE SET session_id = $2, user_id = $3, p256dh = $4, auth = $5, device = $6, failures = 0, last_error = NULL`,
      [b.endpoint, p.sessionId, p.userId, b.keys.p256dh, b.keys.auth, device],
    );
    // Si la persona nunca guardó sus preferencias, se guardan las de fábrica (con el integrante sugerido).
    await q(`UPDATE users SET notify = $2, member_id = COALESCE(member_id, $3) WHERE id = $1 AND notify IS NULL`, [p.userId, defaultPrefs, await guessMember(p.userId!)]);
    return { ok: true };
  });

  app.post('/api/notifications/unsubscribe', auth, async (req) => {
    const p = userOnly(req);
    const b = z.object({ endpoint: z.string().max(1000) }).parse(req.body);
    await q(`DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2`, [b.endpoint, p.userId]);
    return { ok: true };
  });

  app.post('/api/notifications/test', auth, async (req) => {
    const p = userOnly(req);
    const { rows } = await q<SubRow>(`SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE session_id = $1`, [p.sessionId]);
    if (!rows.length) throw new HttpError(400, 'Este dispositivo todavía no tiene los avisos activados');
    let ok = 0;
    for (const s of rows) if (await sendOne(s, { title: '🔔 ¡Listo!', body: 'Así te van a llegar las novedades de la familia.', url: '/configuracion/avisos', tag: 'prueba' }, { urgency: 'high', ttl: 600 })) ok++;
    if (!ok) throw new HttpError(502, 'No se pudo enviar el aviso de prueba. Desactivá y volvé a activar los avisos.');
    return { ok: true };
  });

  if (config.allowTestLogin) {
    // Solo pruebas: ejecuta ya los avisos programados y manda lo pendiente sin esperar.
    app.post('/api/test/notify/run', async (req) => {
      const b = z.object({ now: z.string().datetime().optional(), batchMs: z.number().optional() }).parse(req.body ?? {});
      if (b.batchMs !== undefined) BATCH_MS = b.batchMs;
      await flushAll();
      const sent = await runScheduled(b.now ? new Date(b.now) : new Date());
      return { ok: true, sent };
    });
  }
}
