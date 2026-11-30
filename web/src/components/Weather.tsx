import { useEffect, useState } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Droplets, Moon, Sun, Sunrise, Sunset, Thermometer, Umbrella, Wind, type LucideIcon } from 'lucide-react';
import { api } from '../lib/api';
import { idbGet, idbSet } from '../lib/idb';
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
  current: { temperature: 24, apparent: 25, code: 2, isDay: true, humidity: 58, wind: 14, precipitation: 0 },
  hourly: Array.from({ length: 24 }, (_, i) => ({ time: `${String((new Date().getHours() + i) % 24).padStart(2, '0')}:00`, temp: 24 + Math.round(3 * Math.sin(i / 4)), precip: [0, 0, 5, 10, 20, 40, 60, 30][i % 8], code: [2, 2, 3, 3, 61, 61, 3, 1][i % 8], isDay: (new Date().getHours() + i) % 24 > 6 && (new Date().getHours() + i) % 24 < 20 })),
  daily: Array.from({ length: 7 }, (_, i) => ({
    date: new Date(Date.now() + i * 864e5).toISOString().slice(0, 10), code: [2, 0, 61, 3, 0, 1, 80][i], max: [28, 30, 22, 24, 27, 29, 26][i], min: [17, 18, 15, 14, 16, 18, 17][i],
    precip: [10, 0, 80, 20, 0, 5, 60][i], sunrise: '05:38', sunset: '20:02', uv: 9,
  })),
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
    // Sin conexión se muestra el último pronóstico guardado en el dispositivo.
    if (!cached) idbGet<Weather>('weather').then((d) => alive && d && !cached && setW(d));
    const load = () =>
      api<Weather>('/api/weather')
        .then((d) => {
          if (!alive || d.unavailable) return;
          cached = d;
          setW(d);
          idbSet('weather', d);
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
            {(today.precip ?? 0) >= 30 && <span className="text-[#3b82c4]"> · 💧{today.precip}%</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function Detail({ Icon, label, value }: { Icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface-2 px-3 py-2.5">
      <Icon size={24} className="shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 leading-tight">
        <div className="text-sm font-semibold text-ink-2">{label}</div>
        <div className="tabular text-lg font-extrabold">{value}</div>
      </div>
    </div>
  );
}

export function WeatherForecast({ w }: { w: Weather }) {
  if (!w.daily || !w.current) return null;
  const { label } = weatherInfo(w.current.code, w.current.isDay);
  const today = w.daily[0];
  const days = w.daily.slice(1, 7);
  const lo = Math.min(...w.daily.map((d) => d.min));
  const hi = Math.max(...w.daily.map((d) => d.max));
  const span = Math.max(1, hi - lo);
  const rainSoon = (w.hourly ?? []).slice(0, 12).find((h) => h.precip >= 50);
  return (
    <div className="space-y-5 pb-2">
      <div className="flex items-center gap-4">
        <WeatherNow w={w} />
        <div className="text-lg">
          <div className="text-xl font-extrabold">{label}</div>
          <div className="text-ink-2">
            Hoy {Math.round(today.max)}° / {Math.round(today.min)}°{rainSoon ? ` · lluvia probable a las ${rainSoon.time}` : ''}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Detail Icon={Thermometer} label="Sensación térmica" value={`${Math.round(w.current.apparent)}°`} />
        <Detail Icon={Umbrella} label="Probabilidad de lluvia" value={`${today.precip ?? 0}%`} />
        {w.current.humidity !== undefined && <Detail Icon={Droplets} label="Humedad" value={`${Math.round(w.current.humidity)}%`} />}
        {w.current.wind !== undefined && <Detail Icon={Wind} label="Viento" value={`${Math.round(w.current.wind)} km/h`} />}
        {today.sunrise && <Detail Icon={Sunrise} label="Amanecer" value={today.sunrise} />}
        {today.sunset && <Detail Icon={Sunset} label="Atardecer" value={today.sunset} />}
      </div>
      {w.hourly && w.hourly.length > 0 && (
        <div>
          <h3 className="mb-2 text-lg font-extrabold">Próximas horas</h3>
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
            {w.hourly.slice(0, 16).map((h, i) => {
              const { Icon } = weatherInfo(h.code, h.isDay);
              return (
                <div key={i} className="w-16 shrink-0 rounded-2xl bg-surface-2 py-2 text-center">
                  <div className="tabular text-sm font-bold text-ink-2">{i === 0 ? 'Ahora' : h.time}</div>
                  <Icon className="mx-auto my-1 text-accent" size={24} aria-hidden />
                  <div className="tabular text-lg font-extrabold">{Math.round(h.temp)}°</div>
                  <div className={`tabular text-xs font-bold ${h.precip >= 40 ? 'text-[#3b82c4]' : 'text-ink-3'}`}>💧{h.precip ?? 0}%</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div>
        <h3 className="mb-2 text-lg font-extrabold">Próximos días</h3>
        <div className="space-y-1">
          {days.map((d, i) => {
            const { Icon, label: l } = weatherInfo(d.code);
            return (
              <div key={i} className="flex min-h-12 items-center gap-3 rounded-2xl bg-surface-2 px-3" title={l}>
                <span className="w-12 shrink-0 text-base font-bold">{d.date ? fmtWeekdayShort(d.date) : ''}</span>
                <Icon className="shrink-0 text-accent" size={26} aria-hidden />
                <span className={`tabular w-14 shrink-0 text-sm font-bold ${(d.precip ?? 0) >= 40 ? 'text-[#3b82c4]' : 'text-ink-3'}`}>💧{d.precip ?? 0}%</span>
                <span className="tabular w-9 shrink-0 text-right text-base font-semibold text-ink-2">{Math.round(d.min)}°</span>
                <span className="relative h-2 min-w-12 flex-1 rounded-full bg-line" aria-hidden>
                  <span
                    className="absolute inset-y-0 rounded-full bg-gradient-to-r from-[#6aaef0] to-accent"
                    style={{ left: `${((d.min - lo) / span) * 100}%`, right: `${100 - ((d.max - lo) / span) * 100}%` }}
                  />
                </span>
                <span className="tabular w-9 shrink-0 text-base font-extrabold">{Math.round(d.max)}°</span>
              </div>
            );
          })}
        </div>
      </div>
      {w.fetchedAt && <p className="text-sm text-ink-3">Datos de Open-Meteo, actualizados cada 20 minutos.</p>}
    </div>
  );
}
