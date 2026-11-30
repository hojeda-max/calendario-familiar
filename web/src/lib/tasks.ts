import type { Repeat, Task } from './types';
import { addDays, addMonths, daysBetween, fmtShortDate, weekdayMon } from './time';

export const REPEAT_LABELS: Record<Repeat, string> = {
  none: 'No se repite',
  daily: 'Todos los días',
  weekdays: 'Días hábiles',
  weekly: 'Cada semana',
  biweekly: 'Cada 2 semanas',
  monthly: 'Cada mes',
};
export const PRIORITY_LABELS = ['Baja', 'Normal', 'Alta'] as const;
export const TASK_ICONS = ['🧹', '🧺', '🍽️', '🗑️', '🛏️', '🪴', '🐶', '🐱', '🛒', '🧽', '🚿', '👕', '🧸', '📚', '🎒', '🦷', '🚗', '💡', '🔧', '💊', '📬', '💳', '🍳', '⭐'];

function stepOnce(ds: string, r: Repeat) {
  switch (r) {
    case 'daily': return addDays(ds, 1);
    case 'weekdays': {
      let n = addDays(ds, 1);
      while (weekdayMon(n) >= 5) n = addDays(n, 1);
      return n;
    }
    case 'weekly': return addDays(ds, 7);
    case 'biweekly': return addDays(ds, 14);
    case 'monthly': return addMonths(ds, 1);
    default: return ds;
  }
}
/** Igual que en el servidor: la próxima fecha siempre es posterior a hoy. */
export function nextDue(due: string, r: Repeat, today: string) {
  let n = stepOnce(due, r);
  for (let i = 0; i < 1000 && n <= today; i++) n = stepOnce(n, r);
  return n;
}

export function dueLabel(due: string | null, today: string): { text: string; tone: 'late' | 'today' | 'soon' | 'later' | 'none' } {
  if (!due) return { text: 'Sin fecha', tone: 'none' };
  const d = daysBetween(today, due);
  if (d < 0) return { text: d === -1 ? 'Venció ayer' : `Atrasada ${-d} días`, tone: 'late' };
  if (d === 0) return { text: 'Hoy', tone: 'today' };
  if (d === 1) return { text: 'Mañana', tone: 'soon' };
  if (d < 7) return { text: fmtShortDate(due).split(' ')[0], tone: 'soon' };
  return { text: fmtShortDate(due), tone: 'later' };
}

export type TaskGroup = 'late' | 'today' | 'week' | 'later' | 'nodate';
export const GROUP_LABELS: Record<TaskGroup, string> = {
  late: 'Atrasadas',
  today: 'Para hoy',
  week: 'Esta semana',
  later: 'Más adelante',
  nodate: 'Sin fecha',
};
export function taskGroup(t: Task, today: string): TaskGroup {
  if (!t.due_date) return 'nodate';
  const d = daysBetween(today, t.due_date);
  if (d < 0) return 'late';
  if (d === 0) return 'today';
  if (d < 7) return 'week';
  return 'later';
}
export const sortTasks = (a: Task, b: Task) =>
  (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || b.priority - a.priority || a.title.localeCompare(b.title);
