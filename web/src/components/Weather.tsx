import { useEffect, useState } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Moon, Sun, type LucideIcon } from 'lucide-react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import type { Weather } from '../lib/types';
import { fmtWeekdayShort } from '../lib/time';

// Códigos WMO de Open-Meteo.
export function weatherInfo(code: number, isDay = true): { Icon: LucideIcon; label: string } {
  if (code === 0) return { Icon: isDay ? Sun : Moon, label: 'Despejado' };
  if (code <= 2) return { Icon: isDay ? CloudSun : Cloud, label: 'Parcialmente nublado' };
  if (code === 3) return { Icon: Cloud, label: 'Nublado' };
  if (code === 45 || code === 48) return { Icon: CloudFog, label: 'Niebla' };
  if (code >= 51 && code <= 57) return { Icon: CloudDrizzle, label: 'Llovizna' };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { Icon: CloudRain, label: 'Lluvia' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { Icon: CloudSnow, label: 'Nieve' };
  if (code >= 95) return { Icon: CloudLightning, label: 'Tormenta' };
  return { Icon: Cloud, label: 'Nublado' };
}

let cached: Weather | null = null;
const DEMO: Weather = {
  current: { temperature: 24, apparent: 25, code: 2, isDay: true },
  daily: Array.from({ length: 6 }, (_, i) => ({ date: '', code: [2, 0, 61, 3, 0, 1][i], max: [28, 30, 22, 24, 27, 29][i], min: [17, 18, 15, 14, 16, 18][i], precip: [10, 0, 80, 20, 0, 5][i] })),
};

export function useWeather() {
  const demo = useStore((s) => s.demo);
  const enabled = useStore((s) => s.boot?.settings.showWeather ?? false);
  const loc = useStore((s) => s.boot?.settings.weather.name);
  const [w, setW] = useState<Weather | null>(demo ? DEMO : cached);
  useEffect(() => {
    if (demo) return setW(DEMO);
    if (!enabled) return;
    let alive = true;
    const load = () =>
      api<Weather>('/api/weather')
        .then((d) => {
          if (!alive || d.unavailable) return;
          cached = d;
          setW(d);
        })
        .catch(() => {});
    load();
    const t = window.setInterval(load, 20 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [demo, enabled, loc]);
  return enabled ? w : null;
}

export function WeatherNow({ w, compact = false }: { w: Weather; compact?: boolean }) {
  if (!w.current) return null;
  const { Icon, label } = weatherInfo(w.current.code, w.current.isDay);
  const today = w.daily?.[0];
  return (
    <div className={`flex items-center ${compact ? 'gap-1' : 'gap-3'}`} title={label}>
      <Icon size={compact ? 24 : 40} strokeWidth={1.8} className="text-accent" aria-hidden />
      <div className="leading-tight">
        <div className={`tabular font-extrabold ${compact ? 'text-xl' : 'text-3xl'}`}>{Math.round(w.current.temperature)}°</div>
        {!compact && today && (
          <div className="tabular text-sm font-semibold text-ink-2">
            {Math.round(today.max)}° / {Math.round(today.min)}°
          </div>
        )}
      </div>
    </div>
  );
}

export function WeatherForecast({ w }: { w: Weather }) {
  if (!w.daily || !w.current) return null;
  const { label } = weatherInfo(w.current.code, w.current.isDay);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <WeatherNow w={w} />
        <div className="text-lg">
          <div className="font-bold">{label}</div>
          <div className="text-ink-2">Sensación térmica {Math.round(w.current.apparent)}°</div>
          {w.daily[0] && <div className="text-ink-2">Probabilidad de lluvia {w.daily[0].precip ?? 0}%</div>}
        </div>
      </div>
      <div className="grid grid-cols-5 gap-2">
        {w.daily.slice(1, 6).map((d, i) => {
          const { Icon, label: l } = weatherInfo(d.code);
          return (
            <div key={i} className="rounded-2xl bg-surface-2 p-3 text-center" title={l}>
              <div className="text-sm font-bold text-ink-2">{d.date ? fmtWeekdayShort(d.date) : ''}</div>
              <Icon className="mx-auto my-1 text-accent" size={28} aria-hidden />
              <div className="tabular font-extrabold">{Math.round(d.max)}°</div>
              <div className="tabular text-sm text-ink-2">{Math.round(d.min)}°</div>
              <div className="tabular text-xs text-ink-3">💧{d.precip ?? 0}%</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
