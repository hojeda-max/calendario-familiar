// Preferencias de visualización de ESTE dispositivo. Se guardan en el navegador y, las de pantalla,
// también en el servidor (perfil del dispositivo) para que un administrador pueda cambiarlas a distancia.
import { useSyncExternalStore } from 'react';

export type ViewName = 'week' | 'month' | 'day' | 'agenda' | 'members';
export type ThemePref = 'auto' | 'light' | 'dark' | 'system';
export type DisplayMode = 'calendar' | 'frameIdle' | 'frame';
export type NightBehavior = 'dark' | 'dim' | 'clock' | 'black';

export interface DisplayProfile {
  view: ViewName;
  theme: ThemePref;
  textScale: 1 | 1.1 | 1.2;
  returnToTodayMin: number; // minutos de inactividad para volver a hoy (0 = nunca)
  mode: DisplayMode; // calendario permanente, fotos tras inactividad o marco de fotos permanente
  frameIdleMin: number;
  night: NightBehavior; // qué hace la pantalla en el horario nocturno
  nightDim: number; // 0 a 0.9: cuánto se oscurece con "atenuar"
  nightPhotos: boolean; // seguir mostrando fotos de noche
  keepAwake: boolean; // pedir al navegador que no apague la pantalla
  autoFullscreen: boolean;
  hideCursor: boolean;
  kiosk: boolean; // tablet fija: sin enlaces externos ni menú contextual
  brightnessDay: number | null; // 0-255, solo con Fully Kiosk
  brightnessNight: number | null;
  dayStart: string | null; // horario propio (null = el del hogar)
  nightStart: string | null;
}

export interface Prefs extends DisplayProfile {
  hiddenCalendars: number[];
  hiddenMembers: number[];
  dayViewStart: number; // hora a la que se desplaza la vista diaria
  tasksLayout: 'columns' | 'list';
  shoppingList: string | null; // última lista de compras abierta
}

export const DISPLAY_KEYS: (keyof DisplayProfile)[] = [
  'view', 'theme', 'textScale', 'returnToTodayMin', 'mode', 'frameIdleMin', 'night', 'nightDim', 'nightPhotos',
  'keepAwake', 'autoFullscreen', 'hideCursor', 'kiosk', 'brightnessDay', 'brightnessNight', 'dayStart', 'nightStart',
];

const KEY = 'cf-prefs-v1';
const isPhone = () => window.matchMedia('(max-width: 640px)').matches;
export const defaultDisplay = (): DisplayProfile => ({
  view: isPhone() ? 'agenda' : 'week',
  theme: 'auto',
  textScale: 1,
  returnToTodayMin: 5,
  mode: 'calendar',
  frameIdleMin: 10,
  night: 'dark',
  nightDim: 0.5,
  nightPhotos: false,
  keepAwake: false,
  autoFullscreen: false,
  hideCursor: false,
  kiosk: false,
  brightnessDay: null,
  brightnessNight: null,
  dayStart: null,
  nightStart: null,
});
/** Valores pensados para la tablet fija del hogar (se aplican la primera vez que se vincula). */
export const homeDeviceDisplay = (): Partial<DisplayProfile> => ({
  mode: 'frameIdle',
  frameIdleMin: 10,
  night: 'clock',
  keepAwake: true,
  kiosk: true,
});
const defaults = (): Prefs => ({
  ...defaultDisplay(),
  hiddenCalendars: [],
  hiddenMembers: [],
  dayViewStart: 7,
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
let displayHook: ((changed: Partial<DisplayProfile>) => void) | null = null;
/** Lo usa display.ts para enviar al servidor los cambios del perfil de pantalla. */
export function onDisplayChange(fn: (changed: Partial<DisplayProfile>) => void) {
  displayHook = fn;
}

export function setPrefs(patch: Partial<Prefs>, opts: { fromServer?: boolean } = {}) {
  const changed: Partial<DisplayProfile> = {};
  for (const k of DISPLAY_KEYS) {
    if (k in patch && patch[k] !== prefs[k]) (changed as Record<string, unknown>)[k] = patch[k];
  }
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* sin almacenamiento: la preferencia dura hasta recargar */
  }
  ls.forEach((l) => l());
  if (!opts.fromServer && Object.keys(changed).length) displayHook?.(changed);
}
export const getPrefs = () => prefs;
export const pickDisplay = (p: Partial<DisplayProfile>): Partial<DisplayProfile> => {
  const out: Partial<DisplayProfile> = {};
  for (const k of DISPLAY_KEYS) if (k in p) (out as Record<string, unknown>)[k] = p[k];
  return out;
};
export function usePrefs() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => prefs,
  );
}
