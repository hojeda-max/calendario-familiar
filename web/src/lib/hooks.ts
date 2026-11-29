import { useEffect, useState } from 'react';

/** Hora actual, actualizada al cambiar cada minuto (sin re-render cada segundo). */
export function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let t: number;
    const schedule = () => {
      const ms = 60_000 - (Date.now() % 60_000) + 50;
      t = window.setTimeout(() => {
        setNow(new Date());
        schedule();
      }, ms);
    };
    schedule();
    const vis = () => document.visibilityState === 'visible' && setNow(new Date());
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearTimeout(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  return now;
}

export function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const h = () => setM(mq.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, [q]);
  return m;
}

/** Ejecuta `fn` tras `minutes` sin interacción (toques, teclas). */
export function useIdle(minutes: number, fn: () => void) {
  useEffect(() => {
    if (!minutes) return;
    let t: number;
    const reset = () => {
      clearTimeout(t);
      t = window.setTimeout(fn, minutes * 60_000);
    };
    const evs = ['pointerdown', 'keydown', 'wheel'];
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(t);
      evs.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [minutes, fn]);
}
