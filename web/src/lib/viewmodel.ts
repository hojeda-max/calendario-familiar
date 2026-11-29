import { useMemo } from 'react';
import { useStore } from './store';
import { usePrefs } from './prefs';
import type { Bootstrap, CalEvent, ViewEvent } from './types';
import { addDays, localDate, minutesOfDay } from './time';

/** Convierte los eventos crudos en eventos para mostrar: integrante, días, y sin duplicados. */
export function buildViewEvents(events: CalEvent[], boot: Bootstrap, hiddenCalendars: number[], hiddenMembers: number[]): ViewEvent[] {
  const tz = boot.settings.timeZone;
  const calMember = new Map<number, number | null>();
  for (const c of boot.calendars) if (c.enabled) calMember.set(c.id, c.member_id);
  const hiddenC = new Set(hiddenCalendars);
  const hiddenM = new Set(hiddenMembers);
  const byKey = new Map<string, ViewEvent>();
  const out: ViewEvent[] = [];

  for (const e of events) {
    if (!calMember.has(e.calendar_id) || hiddenC.has(e.calendar_id)) continue;
    const memberId = calMember.get(e.calendar_id) ?? null;
    // Un mismo evento compartido entre varios calendarios (invitaciones) se muestra una sola vez.
    const key = e.ical_uid ? `${e.ical_uid}|${e.start_at}` : `id|${e.id}`;
    const existing = byKey.get(key);
    if (existing) {
      if (memberId != null && !existing.memberIds.includes(memberId)) existing.memberIds.push(memberId);
      existing.calendarIds.push(e.calendar_id);
      if (!existing.editable && e.editable) Object.assign(existing, { ...e, memberIds: existing.memberIds, calendarIds: existing.calendarIds, startDay: existing.startDay, endDay: existing.endDay, startMin: existing.startMin, endMin: existing.endMin });
      continue;
    }
    let startDay: string, endDay: string, startMin = 0, endMin = 24 * 60;
    if (e.all_day && e.start_date) {
      startDay = e.start_date;
      endDay = addDays(e.end_date ?? addDays(e.start_date, 1), -1);
      if (endDay < startDay) endDay = startDay;
    } else {
      const s = new Date(e.start_at);
      const en = new Date(e.end_at);
      startDay = localDate(s, tz);
      startMin = minutesOfDay(s, tz);
      const endAdj = en.getTime() > s.getTime() ? new Date(en.getTime() - 1) : en;
      endDay = localDate(endAdj, tz);
      endMin = endDay === startDay ? Math.max(minutesOfDay(en, tz) || 24 * 60, startMin + 15) : minutesOfDay(en, tz) || 24 * 60;
    }
    const v: ViewEvent = { ...e, memberIds: memberId != null ? [memberId] : [], calendarIds: [e.calendar_id], startDay, endDay, startMin, endMin };
    byKey.set(key, v);
    out.push(v);
  }
  const filtered = hiddenM.size ? out.filter((v) => v.memberIds.length === 0 || v.memberIds.some((m) => !hiddenM.has(m))) : out;
  filtered.sort((a, b) => (a.all_day === b.all_day ? (a.start_at < b.start_at ? -1 : a.start_at > b.start_at ? 1 : a.endMin - b.endMin) : a.all_day ? -1 : 1));
  return filtered;
}

export function useViewEvents() {
  const events = useStore((s) => s.events);
  const boot = useStore((s) => s.boot);
  const prefs = usePrefs();
  return useMemo(
    () => (boot ? buildViewEvents(events, boot, prefs.hiddenCalendars, prefs.hiddenMembers) : []),
    [events, boot, prefs.hiddenCalendars, prefs.hiddenMembers],
  );
}

/** Agrupa por día (YYYY-MM-DD) los eventos que tocan cada día del rango. */
export function eventsByDay(events: ViewEvent[], days: string[]) {
  const map = new Map<string, ViewEvent[]>(days.map((d) => [d, []]));
  const first = days[0];
  const last = days[days.length - 1];
  for (const e of events) {
    if (e.endDay < first || e.startDay > last) continue;
    let d = e.startDay < first ? first : e.startDay;
    const end = e.endDay > last ? last : e.endDay;
    while (d <= end) {
      map.get(d)?.push(e);
      d = addDays(d, 1);
    }
  }
  return map;
}
