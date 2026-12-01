import { useState, type ReactNode } from 'react';
import { CalendarDays, CheckSquare, Home, Image, Settings, ShoppingCart, Sparkles, UtensilsCrossed, RefreshCw, WifiOff, AlertTriangle, CloudUpload, PartyPopper, Ellipsis, WandSparkles, Lock } from 'lucide-react';
import { lockNow, useLock } from '../lib/lock';
import { navigate, usePath } from '../lib/router';
import { forceSync, useStore } from '../lib/store';
import { useMedia, useMinute } from '../lib/hooks';
import { applyUpdate, useUpdateAvailable } from '../lib/pwa';
import { fmtLongDate, fmtShortDate, localDate, localTime } from '../lib/time';
import { Sheet } from './ui';
import { useWeather, WeatherForecast, WeatherNow } from './Weather';

export const NAV = [
  { path: '/', label: 'Inicio', Icon: Home },
  { path: '/calendario', label: 'Calendario', Icon: CalendarDays },
  { path: '/tareas', label: 'Tareas', Icon: CheckSquare, module: 'tasks' },
  { path: '/compras', label: 'Compras', Icon: ShoppingCart, module: 'shopping' },
  { path: '/menu', label: 'Menú', Icon: UtensilsCrossed, module: 'meals' },
  { path: '/fechas', label: 'Fechas', Icon: PartyPopper, module: 'special' },
  { path: '/rutinas', label: 'Rutinas', Icon: Sparkles, module: 'routines' },
  { path: '/fotos', label: 'Fotos', Icon: Image, module: 'photos' },
  { path: '/asistente', label: 'Asistente', Icon: WandSparkles, module: 'assistant' },
] as const;

function useNav() {
  const modules = useStore((s) => s.boot?.settings.modules);
  return NAV.filter((n) => !('module' in n) || modules?.[n.module as keyof typeof modules]);
}

function fmtWhen(d: Date, tz: string) {
  const sameDay = localDate(d, tz) === localDate(new Date(), tz);
  return sameDay ? localTime(d, tz) : `${d.toLocaleDateString('es-AR', { timeZone: tz, day: 'numeric', month: 'short' })} ${localTime(d, tz)}`;
}

function SyncIndicator() {
  const online = useStore((s) => s.online);
  const syncing = useStore((s) => s.syncing);
  const lastSyncedAt = useStore((s) => s.lastSyncedAt);
  const lastContactAt = useStore((s) => s.lastContactAt);
  const outbox = useStore((s) => s.outbox.length);
  const reauth = useStore((s) => s.needsReauth);
  const tz = useStore((s) => s.boot?.settings.timeZone ?? 'America/Argentina/Buenos_Aires');
  const ref = online ? lastSyncedAt ?? lastContactAt : lastContactAt;
  const when = ref ? fmtWhen(new Date(ref), tz) : '—';
  let Icon = RefreshCw;
  let color = 'text-ink-3';
  let text = `Sincronizado ${when}`;
  if (!online) {
    Icon = WifiOff;
    color = 'text-danger';
    text = `Sin conexión · datos de las ${when}`;
  } else if (reauth) {
    Icon = AlertTriangle;
    color = 'text-danger';
    text = 'Revisar cuenta de Google';
  } else if (outbox) {
    Icon = CloudUpload;
    color = 'text-accent';
    text = `${outbox} cambio${outbox > 1 ? 's' : ''} pendiente${outbox > 1 ? 's' : ''}`;
  }
  return (
    <button
      onClick={() => (reauth ? navigate('/configuracion/calendarios') : forceSync())}
      className={`flex min-h-12 items-center gap-2 rounded-full px-3 text-sm font-semibold ${color}`}
      title="Tocá para sincronizar ahora"
    >
      <Icon size={18} className={syncing ? 'animate-spin' : ''} aria-hidden />
      <span className="hidden lg:inline">{text}</span>
    </button>
  );
}

