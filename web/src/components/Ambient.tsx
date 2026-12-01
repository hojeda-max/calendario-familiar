// Pantallas "ambientales" de la tablet: marco de fotos, pantalla nocturna, capa de atenuación e identificación.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { useMinute } from '../lib/hooks';
import { usePrefs } from '../lib/prefs';
import { framePhotos, refreshDisplay, useDisplay } from '../lib/display';
import { photoUrl, usePhotos } from '../lib/photos';
import { buildViewEvents } from '../lib/viewmodel';
import { addDays, fmtLongDate, hhmm, localDate, localTime } from '../lib/time';
import type { Photo, ViewEvent } from '../lib/types';
import { useWeather, weatherInfo } from './Weather';

/** Próximos eventos de hoy (y el primero de mañana) para mostrar en el marco y de noche. */
function useUpcoming(now: Date) {
  const events = useStore((s) => s.events);
  const boot = useStore((s) => s.boot)!;
  const prefs = usePrefs();
  return useMemo(() => {
    const tz = boot.settings.timeZone;
    const today = localDate(now, tz);
    const tomorrow = addDays(today, 1);
    const nowMin = now.getTime();
    const all = buildViewEvents(events, boot, prefs.hiddenCalendars, prefs.hiddenMembers);
    const timed = (d: string) => all.filter((e) => !e.all_day && e.startDay === d).sort((a, b) => a.startMin - b.startMin);
    const next = timed(today).find((e) => Date.parse(e.end_at) > nowMin) ?? null;
    const firstTomorrow = timed(tomorrow)[0] ?? null;
    const countTomorrow = all.filter((e) => e.startDay <= tomorrow && e.endDay >= tomorrow).length;
    return { next, firstTomorrow, countTomorrow };
  }, [events, boot, prefs.hiddenCalendars, prefs.hiddenMembers, now]);
}

const eventLine = (e: ViewEvent) => `${hhmm(e.startMin)} · ${e.summary}`;

/** Corrimiento lento de unos píxeles para no marcar la pantalla (reloj fijo muchas horas). */
function useDrift(now: Date, amount = 24) {
  const m = Math.floor(now.getTime() / 60_000);
  return { transform: `translate(${Math.round(Math.sin(m / 7) * amount)}px, ${Math.round(Math.cos(m / 11) * amount)}px)` };
}

function shuffle<T>(a: T[]) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

interface Slide {
  photo: Photo;
  key: number;
}

