// Asistente familiar: borradores de eventos (desde frases, capturas o invitaciones), superposiciones,
// resumen del día y sugerencias. Lo que corre acá es gratis y funciona sin conexión; la IA es opcional.
import { api, ApiError, OfflineError } from './api';
import { shrink } from './photos';
import type { Bootstrap, Calendar, EventInput, MealsData, SpecialData, TasksData, ViewEvent, Weather, RoutinesData } from './types';
import type { EventDraft } from './nlp';
import { addDays, daysBetween, fmtLongDate, hhmm, parseHHMM } from './time';
import { countdownText, upcoming } from './special';
import { periodAt, progressOf, routineOnDay } from './routines';

export const writableCal = (c: Calendar) => c.enabled && (c.access_role === 'owner' || c.access_role === 'writer');

/** Calendario donde guardar un evento de un integrante (el principal, si tiene varios). */
export function calendarFor(boot: Bootstrap, memberIds: number[]): Calendar | undefined {
  const cals = boot.calendars.filter(writableCal);
  for (const mid of memberIds) {
    const c = cals.find((x) => x.member_id === mid && x.is_primary) ?? cals.find((x) => x.member_id === mid);
    if (c) return c;
  }
  const fam = boot.members.find((m) => /familia/i.test(m.name));
  return (fam && cals.find((c) => c.member_id === fam.id)) || cals[0];
}

export function draftToInput(d: EventDraft, boot: Bootstrap, calendarId?: number): EventInput {
  return {
    calendarId: calendarId ?? calendarFor(boot, d.memberIds)?.id ?? 0,
    summary: d.title,
    allDay: d.allDay,
    startDate: d.date,
    endDate: d.endDate,
    startTime: d.allDay ? undefined : d.startTime,
    endTime: d.allDay ? undefined : d.endTime,
    location: d.location,
    description: d.description,
    recurrence: d.recurrence,
    reminder: d.reminder,
  };
}

/** Respuesta del servidor (IA) a borradores. */
interface AiEvent {
  title: string;
  date: string;
  endDate: string | null;
  allDay: boolean;
  startTime: string | null;
  endTime: string | null;
  memberNames: string[];
  location: string | null;
  description: string | null;
  recurrence: EventInput['recurrence'];
  reminderMinutes: number | null;
}
const valid = (t: string | null | undefined) => (t && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : undefined);
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function aiToDrafts(events: AiEvent[], boot: Bootstrap): EventDraft[] {
  return events
    .filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date))
    .map((e) => {
      const st = valid(e.startTime);
      const allDay = e.allDay || !st;
      let et = valid(e.endTime);
      if (!allDay && (!et || et <= st!)) et = hhmm(Math.min(parseHHMM(st!) + 60, 23 * 60 + 55));
      const memberIds = boot.members.filter((m) => e.memberNames.some((n) => fold(n) === fold(m.name))).map((m) => m.id);
      const end = e.endDate && /^\d{4}-\d{2}-\d{2}$/.test(e.endDate) && e.endDate >= e.date ? e.endDate : e.date;
      return {
        title: e.title.trim(),
        date: e.date,
        endDate: end,
        allDay,
        startTime: allDay ? undefined : st,
        endTime: allDay ? undefined : et,
        memberIds,
        location: e.location ?? '',
        description: e.description ?? '',
        recurrence: e.recurrence ?? 'none',
        reminder: e.reminderMinutes != null && e.reminderMinutes >= 0 ? e.reminderMinutes : 'default',
        found: { date: true, time: !allDay, member: memberIds.length > 0 },
        notes: [],
      } satisfies EventDraft;
    });
}

export async function aiParse(input: { text?: string; file?: File }, boot: Bootstrap): Promise<{ drafts: EventDraft[]; note: string | null }> {
  let image: { mediaType: string; data: string } | undefined;
  if (input.file) {
    const { blob } = await shrink(input.file, 1600, 0.85);
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    image = { mediaType: 'image/jpeg', data: btoa(bin) };
  }
  const r = await api<{ events: AiEvent[]; note: string | null }>('/api/assistant/parse', {
    method: 'POST',
    body: { text: input.text, image },
    timeoutMs: 60_000,
  });
  return { drafts: aiToDrafts(r.events, boot), note: r.note };
}

