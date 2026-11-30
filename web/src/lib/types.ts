export type Role = 'admin' | 'member' | 'device';
export interface Principal {
  sessionId: number;
  kind: 'user' | 'device';
  role: Role;
  userId: number | null;
  name: string;
  email: string | null;
}

export interface Settings {
  householdName: string;
  timeZone: string;
  weather: { name: string; latitude: number; longitude: number };
  syncIntervalSec: number;
  dayStart: string;
  nightStart: string;
  modules: { tasks: boolean; shopping: boolean; meals: boolean; routines: boolean; photos: boolean };
  showWeather: boolean;
}

export type ColorName = 'blue' | 'pink' | 'yellow' | 'green' | 'purple' | 'orange' | 'teal' | 'red' | 'gray';
export interface Member {
  id: number;
  name: string;
  color: ColorName;
  avatar: string | null;
  sort: number;
}

export interface Calendar {
  id: number;
  summary: string;
  google_color: string | null;
  access_role: string;
  is_primary: boolean;
  enabled: boolean;
  member_id: number | null;
  only_color: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  account_email: string;
}

export interface Account {
  id: number;
  email: string;
  status: 'ok' | 'reauth';
  last_error: string | null;
}

export interface Bootstrap {
  principal: Principal;
  settings: Settings;
  members: Member[];
  calendars: Calendar[];
  accounts: Account[];
  version: number;
  googleConfigured: boolean;
}

export interface CalEvent {
  id: number | string; // string para eventos pendientes creados sin conexión
  calendar_id: number;
  google_id: string;
  ical_uid: string | null;
  recurring_event_id: string | null;
  summary: string;
  description: string | null;
  location: string | null;
  all_day: boolean;
  start_at: string;
  end_at: string;
  start_date: string | null;
  end_date: string | null;
  original_start: string | null;
  etag: string | null;
  html_link: string | null;
  editable: boolean;
  reminders: { useDefault?: boolean; overrides?: { method: string; minutes: number }[] } | null;
  series_recurrence: string[] | null;
  pending?: 'create' | 'update' | 'delete';
}

/** Evento listo para mostrar: puede agrupar copias del mismo evento en varios calendarios. */
export interface ViewEvent extends CalEvent {
  memberIds: number[];
  calendarIds: number[];
  startDay: string;
  endDay: string; // inclusivo
  startMin: number; // minutos desde medianoche (en startDay)
  endMin: number; // minutos desde medianoche (en endDay)
}

export interface EventInput {
  clientId?: string;
  calendarId: number;
  summary: string;
  allDay: boolean;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  location: string;
  description: string;
  recurrence: 'none' | 'daily' | 'weekly' | 'weekdays' | 'monthly' | 'yearly' | 'keep';
  reminder: 'default' | 'none' | number;
}

export interface Weather {
  unavailable?: boolean;
  current?: { temperature: number; apparent: number; code: number; isDay: boolean };
  daily?: { date: string; code: number; max: number; min: number; precip: number }[];
  fetchedAt?: string;
}
