// Modo demostración: datos de ejemplo que viven solo en este navegador.
// Está claramente separado de la integración real con Google Calendar.
import type { Bootstrap, CalEvent } from './types';
import { addDays, localDate, startOfWeek, zonedToUtc } from './time';

const TZ = 'America/Argentina/Buenos_Aires';

export function demoBootstrap(): Bootstrap {
  return {
    principal: { sessionId: 0, kind: 'user', role: 'admin', userId: 0, name: 'Demostración', email: null },
    settings: {
      householdName: 'Casa (demostración)',
      timeZone: TZ,
      weather: { name: 'Buenos Aires', latitude: -34.6037, longitude: -58.3816 },
      syncIntervalSec: 120,
      dayStart: '07:00',
      nightStart: '23:00',
      modules: { tasks: true, shopping: true, meals: true, special: true, routines: true, photos: true, assistant: true },
      showWeather: true,
      widgets: { countdowns: true, holidays: true, meals: true, tasks: true, routines: true, summary: true },
      stars: { weeklyGoals: { '3': 30 }, goalBonus: 5, speak: true },
      automations: {
        routinePrompt: true, morningTime: '07:30', nightTime: '20:00', dailySummary: true, summaryTime: '07:15', summarySpeak: false,
        shoppingFromMenu: false, shoppingDay: 7, shoppingTime: '18:00', birthdayTasks: true, birthdayDays: 7, overlapWarning: true,
      },
      frame: { intervalSec: 12, order: 'random', transition: 'zoom', fit: 'cover', showClock: true, showWeather: true, showCaption: true, showNextEvent: true, albums: [] },
    },
    members: [
      { id: 1, name: 'Hernán', color: 'blue', avatar: 'H', sort: 1 },
      { id: 2, name: 'Julieta', color: 'pink', avatar: 'J', sort: 2 },
      { id: 3, name: 'Magnolia', color: 'yellow', avatar: 'M', sort: 3 },
      { id: 4, name: 'Familia', color: 'green', avatar: '🏡', sort: 4 },
    ],
    calendars: [
      { id: 1, summary: 'Hernán', google_color: null, access_role: 'owner', is_primary: true, enabled: true, member_id: 1, only_color: null, last_synced_at: null, last_error: null, account_email: 'demo' },
      { id: 2, summary: 'Julieta', google_color: null, access_role: 'writer', is_primary: false, enabled: true, member_id: 2, only_color: null, last_synced_at: null, last_error: null, account_email: 'demo' },
      { id: 3, summary: 'Magnolia', google_color: null, access_role: 'owner', is_primary: false, enabled: true, member_id: 3, only_color: null, last_synced_at: null, last_error: null, account_email: 'demo' },
      { id: 4, summary: 'Familia', google_color: null, access_role: 'owner', is_primary: false, enabled: true, member_id: 4, only_color: null, last_synced_at: null, last_error: null, account_email: 'demo' },
      { id: 5, summary: 'Feriados en Argentina', google_color: null, access_role: 'reader', is_primary: false, enabled: true, member_id: 4, only_color: null, last_synced_at: null, last_error: null, account_email: 'demo' },
    ],
    accounts: [],
    version: 1,
    googleConfigured: true,
  };
}

export function demoEvents(_boot: Bootstrap): CalEvent[] {
  const monday = startOfWeek(localDate(new Date(), TZ));
  let id = 1;
  const ev = (cal: number, day: number, summary: string, start?: string, end?: string, extra: Partial<CalEvent> = {}): CalEvent => {
    const d = addDays(monday, day);
    const allDay = !start;
    return {
      id: id++,
      calendar_id: cal,
      google_id: 'demo' + id,
      ical_uid: null,
      recurring_event_id: null,
      summary,
      description: null,
      location: null,
      all_day: allDay,
      start_at: zonedToUtc(d, start ?? '00:00', TZ).toISOString(),
      end_at: allDay ? zonedToUtc(addDays(d, 1), '00:00', TZ).toISOString() : zonedToUtc(d, end!, TZ).toISOString(),
      start_date: allDay ? d : null,
      end_date: allDay ? addDays(d, 1) : null,
      original_start: null,
      etag: null,
      html_link: null,
      editable: cal !== 5,
      reminders: null,
      series_recurrence: null,
      ...extra,
    };
  };
  const list: CalEvent[] = [];
  for (const w of [-7, 0, 7, 14]) {
    list.push(
      ev(3, w + 0, 'Jardín', '08:30', '12:30', { recurring_event_id: 'jardin' }),
      ev(3, w + 2, 'Jardín', '08:30', '12:30', { recurring_event_id: 'jardin' }),
      ev(3, w + 4, 'Jardín', '08:30', '12:30', { recurring_event_id: 'jardin' }),
      ev(1, w + 0, 'Reunión de equipo', '10:00', '11:00'),
      ev(2, w + 1, 'Yoga', '19:00', '20:00', { location: 'Estudio Palermo' }),
      ev(3, w + 1, 'Natación', '17:30', '18:15'),
      ev(1, w + 2, 'Dentista', '15:00', '16:00', { location: 'Av. Santa Fe 1234' }),
      ev(2, w + 3, 'Almuerzo con Sofi', '13:00', '14:30'),
      ev(4, w + 4, 'Cena en lo de los abuelos', '20:30', '23:00'),
      ev(4, w + 5, 'Feria del barrio', '10:00', '13:00'),
      ev(3, w + 5, 'Cumple de Valentina', '16:00', '19:00', { location: 'Salón Pelotero' }),
      ev(4, w + 6, 'Asado familiar', '13:00', '17:00'),
      ev(1, w + 3, 'Padel', '21:00', '22:30'),
    );
  }
  list.push(ev(5, 8, 'Día de la Inmaculada Concepción de María'));
  list.push(ev(2, 3, 'Viaje a Córdoba', undefined, undefined, { end_date: addDays(monday, 6), end_at: zonedToUtc(addDays(monday, 6), '00:00', TZ).toISOString() }));
  return list;
}