/** Con `privacy` (pantalla de bloqueo) no muestra el próximo evento ni el texto de las fotos. */
export function PhotoFrame({ privacy = false }: { privacy?: boolean }) {
  const boot = useStore((s) => s.boot)!;
  const cfg = boot.settings.frame;
  const tz = boot.settings.timeZone;
  const data = usePhotos();
  const photos = useMemo(() => framePhotos(data, boot.settings), [data, boot.settings]);
  // Si cambia qué fotos entran (desde otro dispositivo), se rehace la cola para no mostrar las que se quitaron.
  const photosKey = useMemo(() => photos.map((p) => p.id).join(','), [photos]);
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const photosRef = useRef(photos);
  const now = useMinute();
  const weather = useWeather();
  const { next } = useUpcoming(now);
  const [slides, setSlides] = useState<Slide[]>([]);
  const queue = useRef<Photo[]>([]);
  const failures = useRef(0);
  const counter = useRef(0);

  // Orden: aleatorio sin repetir hasta mostrar todas, o por fecha.
  const nextPhoto = (): Photo | null => {
    const photos = photosRef.current;
    if (!photos.length) return null;
    if (!queue.current.length) {
      const sorted = [...photos].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      queue.current = cfg.order === 'random' ? shuffle(photos) : cfg.order === 'newest' ? sorted : sorted.reverse();
    }
    return queue.current.shift() ?? null;
  };

  useEffect(() => {
    photosRef.current = photos;
    queue.current = [];
    let alive = true;
    let timer: number;
    const advance = async () => {
      const p = nextPhoto();
      if (!p) return;
      const img = new Image();
      img.decoding = 'async';
      img.src = photoUrl(p, 'full');
      try {
        await img.decode(); // se espera a que esté lista para que la transición no muestre un hueco
        failures.current = 0;
        if (!alive) return;
        setSlides((s) => [...s.slice(-1), { photo: p, key: ++counter.current }]);
      } catch {
        failures.current++; // sin conexión y sin copia guardada: se prueba con otra
      }
      if (alive) timer = window.setTimeout(advance, failures.current ? Math.min(failures.current, 20) * 1500 : cfg.intervalSec * 1000);
    };
    advance();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photosKey, cfg.intervalSec, cfg.order]);

  useEffect(() => refreshDisplay(), [photos.length]);

  const last = slides[slides.length - 1];
  // El texto de la foto se toma de los datos actuales (pudo editarse mientras se mostraba).
  const cur = last && { ...last, photo: byId.get(last.photo.id) ?? last.photo };
  const today = localDate(now, tz);
  const w = weather?.current;
  const WIcon = w ? weatherInfo(w.code, w.isDay).Icon : null;
  const drift = useDrift(now, 10);
  const shadow = { textShadow: '0 2px 12px rgb(0 0 0 / .55), 0 1px 2px rgb(0 0 0 / .5)' };
  return (
    <div className="fixed inset-0 z-[60] cursor-none overflow-hidden bg-black text-white" role="presentation" aria-label="Marco de fotos. Tocá para volver.">
      {slides.map((s) => {
        const active = s === last;
        // Una foto vertical en pantalla horizontal (o al revés) se muestra completa, con fondo difuminado.
        const mismatch = s.photo.height > s.photo.width !== window.innerHeight > window.innerWidth;
        const fit = cfg.fit === 'contain' || mismatch ? 'contain' : 'cover';
        return (
          <div key={s.key} className={`absolute inset-0 ${cfg.transition === 'none' ? '' : 'frame-fade'}`} style={{ opacity: active ? 1 : 0 }}>
            {fit === 'contain' && <img src={photoUrl(s.photo, 'thumb')} alt="" className="frame-blur absolute inset-0 h-full w-full object-cover" />}
            <img
              src={photoUrl(s.photo, 'full')}
              alt={s.photo.caption}
              className={`absolute inset-0 h-full w-full ${fit === 'contain' ? 'object-contain' : 'object-cover'} ${cfg.transition === 'zoom' && active ? 'frame-zoom' : ''}`}
              style={cfg.transition === 'zoom' ? { animationDuration: `${cfg.intervalSec + 2}s` } : undefined}
            />
          </div>
        );
      })}
      {!cur && (
        <div className="absolute inset-0 grid place-items-center text-xl text-white/60">{photos.length ? 'Cargando fotos…' : 'No hay fotos para mostrar'}</div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/55 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-6 p-6 sm:p-10 short:!p-4" style={{ ...shadow, ...drift }}>
        <div className="min-w-0 flex-1">
          {cfg.showClock && (
            <>
              <div className="tabular text-6xl font-extrabold leading-none sm:text-8xl short:!text-5xl">{localTime(now, tz)}</div>
              <div className="mt-2 text-xl font-bold sm:text-3xl short:!text-lg">{fmtLongDate(today)}</div>
            </>
          )}
          {cfg.showNextEvent && !privacy && next && <div className="mt-3 truncate text-lg font-semibold text-white/90 sm:text-2xl">{eventLine(next)}</div>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2 text-right">
          {cfg.showWeather && w && WIcon && (
            <div className="flex items-center gap-2 text-3xl font-extrabold sm:text-5xl">
              <WIcon size={44} strokeWidth={1.8} aria-hidden />
              <span className="tabular">{Math.round(w.temperature)}°</span>
            </div>
          )}
          {cfg.showCaption && !privacy && cur?.photo.caption && <div className="max-w-[40vw] truncate text-base font-semibold text-white/85 sm:text-xl">{cur.photo.caption}</div>}
        </div>
      </div>
    </div>
  );
}

/** De noche: reloj grande y tenue (o pantalla negra), con lo primero de mañana. */
export function NightScreen() {
  const boot = useStore((s) => s.boot)!;
  const prefs = usePrefs();
  const { presence } = useDisplay();
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const { next, firstTomorrow, countTomorrow } = useUpcoming(now);
  const drift = useDrift(now, 40);
  const black = prefs.night === 'black' && !presence;
  const afterMidnight = localTime(now, tz) < '12:00';
  const upcoming = afterMidnight ? next : firstTomorrow;
  return (
    <div className="fixed inset-0 z-[60] grid cursor-none place-items-center bg-black" role="presentation" aria-label="Pantalla nocturna. Tocá para ver el calendario.">
      {!black && (
        <div className="text-center" style={{ ...drift, color: '#8a7f75' }}>
          <div className="tabular text-[22vmin] font-extrabold leading-none tracking-tight">{localTime(now, tz)}</div>
          <div className="mt-2 text-[4vmin] font-bold" style={{ color: '#6b625a' }}>{fmtLongDate(localDate(now, tz))}</div>
          {upcoming ? (
            <div className="mt-6 text-[3.2vmin] font-semibold" style={{ color: '#6b625a' }}>
              {afterMidnight ? 'Hoy' : 'Mañana'}: {eventLine(upcoming)}
              {!afterMidnight && countTomorrow > 1 && ` y ${countTomorrow - 1} más`}
            </div>
          ) : (
            !afterMidnight && <div className="mt-6 text-[3.2vmin] font-semibold" style={{ color: '#5a524b' }}>Mañana no hay eventos</div>
          )}
        </div>
      )}
    </div>
  );
}

/** Capa que oscurece la pantalla de noche ("Atenuar"). No bloquea los toques. */
export function DimLayer({ opacity }: { opacity: number }) {
  if (!opacity) return null;
  return <div className="pointer-events-none fixed inset-0 z-[70] bg-black transition-opacity duration-1000" style={{ opacity }} aria-hidden />;
}

export function IdentifyBanner({ name }: { name: string }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-[80] grid place-items-center bg-black/60">
      <div className="rounded-3xl bg-surface px-10 py-8 text-center shadow-2xl">
        <div className="text-xl font-bold text-ink-2">Este dispositivo es</div>
        <div className="mt-2 text-5xl font-extrabold text-accent">{name}</div>
      </div>
    </div>
  );
}

/** Monta lo necesario para el marco y la noche según el estado del controlador. */
export function DisplayLayer() {
  const d = useDisplay();
  const prefs = usePrefs();
  const photosOn = useStore((s) => s.boot?.settings.modules.photos ?? false);
  // La tablet que usa el marco mantiene la lista de fotos al día (y guardada para usarla sin conexión).
  const data = usePhotos(photosOn && (prefs.mode !== 'calendar' || prefs.nightPhotos || d.manual));
  useEffect(() => refreshDisplay(), [data]);
  usePrefetchPhotos(photosOn && prefs.mode !== 'calendar');
  return (
    <>
      {d.overlay === 'frame' && <PhotoFrame />}
      {d.overlay === 'night' && <NightScreen />}
      <DimLayer opacity={d.overlay === 'night' ? 0 : d.dim} />
      {d.identify && <IdentifyBanner name={d.identify} />}
    </>
  );
}

/** Guarda en el dispositivo (de a una, sin apuro) las fotos del marco, para mostrarlas sin conexión. */
function usePrefetchPhotos(enabled: boolean) {
  const boot = useStore((s) => s.boot)!;
  const demo = useStore((s) => s.demo);
  const data = usePhotos(enabled);
  const list = useMemo(() => framePhotos(data, boot.settings).slice(0, 150), [data, boot.settings]);
  useEffect(() => {
    if (!enabled || demo || !list.length || !('caches' in window)) return;
    let alive = true;
    (async () => {
      const cache = await caches.open('photos').catch(() => null);
      if (!cache) return;
      for (const p of list) {
        if (!alive || !navigator.onLine) return;
        for (const v of ['thumb', 'full'] as const) {
          const url = photoUrl(p, v);
          if (await cache.match(url)) continue;
          // Se guarda directo en la caché que usa el service worker (funciona aunque todavía no controle la página).
          await cache.add(url).catch(() => null);
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled, demo, list]);
}
