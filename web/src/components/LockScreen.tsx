// Pantalla de bloqueo del PIN opcional de este dispositivo. Tapa todo (también el marco, la pantalla nocturna
// y los avisos): solo muestra la hora, la fecha y, si se eligió, las fotos del marco, sin eventos ni textos.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Delete, Lock } from 'lucide-react';
import { useStore } from '../lib/store';
import { useLock, unlock } from '../lib/lock';
import { useMinute } from '../lib/hooks';
import { usePrefs } from '../lib/prefs';
import { framePhotos, isNightAt } from '../lib/display';
import { usePhotos } from '../lib/photos';
import { fmtLongDate, localDate, localTime } from '../lib/time';
import { PhotoFrame } from './Ambient';

/** Mientras está bloqueada, todo lo demás (la app y sus hojas) queda inerte: ni Tab ni Enter llegan abajo. */
function useInertBehind(locked: boolean) {
  useEffect(() => {
    if (!locked) return;
    const touched = new Set<HTMLElement>();
    const apply = () => {
      for (const el of Array.from(document.body.children) as HTMLElement[]) {
        if (el.querySelector(':scope > [data-testid="lock-screen"]') || el.dataset.testid === 'lock-screen' || el.tagName === 'SCRIPT') continue;
        if (!el.inert) {
          el.inert = true;
          touched.add(el);
        }
      }
    };
    apply();
    (document.activeElement as HTMLElement | null)?.blur?.();
    // Las hojas que se abran mientras tanto (por ejemplo, el resumen del día) también quedan inertes.
    const mo = new MutationObserver(apply);
    mo.observe(document.body, { childList: true });
    return () => {
      mo.disconnect();
      touched.forEach((el) => (el.inert = false));
    };
  }, [locked]);
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];

export function LockScreen() {
  const { locked, config } = useLock();
  useInertBehind(locked);
  if (!locked) return null;
  return createPortal(<Locked showPhotos={config.showPhotos} length={config.length} />, document.body);
}

