// Lo que la app puede controlar del dispositivo, y el puente con Fully Kiosk Browser.
// Una página web no maneja el hardware: el brillo, apagar la pantalla o detectar movimiento solo
// funcionan dentro de Fully Kiosk con su "JavaScript Interface" activada (licencia Plus).

interface FullyApi {
  setScreenBrightness?: (v: number) => void;
  turnScreenOn?: () => void;
  turnScreenOff?: (keepAlive?: boolean) => void;
  getBatteryLevel?: () => number;
  isPlugged?: () => boolean;
  getDeviceName?: () => string;
  bind?: (event: string, code: string) => void;
}
declare global {
  interface Window {
    fully?: FullyApi;
    __cfMotion?: () => void;
  }
}

const fully = (): FullyApi | null => (typeof window.fully === 'object' && window.fully ? window.fully : null);
export const hasFully = () => fully() !== null;

function tryFully<T>(fn: (f: FullyApi) => T): T | null {
  const f = fully();
  if (!f) return null;
  try {
    return fn(f);
  } catch {
    return null;
  }
}

let lastBrightness: number | null = null;
export function setBrightness(v: number | null) {
  if (v == null || v === lastBrightness) return;
  if (tryFully((f) => f.setScreenBrightness?.(v)) !== null) lastBrightness = v;
}
let screenOff = false;
export function setScreenPower(on: boolean) {
  if (on === !screenOff) return;
  const ok = tryFully((f) => (on ? f.turnScreenOn?.() : f.turnScreenOff?.(true)));
  if (ok !== null) screenOff = !on;
}
export const canTurnScreenOff = () => !!fully()?.turnScreenOff;

/** Movimiento frente a la cámara (Fully Kiosk, "Motion Detection"). */
export function onMotion(fn: () => void) {
  window.__cfMotion = fn;
  tryFully((f) => f.bind?.('onMotion', 'window.__cfMotion && window.__cfMotion()'));
}

export async function battery(): Promise<{ level: number | null; plugged: boolean | null }> {
  const f = fully();
  if (f?.getBatteryLevel) {
    return { level: tryFully((x) => Math.round(x.getBatteryLevel!())), plugged: tryFully((x) => !!x.isPlugged?.()) };
  }
  try {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
    if (nav.getBattery) {
      const b = await nav.getBattery();
      return { level: Math.round(b.level * 100), plugged: b.charging };
    }
  } catch {
    /* sin datos */
  }
  return { level: null, plugged: null };
}

// ---- Pantalla siempre encendida (Screen Wake Lock: Chrome/Android, Safari 16.4+) ----
let sentinel: { release: () => Promise<void>; released?: boolean } | null = null;
let wantAwake = false;
export async function keepScreenAwake(on: boolean) {
  wantAwake = on;
  const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<typeof sentinel> } }).wakeLock;
  if (!wl) return;
  if (on && (!sentinel || sentinel.released) && document.visibilityState === 'visible') {
    try {
      sentinel = await wl.request('screen');
    } catch {
      sentinel = null;
    }
  } else if (!on && sentinel) {
    await sentinel.release().catch(() => {});
    sentinel = null;
  }
}
export const wakeLockActive = () => !!sentinel && !sentinel.released;
// El navegador suelta el bloqueo al ocultarse la página: se vuelve a pedir al volver.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wantAwake) keepScreenAwake(true);
});

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export async function enterFullscreen() {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  await document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}
