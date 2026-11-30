// Rutinas infantiles: helpers de fechas, plantillas y estado del día.
import type { Routine, RoutinePeriod, RoutineStep, RoutinesData } from './types';
import { weekdayMon } from './time';

export const PERIODS: { id: RoutinePeriod; label: string; emoji: string }[] = [
  { id: 'morning', label: 'Mañana', emoji: '☀️' },
  { id: 'afternoon', label: 'Tarde', emoji: '🌤️' },
  { id: 'night', label: 'Noche', emoji: '🌙' },
  { id: 'any', label: 'Todo el día', emoji: '⭐' },
];
export const periodInfo = (p: RoutinePeriod) => PERIODS.find((x) => x.id === p) ?? PERIODS[3];
export const DAY_LETTERS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
export const DAY_NAMES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/** Momento del día según la hora (minutos desde medianoche). */
export function periodAt(min: number): RoutinePeriod {
  if (min < 12 * 60) return 'morning';
  if (min < 18 * 60) return 'afternoon';
  return 'night';
}

/** ISO: 1 = lunes … 7 = domingo. */
export const isoDay = (ds: string) => weekdayMon(ds) + 1;
export const routineOnDay = (r: Routine, ds: string) => r.active && r.days.includes(isoDay(ds));

export function stepsOf(data: RoutinesData, routineId: string): RoutineStep[] {
  return data.steps.filter((s) => s.routine_id === routineId).sort((a, b) => a.sort - b.sort);
}
export function doneSet(data: RoutinesData, day: string) {
  return new Set(data.checks.filter((c) => c.day === day).map((c) => c.step_id));
}
export function progressOf(data: RoutinesData, r: Routine, day: string) {
  const steps = stepsOf(data, r.id);
  const done = doneSet(data, day);
  const n = steps.filter((s) => done.has(s.id)).length;
  return { done: n, total: steps.length, complete: steps.length > 0 && n === steps.length };
}
export function balanceOf(data: RoutinesData | undefined, memberId: number) {
  const s = data?.stars.find((x) => x.member_id === memberId);
  return { balance: s?.balance ?? 0, week: s?.week ?? 0 };
}

export const STEP_ICONS = [
  '⏰', '🛏️', '🚽', '🧼', '🦷', '🪥', '🚿', '🛁', '👕', '👟', '🧦', '💇', '🥣', '🥛', '🍎', '🍽️', '💊', '🎒', '📚', '✏️',
  '🎨', '🎹', '⚽', '🧸', '🧺', '🐶', '🪴', '🙏', '🤗', '📖', '🌙', '😴', '🩲', '🧴', '💧', '🥦', '🎵', '🧩', '🚗', '⭐',
];
export const ROUTINE_ICONS = ['☀️', '🌤️', '🌙', '🏫', '🛁', '🎒', '🍽️', '🧸', '⭐', '🌈', '🦄', '🚀'];
export const REWARD_ICONS = ['🍦', '🍫', '🎈', '🧸', '🎨', '📺', '🎮', '🛝', '🍿', '🎬', '📚', '🏊', '🎁', '🦄', '🧁', '🍕', '🚲', '🏕️', '💅', '⚽'];

export const TEMPLATES: { title: string; icon: string; period: RoutinePeriod; days: number[]; steps: { title: string; icon: string }[] }[] = [
  {
    title: 'Rutina de la mañana', icon: '☀️', period: 'morning', days: [1, 2, 3, 4, 5],
    steps: [
      { title: 'Levantarse', icon: '⏰' },
      { title: 'Ir al baño', icon: '🚽' },
      { title: 'Desayunar', icon: '🥣' },
      { title: 'Lavarse los dientes', icon: '🪥' },
      { title: 'Vestirse', icon: '👕' },
      { title: 'Peinarse', icon: '💇' },
      { title: 'Preparar la mochila', icon: '🎒' },
    ],
  },
  {
    title: 'Mañana de fin de semana', icon: '🌈', period: 'morning', days: [6, 7],
    steps: [
      { title: 'Levantarse', icon: '⏰' },
      { title: 'Desayunar', icon: '🥣' },
      { title: 'Lavarse los dientes', icon: '🪥' },
      { title: 'Vestirse', icon: '👕' },
      { title: 'Tender la cama', icon: '🛏️' },
    ],
  },
  {
    title: 'Rutina de la tarde', icon: '🌤️', period: 'afternoon', days: [1, 2, 3, 4, 5],
    steps: [
      { title: 'Lavarse las manos', icon: '🧼' },
      { title: 'Merendar', icon: '🥛' },
      { title: 'Tarea del colegio', icon: '✏️' },
      { title: 'Ordenar los juguetes', icon: '🧸' },
    ],
  },
  {
    title: 'Rutina de la noche', icon: '🌙', period: 'night', days: [1, 2, 3, 4, 5, 6, 7],
    steps: [
      { title: 'Ordenar los juguetes', icon: '🧸' },
      { title: 'Bañarse', icon: '🛁' },
      { title: 'Ponerse el pijama', icon: '🩲' },
      { title: 'Cenar', icon: '🍽️' },
      { title: 'Lavarse los dientes', icon: '🪥' },
      { title: 'Leer un cuento', icon: '📖' },
      { title: 'A dormir', icon: '😴' },
    ],
  },
];

export const REWARD_TEMPLATES = [
  { title: 'Elegir el postre', icon: '🍦', cost: 10 },
  { title: 'Una peli en familia', icon: '🎬', cost: 20 },
  { title: 'Ir a la plaza', icon: '🛝', cost: 15 },
  { title: 'Un juguete chiquito', icon: '🧸', cost: 50 },
];
