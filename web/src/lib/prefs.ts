// Preferencias de visualización de ESTE dispositivo (se guardan en el navegador).
import { useSyncExternalStore } from 'react';

export type ViewName = 'week' | 'month' | 'day' | 'agenda' | 'members';
export type ThemePref = 'auto' | 'light' | 'dark' | 'system';

export interface Prefs {
  view: ViewName;
  hiddenCalendars: number[];
  hiddenMembers: number[];
  theme: ThemePref;
  textScale: 1 | 1.1 | 1.2;
  dayViewStart: number; // hora a la que se desplaza la vista diaria
  returnToTodayMin: number; // minutos de inactividad para volver a hoy (0 = nunca)
  tasksLayout: 'columns' | 'list';
  shoppingList: string | null; // última lista de compras abierta
}

const KEY = 'cf-prefs-v1';
const isPhone = () => window.matchMedia('(max-width: 640px)').matches;
const defaults = (): Prefs => ({
  view: isPhone() ? 'agenda' : 'week',
  hiddenCalendars: [],
  hiddenMembers: [],
  theme: 'auto',
  textScale: 1,
  dayViewStart: 7,
  returnToTodayMin: 5,
  tasksLayout: isPhone() ? 'list' : 'columns',
  shoppingList: null,
});

let prefs: Prefs = (() => {
  try {
    return { ...defaults(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return defaults();
  }
})();
const ls = new Set<() => void>();

export function setPrefs(patch: Partial<Prefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* sin almacenamiento: la preferencia dura hasta recargar */
  }
  ls.forEach((l) => l());
}
export const getPrefs = () => prefs;
export function usePrefs() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => prefs,
  );
}