function Header() {
  const now = useMinute();
  const boot = useStore((s) => s.boot)!;
  const demo = useStore((s) => s.demo);
  const tz = boot.settings.timeZone;
  const weather = useWeather();
  const [wOpen, setWOpen] = useState(false);
  const compactWeather = useMedia('(max-width: 640px), (max-height: 560px)');
  const update = useUpdateAvailable();
  const lock = useLock();
  return (
    <header className="safe-top flex items-center gap-4 px-4 pb-1 pt-2 sm:px-6 sm:pt-3 short:gap-3 short:pb-0.5 short:pt-1">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-bold uppercase tracking-wider text-accent sm:text-base short:hidden">
          {boot.settings.householdName}
          {demo && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs normal-case tracking-normal">Modo demostración</span>}
        </div>
        <div className="hidden items-center gap-2 short:flex">
          <span className="truncate text-lg font-extrabold">{fmtShortDate(localDate(now, tz))}</span>
          {demo && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-bold text-accent">Demo</span>}
        </div>
        <div className="hidden truncate text-2xl font-extrabold sm:block short:!hidden">{fmtLongDate(localDate(now, tz))}</div>
        <div className="truncate text-lg font-extrabold sm:hidden short:!hidden">{fmtShortDate(localDate(now, tz))}</div>
      </div>
      <div className="tabular text-2xl font-extrabold tracking-tight sm:text-5xl short:!text-3xl" aria-label="Hora actual">
        {localTime(now, tz)}
      </div>
      <div className="flex items-center justify-end gap-0 sm:flex-1 sm:gap-3">
        {weather?.current && (
          <button onClick={() => setWOpen(true)} className="rounded-2xl px-2 py-1 active:bg-surface-2" aria-label="Ver pronóstico">
            <WeatherNow w={weather} compact={compactWeather} />
          </button>
        )}
        {update && (
          <button onClick={applyUpdate} className="min-h-10 whitespace-nowrap rounded-full bg-accent px-4 text-sm font-bold text-accent-ink active:scale-95">
            Actualizar app
          </button>
        )}
        <SyncIndicator />
        {lock.config.enabled && (
          <button onClick={lockNow} className="grid h-12 w-12 place-items-center rounded-full text-ink-2 active:bg-surface-2 short:h-10 short:w-10" aria-label="Bloquear ahora" title="Bloquear ahora">
            <Lock size={24} />
          </button>
        )}
        <button onClick={() => navigate('/configuracion')} className="grid h-12 w-12 place-items-center rounded-full text-ink-2 active:bg-surface-2 short:h-10 short:w-10" aria-label="Configuración">
          <Settings size={26} />
        </button>
      </div>
      <Sheet open={wOpen} onClose={() => setWOpen(false)} title={`Clima · ${boot.settings.weather.name}`}>
        {weather && <WeatherForecast w={weather} />}
      </Sheet>
    </header>
  );
}

function NavRail() {
  const path = usePath();
  const items = useNav();
  return (
    <nav className="no-scrollbar hidden w-24 shrink-0 flex-col items-center gap-1 overflow-y-auto py-2 sm:flex short:w-16 short:gap-0.5 short:py-1" aria-label="Módulos">
      {items.map(({ path: p, label, Icon }) => {
        const active = p === '/' ? path === '/' : path.startsWith(p);
        return (
          <button
            key={p}
            onClick={() => navigate(p)}
            aria-label={label}
            title={label}
            className={`flex w-20 shrink-0 flex-col items-center gap-1 rounded-2xl py-2.5 text-sm font-bold transition short:w-12 short:py-2 ${active ? 'bg-surface text-accent shadow-soft' : 'text-ink-2 active:bg-surface'}`}
          >
            <Icon size={28} strokeWidth={active ? 2.4 : 1.9} aria-hidden className="short:h-6 short:w-6" />
            <span className="short:hidden">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function BottomNav() {
  const path = usePath();
  const all = useNav();
  const [more, setMore] = useState(false);
  // En el celular entran cinco botones: si hay más módulos, el quinto es "Más".
  const items = all.length > 5 ? all.slice(0, 4) : all;
  const rest = all.length > 5 ? all.slice(4) : [];
  const restActive = rest.some((n) => path.startsWith(n.path));
  const btn = 'flex flex-1 flex-col items-center gap-0.5 py-2 text-xs font-bold';
  return (
    <nav className="safe-bottom flex shrink-0 border-t border-line bg-surface sm:hidden" aria-label="Módulos">
      {items.map(({ path: p, label, Icon }) => {
        const active = p === '/' ? path === '/' : path.startsWith(p);
        return (
          <button key={p} onClick={() => navigate(p)} className={`${btn} ${active ? 'text-accent' : 'text-ink-3'}`}>
            <Icon size={24} strokeWidth={active ? 2.4 : 1.9} aria-hidden />
            {label}
          </button>
        );
      })}
      {rest.length > 0 && (
        <button onClick={() => setMore(true)} className={`${btn} ${restActive ? 'text-accent' : 'text-ink-3'}`}>
          <Ellipsis size={24} aria-hidden />
          Más
        </button>
      )}
      <Sheet open={more} onClose={() => setMore(false)} title="Más">
        <div className="grid grid-cols-3 gap-2 pb-2">
          {rest.map(({ path: p, label, Icon }) => (
            <button
              key={p}
              onClick={() => {
                setMore(false);
                navigate(p);
              }}
              className={`flex flex-col items-center gap-1 rounded-2xl bg-surface-2 py-4 text-base font-bold ${path.startsWith(p) ? 'text-accent' : 'text-ink-2'}`}
            >
              <Icon size={30} aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </Sheet>
    </nav>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <Header />
      <div className="flex min-h-0 flex-1">
        <NavRail />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col pb-0 pr-0 sm:pb-3 sm:pr-3 short:overflow-y-auto short:pb-2">{children}</main>
      </div>
      <BottomNav />
    </div>
  );
}