// ---------- Audios de voz ----------
/** Manda el audio tal cual al servidor, que lo pasa a texto (OpenAI). No se guarda. */
export async function transcribeAudio(audio: Blob, para?: 'compras' | 'tareas'): Promise<string> {
  if (audio.size > 20 * 1024 * 1024) throw new Error('El audio es muy largo (máximo 20 MB, unos 20 minutos)');
  let r: Response;
  try {
    r = await fetch(`/api/assistant/transcribe${para ? `?para=${para}` : ''}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'x-requested-with': 'calendario', 'content-type': audio.type || 'application/octet-stream' },
      body: audio,
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new OfflineError();
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error ?? `Error ${r.status}`);
  if (!j.text) throw new Error('No se entendió nada en el audio');
  return j.text as string;
}

// ---------- Listas dictadas con IA ----------
export interface AiShoppingList {
  listName: string | null;
  items: { name: string; qty: string; category: string }[];
  note: string | null;
}
export interface AiTaskList {
  tasks: { title: string; memberName: string | null; dueDate: string | null }[];
  note: string | null;
}
export function aiParseList(kind: 'shopping', text: string): Promise<AiShoppingList>;
export function aiParseList(kind: 'tasks', text: string): Promise<AiTaskList>;
export function aiParseList(kind: 'shopping' | 'tasks', text: string) {
  return api<AiShoppingList | AiTaskList>('/api/assistant/parse-list', { method: 'POST', body: { kind, text }, timeoutMs: 60_000 });
}

/** Lo que se compartió desde otra app (lo guarda share-target.js en el service worker). Se lee una sola vez. */
export async function takeShared(): Promise<{ text: string; file?: File } | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open('compartido');
    const meta = await cache.match('/__compartido/meta');
    if (!meta) return null;
    const m = (await meta.json()) as { text: string; name: string | null; type: string | null; at: number };
    const f = m.name ? await cache.match('/__compartido/archivo') : undefined;
    const file = f ? new File([await f.blob()], m.name ?? 'compartido', { type: m.type ?? '' }) : undefined;
    await Promise.all([cache.delete('/__compartido/meta'), cache.delete('/__compartido/archivo')]);
    if (Date.now() - m.at > 10 * 60_000) return null; // algo viejo que quedó sin abrir
    return { text: m.text ?? '', file };
  } catch {
    return null;
  }
}

// ---------- Superposiciones ----------
const familyIds = (boot: Bootstrap) => new Set(boot.members.filter((m) => /familia/i.test(m.name)).map((m) => m.id));
/** ¿Los dos eventos involucran a la misma persona? (un evento de "Familia" involucra a todos). */
function sharePerson(a: number[], b: number[], fam: Set<number>) {
  if (!a.length || !b.length) return false;
  if (a.some((x) => fam.has(x)) || b.some((x) => fam.has(x))) return true;
  return a.some((x) => b.includes(x));
}
const absStart = (day: string, min: number) => `${day}T${hhmm(min)}`;

/** Eventos con horario que se superponen con un borrador (para avisar antes de agendarlo). */
export function conflictsFor(d: EventDraft, events: ViewEvent[], boot: Bootstrap): ViewEvent[] {
  if (d.allDay || !d.startTime || !d.endTime) return [];
  const fam = familyIds(boot);
  const s = `${d.date}T${d.startTime}`;
  const e = `${d.endDate}T${d.endTime}`;
  return events.filter((ev) => {
    if (ev.all_day || ev.pending === 'delete') return false;
    if (d.memberIds.length && !sharePerson(d.memberIds, ev.memberIds, fam)) return false;
    return absStart(ev.startDay, ev.startMin) < e && absStart(ev.endDay, ev.endMin) > s;
  });
}

/** Pares de eventos superpuestos entre `from` y `to` (incluido) que involucran a la misma persona. */
export function overlaps(events: ViewEvent[], boot: Bootstrap, from: string, to: string) {
  const fam = familyIds(boot);
  const timed = events
    .filter((e) => !e.all_day && e.startDay >= from && e.startDay <= to && e.endMin - e.startMin < 12 * 60)
    .sort((a, b) => absStart(a.startDay, a.startMin).localeCompare(absStart(b.startDay, b.startMin)));
  const out: { a: ViewEvent; b: ViewEvent; day: string }[] = [];
  for (let i = 0; i < timed.length; i++) {
    const a = timed[i];
    const aEnd = absStart(a.endDay, a.endMin);
    for (let j = i + 1; j < timed.length; j++) {
      const b = timed[j];
      if (absStart(b.startDay, b.startMin) >= aEnd) break;
      if (sharePerson(a.memberIds, b.memberIds, fam)) out.push({ a, b, day: a.startDay });
    }
  }
  return out;
}

// ---------- Resumen del día ----------
export interface SummaryLine {
  icon: string;
  text: string;
  tone?: 'warn' | 'good';
  to?: string;
}
const memberName = (boot: Bootstrap, ids: number[]) =>
  ids
    .map((id) => boot.members.find((m) => m.id === id)?.name)
    .filter((n): n is string => Boolean(n) && !/familia/i.test(n!))
    .join(' y ');

export function daySummary(o: {
  boot: Bootstrap;
  day: string;
  today: string;
  nowMin: number;
  events: ViewEvent[];
  weather?: Weather | null;
  tasks?: TasksData;
  meals?: MealsData;
  special?: SpecialData;
  routines?: RoutinesData;
}): { title: string; lines: SummaryLine[]; speech: string } {
  const { boot, day, today } = o;
  const isToday = day === today;
  const lines: SummaryLine[] = [];
  const evs = o.events.filter((e) => e.startDay <= day && e.endDay >= day);
  const timed = evs.filter((e) => !e.all_day).sort((a, b) => a.startMin - b.startMin);
  const allDay = evs.filter((e) => e.all_day && !String(e.id).startsWith('special-'));
  const speech: string[] = [];

  const w = o.weather?.daily?.find((d) => d.date === day);
  if (w && boot.settings.showWeather) {
    const rain = w.precip >= 50;
    lines.push({ icon: rain ? '☔' : w.max >= 30 ? '🥵' : w.max <= 12 ? '🧥' : '🌤️', text: `Máxima de ${Math.round(w.max)}° y mínima de ${Math.round(w.min)}°${rain ? `, ${w.precip}% de probabilidad de lluvia: lleven paraguas` : w.max >= 30 ? ': mucha agua y protector solar' : w.max <= 12 ? ': abríguense' : ''}.`, tone: rain ? 'warn' : undefined });
    speech.push(`Máxima de ${Math.round(w.max)} grados${rain ? ', y puede llover: lleven paraguas' : ''}.`);
  }

  if (!timed.length && !allDay.length) {
    lines.push({ icon: '📅', text: isToday ? 'Hoy no hay eventos en el calendario.' : 'No hay eventos en el calendario.', to: '/calendario' });
    speech.push(isToday ? 'Hoy no hay nada agendado.' : 'No hay nada agendado.');
  } else {
    const n = timed.length + allDay.length;
    lines.push({ icon: '📅', text: `${n} evento${n > 1 ? 's' : ''}${allDay.length ? ` (${allDay.length} de todo el día)` : ''}.`, to: '/calendario' });
    for (const e of allDay.slice(0, 3)) {
      const who = memberName(boot, e.memberIds);
      lines.push({ icon: '•', text: `Todo el día: ${e.summary || '(sin título)'}${who ? ` · ${who}` : ''}` });
    }
    const upcomingTimed = isToday ? timed.filter((e) => e.endDay > day || e.endMin > o.nowMin) : timed;
    for (const e of upcomingTimed.slice(0, 6)) {
      const who = memberName(boot, e.memberIds);
      const start = e.startDay < day ? 'Sigue' : hhmm(e.startMin);
      lines.push({ icon: '•', text: `${start} ${e.summary || '(sin título)'}${who ? ` · ${who}` : ''}${e.location ? ` · ${e.location.split(',')[0]}` : ''}` });
    }
    if (upcomingTimed.length > 6) lines.push({ icon: '•', text: `Y ${upcomingTimed.length - 6} más.` });
    const first = upcomingTimed[0];
    speech.push(
      `${isToday ? 'Hoy hay' : 'Hay'} ${n} evento${n > 1 ? 's' : ''}.` +
        (first ? ` ${isToday && timed[0] !== first ? 'Lo próximo' : 'Lo primero'}: ${first.summary}${first.startDay === day ? `, a las ${hhmm(first.startMin).replace(':00', '')}` : ''}${memberName(boot, first.memberIds) ? `, para ${memberName(boot, first.memberIds)}` : ''}.` : ''),
    );
    const ov = overlaps(o.events, boot, day, day);
    if (ov.length) {
      lines.push({ icon: '⚠️', text: `Se superponen: ${ov.slice(0, 2).map((x) => `${x.a.summary} y ${x.b.summary}`).join('; ')}.`, tone: 'warn', to: '/asistente' });
      speech.push('Ojo: hay eventos que se superponen.');
    }
  }

  if (o.meals && boot.settings.modules.meals) {
    const lunch = o.meals.plan.find((p) => p.day === day && p.slot === 'almuerzo');
    const dinner = o.meals.plan.find((p) => p.day === day && p.slot === 'cena');
    if (lunch || dinner) {
      lines.push({ icon: '🍽️', text: [lunch && `Almuerzo: ${lunch.text}`, dinner && `Cena: ${dinner.text}`].filter(Boolean).join(' · '), to: '/menu' });
      if (dinner) speech.push(`De cena: ${dinner.text}.`);
    } else {
      lines.push({ icon: '🍽️', text: 'Todavía no está planificado qué se come.', to: '/menu' });
    }
  }

  if (o.tasks && boot.settings.modules.tasks) {
    const due = o.tasks.tasks.filter((t) => t.status === 'open' && t.due_date && t.due_date <= day);
    const late = due.filter((t) => t.due_date! < today);
    if (due.length) {
      lines.push({ icon: '✅', text: `${due.length} tarea${due.length > 1 ? 's' : ''}${late.length ? ` (${late.length} atrasada${late.length > 1 ? 's' : ''})` : ''}: ${due.slice(0, 3).map((t) => t.title).join(', ')}${due.length > 3 ? '…' : ''}`, tone: late.length ? 'warn' : undefined, to: '/tareas' });
      speech.push(`${due.length} tarea${due.length > 1 ? 's' : ''} pendiente${due.length > 1 ? 's' : ''}.`);
    }
  }

  if (o.routines && boot.settings.modules.routines && isToday) {
    const p = periodAt(o.nowMin);
    for (const r of o.routines.routines.filter((r) => routineOnDay(r, day) && (r.period === p || r.period === 'any'))) {
      const pr = progressOf(o.routines, r, day);
      if (!pr.total) continue;
      const who = boot.members.find((m) => m.id === r.member_id)?.name ?? '';
      lines.push({ icon: r.icon ?? '⭐', text: `${r.title}${who ? ` de ${who}` : ''}: ${pr.complete ? '¡completa!' : `${pr.done} de ${pr.total} pasos`}`, tone: pr.complete ? 'good' : undefined, to: '/rutinas' });
    }
  }

  if (o.special && boot.settings.modules.special) {
    for (const oc of upcoming(o.special.items, day).filter((x) => x.days <= 7).slice(0, 3)) {
      lines.push({ icon: oc.item.emoji ?? '🎉', text: `${oc.item.title}: ${countdownText(oc).toLowerCase()}`, to: '/fechas' });
      if (oc.days === 0) speech.push(`¡Hoy es ${oc.item.title}!`);
    }
  }

  return { title: isToday ? `Hoy, ${fmtLongDate(day).toLowerCase()}` : fmtLongDate(day), lines, speech: speech.join(' ') };
}

// ---------- Sugerencias ----------
export interface Suggestion {
  id: string;
  icon: string;
  title: string;
  text: string;
  action?: { label: string; run: () => void | Promise<void> };
  to?: string;
}

/** Comidas guardadas que no se comieron en los últimos días, para completar los huecos del menú. */
export function mealFillPlan(meals: MealsData, week: string, today: string) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter((d) => d >= today);
  const recentNames = new Set(meals.plan.map((p) => p.text.toLowerCase()));
  const pool = (slot: 'almuerzo' | 'cena') =>
    meals.saved
      .filter((m) => !m.slots.length || m.slots.includes(slot))
      .sort((a, b) => Number(recentNames.has(a.name.toLowerCase())) - Number(recentNames.has(b.name.toLowerCase())) || b.uses - a.uses);
  const plan: { day: string; slot: 'almuerzo' | 'cena'; meal: MealsData['saved'][number] }[] = [];
  const used = new Set<string>();
  for (const slot of ['cena', 'almuerzo'] as const) {
    const list = pool(slot);
    if (!list.length) continue;
    let i = 0;
    for (const d of days) {
      if (meals.plan.some((p) => p.day === d && p.slot === slot)) continue;
      // Evita repetir la misma comida en la semana mientras haya opciones.
      let pick = list.find((m) => !used.has(m.id) && list.indexOf(m) >= i % list.length) ?? list.find((m) => !used.has(m.id)) ?? list[i % list.length];
      used.add(pick.id);
      plan.push({ day: d, slot, meal: pick });
      i++;
    }
  }
  return plan;
}

export const daysUntil = (today: string, d: string) => daysBetween(today, d);
