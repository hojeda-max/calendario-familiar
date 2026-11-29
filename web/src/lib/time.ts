// Manejo de fechas en la zona horaria del hogar, sin dependencias.
// Los "días" se representan como texto 'YYYY-MM-DD' para evitar errores de zona horaria.

const partsFmt = new Map<string, Intl.DateTimeFormat>();
function pf(tz: string) {
  let f = partsFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    partsFmt.set(tz, f);
  }
  return f;
}
function parts(d: Date, tz: string) {
  const o: Record<string, string> = {};
  for (const p of pf(tz).formatToParts(d)) o[p.type] = p.value;
  return o;
}

export function tzOffsetMinutes(date: Date, tz: string) {
  const p = parts(date, tz);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

export function zonedToUtc(ds: string, time: string, tz: string): Date {
  const [y, m, d] = ds.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = tzOffsetMinutes(new Date(guess), tz);
  let t = guess - off * 60000;
  const off2 = tzOffsetMinutes(new Date(t), tz);
  if (off2 !== off) t = guess - off2 * 60000;
  return new Date(t);
}

export function localDate(d: Date, tz: string) {
  const p = parts(d, tz);
  return `${p.year}-${p.month}-${p.day}`;
}
export function localTime(d: Date, tz: string) {
  const p = parts(d, tz);
  return `${p.hour}:${p.minute}`;
}
export function minutesOfDay(d: Date, tz: string) {
  const p = parts(d, tz);
  return +p.hour * 60 + +p.minute;
}

const utc = (ds: string) => {
  const [y, m, d] = ds.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const iso = (d: Date) => d.toISOString().slice(0, 10);

export const addDays = (ds: string, n: number) => {
  const d = utc(ds);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
export const addMonths = (ds: string, n: number) => {
  const d = utc(ds);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return iso(d);
};
/** 0 = lunes … 6 = domingo */
export const weekdayMon = (ds: string) => (utc(ds).getUTCDay() + 6) % 7;
export const startOfWeek = (ds: string) => addDays(ds, -weekdayMon(ds));
export const startOfMonth = (ds: string) => ds.slice(0, 8) + '01';
export const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 864e5);
export const range = (start: string, n: number) => Array.from({ length: n }, (_, i) => addDays(start, i));

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function f(opts: Intl.DateTimeFormatOptions) {
  const k = JSON.stringify(opts);
  let x = fmtCache.get(k);
  if (!x) {
    x = new Intl.DateTimeFormat('es-AR', { ...opts, timeZone: 'UTC' });
    fmtCache.set(k, x);
  }
  return x;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const fmtWeekdayShort = (ds: string) => cap(f({ weekday: 'short' }).format(utc(ds)).replace('.', ''));
export const fmtWeekdayLong = (ds: string) => cap(f({ weekday: 'long' }).format(utc(ds)));
export const fmtDayNum = (ds: string) => String(utc(ds).getUTCDate());
export const fmtMonthYear = (ds: string) => cap(f({ month: 'long', year: 'numeric' }).format(utc(ds)));
export const fmtMonthShort = (ds: string) => f({ month: 'short' }).format(utc(ds)).replace('.', '');
export const fmtLongDate = (ds: string) => cap(f({ weekday: 'long', day: 'numeric', month: 'long' }).format(utc(ds)));
export const fmtFullDate = (ds: string) => cap(f({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(utc(ds)));
export const fmtDayMonth = (ds: string) => f({ day: 'numeric', month: 'long' }).format(utc(ds));

export function fmtRangeTitle(start: string, end: string) {
  // end inclusive
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  if (sameMonth) return `${fmtDayNum(start)} – ${fmtDayNum(end)} de ${f({ month: 'long' }).format(utc(start))} ${start.slice(0, 4)}`;
  if (sameYear) return `${fmtDayNum(start)} ${fmtMonthShort(start)} – ${fmtDayNum(end)} ${fmtMonthShort(end)} ${start.slice(0, 4)}`;
  return `${fmtDayNum(start)} ${fmtMonthShort(start)} ${start.slice(0, 4)} – ${fmtDayNum(end)} ${fmtMonthShort(end)} ${end.slice(0, 4)}`;
}

export const pad = (n: number) => String(n).padStart(2, '0');
export const hhmm = (min: number) => `${pad(Math.floor(min / 60) % 24)}:${pad(min % 60)}`;
export const parseHHMM = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
};
export const fmtShortDate = (ds: string) => `${fmtWeekdayShort(ds)} ${fmtDayNum(ds)} ${fmtMonthShort(ds)}`;