function Locked({ showPhotos, length }: { showPhotos: boolean; length: number | null }) {
  const boot = useStore((s) => s.boot)!;
  const prefs = usePrefs();
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const photosOn = showPhotos && boot.settings.modules.photos;
  const data = usePhotos(photosOn);
  const hasPhotos = useMemo(() => photosOn && framePhotos(data, boot.settings).length > 0, [photosOn, data, boot.settings]);
  const night = isNightAt(now, boot.settings, prefs);
  const [pad, setPad] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(0);
  const hideTimer = useRef<number>(undefined);

  // El teclado se esconde solo si nadie lo toca durante un rato.
  const keepOpen = () => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      setPad(false);
      setPin('');
      setError(null);
    }, 30_000);
  };
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  const submit = async (value: string) => {
    if (busy || value.length < 4) return;
    setBusy(true);
    const err = await unlock(value);
    setBusy(false);
    if (err) {
      setError(err);
      setPin('');
      setShake((n) => n + 1);
      keepOpen();
    }
  };
  const press = (k: string) => {
    keepOpen();
    if (busy) return;
    if (k === 'del') return setPin((p) => p.slice(0, -1));
    if (k === 'ok') return submit(pin);
    setError(null);
    if (pin.length >= 8) return;
    const next = pin + k;
    setPin(next);
    if (length && next.length === length) void submit(next);
  };

  // Con teclado físico también se puede escribir.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pad) {
        setPad(true);
        keepOpen();
      }
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') press('ok');
      else if (e.key === 'Escape') setPad(false);
      // Ninguna tecla llega a la app de abajo (ni a los atajos de las hojas abiertas).
      if (e.key !== 'Tab') e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const open = () => {
    if (pad) return;
    setPad(true);
    keepOpen();
  };
  const dim = night && !pad;
  const dots = length ?? Math.max(4, pin.length);
  return (
    <div
      className="fixed inset-0 z-[100] select-none overflow-hidden bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label="App bloqueada"
      onClick={open}
      data-testid="lock-screen"
    >
      {hasPhotos ? <PhotoFrame privacy /> : <Clock tz={tz} now={now} dim={dim} hidden={pad} />}

      {!pad && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[70] flex justify-center pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <div className={`flex items-center gap-2 rounded-full bg-black/45 px-5 py-2.5 text-lg font-bold ${dim ? 'text-white/40' : 'text-white/85'}`}>
            <Lock size={20} aria-hidden /> Tocá para desbloquear
          </div>
        </div>
      )}

      {pad && (
        <div className="absolute inset-0 z-[70] grid place-items-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
          <div className="w-full max-w-sm text-center">
            <div className="mb-1 text-5xl font-extrabold tabular short:hidden">{localTime(now, tz)}</div>
            <div className="mb-5 flex items-center justify-center gap-2 text-xl font-bold text-white/85 short:mb-2">
              <Lock size={22} aria-hidden /> Ingresá el PIN
            </div>
            <div key={shake} className={`mb-3 flex justify-center gap-3 ${shake ? 'lock-shake' : ''}`} aria-live="polite" aria-label={`${pin.length} números ingresados`}>
              {Array.from({ length: dots }, (_, i) => (
                <span key={i} className={`h-4 w-4 rounded-full border-2 border-white/80 ${i < pin.length ? 'bg-white' : ''}`} />
              ))}
            </div>
            <div className="mb-3 min-h-7 text-lg font-semibold text-[#ff9b8a]" role="alert">{error}</div>
            <div className="mx-auto grid max-w-[18rem] grid-cols-3 gap-3 short:gap-2">
              {KEYS.map((k, i) =>
                k === '' ? (
                  length ? <span key={i} /> : (
                    <button key={i} onClick={() => press('ok')} disabled={pin.length < 4 || busy} className="h-16 rounded-full bg-white/90 text-lg font-extrabold text-black active:scale-95 disabled:opacity-30 short:h-12">
                      Entrar
                    </button>
                  )
                ) : k === 'del' ? (
                  <button key={i} onClick={() => press('del')} aria-label="Borrar" className="grid h-16 place-items-center rounded-full text-white/85 active:bg-white/15 short:h-12">
                    <Delete size={28} />
                  </button>
                ) : (
                  <button key={i} onClick={() => press(k)} className="h-16 rounded-full bg-white/15 text-3xl font-bold tabular active:scale-95 active:bg-white/30 short:h-12 short:text-2xl">
                    {k}
                  </button>
                ),
              )}
            </div>
            <button onClick={() => { setPad(false); setPin(''); setError(null); }} className="mt-4 min-h-12 px-4 text-lg font-bold text-white/70">
              Cancelar
            </button>
            <p className="mx-auto mt-2 max-w-xs text-sm text-white/50 short:hidden">
              ¿Te olvidaste el PIN? Un administrador puede quitarlo desde su celular, en Configuración → Usuarios y dispositivos.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function Clock({ tz, now, dim, hidden }: { tz: string; now: Date; dim: boolean; hidden: boolean }) {
  const m = Math.floor(now.getTime() / 60_000);
  // Corrimiento lento para no marcar la pantalla si queda así muchas horas.
  const drift = { transform: `translate(${Math.round(Math.sin(m / 7) * 30)}px, ${Math.round(Math.cos(m / 11) * 30)}px)` };
  if (hidden) return null;
  return (
    <div className="absolute inset-0 grid place-items-center">
      <div className="text-center" style={{ ...drift, color: dim ? '#8a7f75' : 'rgb(255 255 255 / .92)' }}>
        <div className="tabular text-[22vmin] font-extrabold leading-none tracking-tight">{localTime(now, tz)}</div>
        <div className="mt-2 text-[4.5vmin] font-bold" style={{ color: dim ? '#6b625a' : 'rgb(255 255 255 / .7)' }}>{fmtLongDate(localDate(now, tz))}</div>
      </div>
    </div>
  );
}
