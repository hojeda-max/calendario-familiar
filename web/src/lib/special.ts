import type { SpecialDate, SpecialKind } from './types';
import { daysBetween } from './time';

export const KINDS: { id: SpecialKind; label: string; emoji: string; yearly: boolean }[] = [
  { id: 'birthday', label: 'Cumpleaños', emoji: '🎂', yearly: true },
  { id: 'anniversary', label: 'Aniversario', emoji: '💞', yearly: true },
  { id: 'trip', label: 'Viaje', emoji: '✈️', yearly: false },
  { id: 'vacation', label: 'Vacaciones', emoji: '🏖️', yearly: false },
  { id: 'holiday', label: 'Feriado', emoji: '🎉', yearly: false },
  { id: 'event', label: 'Evento', emoji: '⭐', yearly: false },
  { id: 'other', label: 'Otro', emoji: '📌', yearly: false },
];
export const kindInfo = (k: SpecialKind) => KINDS.find((x) => x.id === k) ?? KINDS[KINDS.length - 1];

function sameDayInYear(ds: string, year: number) {
  const [, m, d] = ds.split('-').map(Number);
  // 29 de febrero en años no bisiestos → 28 de febrero.
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${year}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export interface Occurrence {
  item: SpecialDate;
  start: string;
  end: string; // inclusivo
  days: number; // días hasta el inicio (0 = hoy, negativo = en curso)
  ongoing: boolean;
  past: boolean;
  age: number | null; // años que cumple (cumpleaños) o que se celebran (aniversario)
}

export function nextOccurrence(item: SpecialDate, today: string): Occurrence {
  const len = item.end_date ? daysBetween(item.date, item.end_date) : 0;
  let start = item.date;
  if (item.yearly) {
    const y = Number(today.slice(0, 4));
    start = sameDayInYear(item.date, y);
    const endThisYear = addDaysStr(start, len);
    if (endThisYear < today) start = sameDayInYear(item.date, y + 1);
  }
  const end = addDaysStr(start, len);
  const days = daysBetween(today, start);
  const baseYear = Number(item.date.slice(0, 4));
  const age = item.yearly && (item.kind === 'birthday' || item.kind === 'anniversary') && baseYear > 1900 && baseYear < Number(start.slice(0, 4))
    ? Number(start.slice(0, 4)) - baseYear
    : null;
  return { item, start, end, days, ongoing: days <= 0 && end >= today, past: end < today, age };
}

function addDaysStr(ds: string, n: number) {
  const [y, m, d] = ds.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function countdownText(o: Pick<Occurrence, 'days' | 'ongoing' | 'past'>) {
  if (o.past) return 'Ya pasó';
  if (o.days === 0) return '¡Hoy!';
  if (o.ongoing) return 'En curso';
  if (o.days === 1) return 'Mañana';
  return `${o.days} días`;
}

export function upcoming(items: SpecialDate[], today: string, onlyCountdown = false) {
  return items
    .filter((i) => !onlyCountdown || i.countdown)
    .map((i) => nextOccurrence(i, today))
    .filter((o) => !o.past)
    .sort((a, b) => a.days - b.days || a.item.title.localeCompare(b.item.title));
}

/** Apariciones de una fecha especial que tocan el rango [from, to) (días YYYY-MM-DD). */
export function occurrencesInRange(item: SpecialDate, from: string, to: string): Omit<Occurrence, 'days' | 'ongoing' | 'past'>[] {
  const len = item.end_date ? Math.max(0, daysBetween(item.date, item.end_date)) : 0;
  const starts: string[] = [];
  if (item.yearly) {
    const y0 = Number(from.slice(0, 4)) - 1;
    const y1 = Number(to.slice(0, 4));
    for (let y = y0; y <= y1; y++) if (y >= Number(item.date.slice(0, 4))) starts.push(sameDayInYear(item.date, y));
  } else starts.push(item.date);
  const baseYear = Number(item.date.slice(0, 4));
  return starts
    .map((start) => ({ start, end: addDaysStr(start, len) }))
    .filter((o) => o.end >= from && o.start < to)
    .map((o) => {
      const y = Number(o.start.slice(0, 4));
      const age = item.yearly && (item.kind === 'birthday' || item.kind === 'anniversary') && baseYear > 1900 && baseYear < y ? y - baseYear : null;
      return { item, start: o.start, end: o.end, age };
    });
}
