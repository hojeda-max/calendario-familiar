// Configuración de pantalla (etapa 3): perfil de cada dispositivo, marco de fotos del hogar y
// administración de dispositivos a distancia.
import { useState, type ReactNode } from 'react';
import { BatteryCharging, Battery, Check, Image, Monitor, Moon, RefreshCw, RotateCw, Smartphone, Sun, Tablet, Trash2, ScanEye, CalendarDays } from 'lucide-react';
import { api } from '../lib/api';
import { toast, updateBootLocal, useStore } from '../lib/store';
import { defaultDisplay, type DisplayMode, type DisplayProfile, type NightBehavior, type ThemePref, type ViewName } from '../lib/prefs';
import { hasFully } from '../lib/kiosk';
import { nightBounds } from '../lib/display';
import { usePhotos } from '../lib/photos';
import { navigate } from '../lib/router';
import { localTime } from '../lib/time';
import type { FrameSettings, Settings } from '../lib/types';
import { Button, Field, inputCls, Sheet, Toggle } from '../components/ui';
import { RemoteLock } from './LockSettings';
import type { LockConfig } from '../lib/lock';
import { Segmented } from '../components/common';

const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-2xl border border-line bg-surface-2 p-4 ${className}`}>{children}</div>
);
const Row = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <div className="flex items-center justify-between gap-4 py-1.5">
    <div className="min-w-0">
      <div className="text-lg font-semibold">{label}</div>
      {hint && <div className="text-sm text-ink-3">{hint}</div>}
    </div>
    {children}
  </div>
);

const MODES: { id: DisplayMode; title: string; text: string; Icon: typeof Image }[] = [
  { id: 'calendar', title: 'Calendario permanente', text: 'Siempre muestra la app. Ideal para celulares y computadoras.', Icon: CalendarDays },
  { id: 'frameIdle', title: 'Fotos cuando nadie la usa', text: 'Tras un rato sin tocarla, pasa a marco de fotos. Al tocar, vuelve al calendario.', Icon: Image },
  { id: 'frame', title: 'Marco de fotos permanente', text: 'Muestra fotos casi siempre; al tocar se ve el calendario por un minuto.', Icon: Image },
];
const NIGHTS: { id: NightBehavior; title: string; text: string }[] = [
  { id: 'dark', title: 'Tema oscuro', text: 'La app sigue visible, con colores oscuros.' },
  { id: 'dim', title: 'Oscuro y atenuado', text: 'Además oscurece la imagen para que moleste menos.' },
  { id: 'clock', title: 'Reloj nocturno', text: 'Reloj grande y tenue con lo primero de mañana. Al tocar, se ve el calendario.' },
  { id: 'black', title: 'Pantalla negra', text: 'No muestra nada. Con Fully Kiosk, además apaga la pantalla y la enciende con movimiento.' },
];

/** Formulario del perfil de pantalla. Se usa para este dispositivo y para editar otro a distancia. */
export function DisplayForm({ value: p, onChange, settings, remote = false }: {
  value: DisplayProfile;
  onChange: (patch: Partial<DisplayProfile>) => void;
  settings: Settings;
  remote?: boolean;
}) {
  const ownSchedule = p.dayStart != null || p.nightStart != null;
  const bounds = nightBounds(settings, p);
  const showBrightness = remote || hasFully();
  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-2 text-xl font-extrabold">Modo de pantalla</h3>
        <div className="grid gap-2 md:grid-cols-3">
          {MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => onChange({ mode: m.id })}
              className={`rounded-2xl border-2 p-3 text-left ${p.mode === m.id ? 'border-accent bg-accent-soft' : 'border-line bg-surface-2'}`}
              aria-pressed={p.mode === m.id}
            >
              <div className="flex items-center gap-2 text-lg font-extrabold">
                <m.Icon size={20} className="text-accent" /> {m.title}
              </div>
              <div className="mt-1 text-sm text-ink-2">{m.text}</div>
            </button>
          ))}
        </div>
        {p.mode === 'frameIdle' && (
          <div className="mt-3 max-w-sm">
            <Field label="Pasar a fotos después de">
              <select className={inputCls} value={p.frameIdleMin} onChange={(e) => onChange({ frameIdleMin: Number(e.target.value) })}>
                {[2, 5, 10, 15, 30, 60].map((m) => (
                  <option key={m} value={m}>{m} minutos sin uso</option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-1 flex items-center gap-2 text-xl font-extrabold"><Moon size={20} /> De noche</h3>
        <p className="mb-2 text-ink-2">
          Horario nocturno: de {bounds.nightStart} a {bounds.dayStart}
          {ownSchedule ? ' (propio de este dispositivo).' : ' (el del hogar).'}
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {NIGHTS.map((n) => (
            <button
              key={n.id}
              onClick={() => onChange({ night: n.id })}
              className={`rounded-2xl border-2 p-3 text-left ${p.night === n.id ? 'border-accent bg-accent-soft' : 'border-line bg-surface-2'}`}
              aria-pressed={p.night === n.id}
            >
              <div className="text-lg font-extrabold">{n.title}</div>
              <div className="mt-1 text-sm text-ink-2">{n.text}</div>
            </button>
          ))}
        </div>
        <div className="mt-3 space-y-1">
          {p.night === 'dim' && (
            <Field label={`Atenuación: ${Math.round(p.nightDim * 100)} %`}>
              <input type="range" min={0.1} max={0.85} step={0.05} value={p.nightDim} onChange={(e) => onChange({ nightDim: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
            </Field>
          )}
          {(p.night === 'dark' || p.night === 'dim') && p.mode !== 'calendar' && (
            <Row label="Seguir mostrando fotos de noche">
              <Toggle checked={p.nightPhotos} onChange={(v) => onChange({ nightPhotos: v })} label="Fotos de noche" />
            </Row>
          )}
          <Row label="Horario propio para este dispositivo" hint="Si no, usa el horario del hogar (Configuración → General).">
            <Toggle
              checked={ownSchedule}
              onChange={(v) => onChange(v ? { dayStart: settings.dayStart, nightStart: settings.nightStart } : { dayStart: null, nightStart: null })}
              label="Horario propio"
            />
          </Row>
          {ownSchedule && (
            <div className="grid max-w-md grid-cols-2 gap-3">
              <Field label="Empieza el día">
                <input type="time" className={inputCls} value={p.dayStart ?? settings.dayStart} onChange={(e) => e.target.value && onChange({ dayStart: e.target.value })} />
              </Field>
              <Field label="Empieza la noche">
                <input type="time" className={inputCls} value={p.nightStart ?? settings.nightStart} onChange={(e) => e.target.value && onChange({ nightStart: e.target.value })} />
              </Field>
            </div>
          )}
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-xl font-extrabold">Apariencia</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tema">
            <select className={inputCls} value={p.theme} onChange={(e) => onChange({ theme: e.target.value as ThemePref })}>
              <option value="auto">Automático (según horario)</option>
              <option value="system">Según el sistema</option>
              <option value="light">Siempre claro</option>
              <option value="dark">Siempre oscuro</option>
            </select>
          </Field>
          <Field label="Vista inicial en Calendario">
            <select className={inputCls} value={p.view} onChange={(e) => onChange({ view: e.target.value as ViewName })}>
              <option value="week">Semana</option>
              <option value="month">Mes</option>
              <option value="day">Día</option>
              <option value="agenda">Agenda</option>
              <option value="members">Por integrante</option>
            </select>
          </Field>
          <Field label="Tamaño del texto" group>
            <Segmented
              value={String(p.textScale)}
              options={[{ id: '1', label: 'Normal' }, { id: '1.1', label: 'Grande' }, { id: '1.2', label: 'Muy grande' }]}
              onChange={(v) => onChange({ textScale: Number(v) as 1 | 1.1 | 1.2 })}
            />
          </Field>
          <Field label="Volver a la fecha de hoy tras inactividad">
            <select className={inputCls} value={p.returnToTodayMin} onChange={(e) => onChange({ returnToTodayMin: Number(e.target.value) })}>
              <option value={0}>Nunca</option>
              <option value={2}>2 minutos</option>
              <option value={5}>5 minutos</option>
              <option value={15}>15 minutos</option>
            </select>
          </Field>
        </div>
      </section>

      <section>
        <h3 className="mb-1 text-xl font-extrabold">Pantalla dedicada</h3>
        <p className="mb-2 text-ink-2">Pensado para la tablet fija de la cocina.</p>
        <Row label="Mantener la pantalla encendida" hint="La app le pide al navegador que no la apague (Chrome, Safari 16.4+). De noche con “Pantalla negra” la deja apagar.">
          <Toggle checked={p.keepAwake} onChange={(v) => onChange({ keepAwake: v })} label="Mantener encendida" />
        </Row>
        <Row label="Pantalla completa al tocar" hint="Oculta las barras del navegador con el primer toque (los navegadores no permiten hacerlo sin un toque).">
          <Toggle checked={p.autoFullscreen} onChange={(v) => onChange({ autoFullscreen: v })} label="Pantalla completa" />
        </Row>
        <Row label="Modo quiosco" hint="No abre páginas externas (mapas, Google Calendar) ni el menú de mantener presionado.">
          <Toggle checked={p.kiosk} onChange={(v) => onChange({ kiosk: v })} label="Modo quiosco" />
        </Row>
        <Row label="Ocultar el puntero del mouse">
          <Toggle checked={p.hideCursor} onChange={(v) => onChange({ hideCursor: v })} label="Ocultar puntero" />
        </Row>
      </section>

      {showBrightness && (
        <section>
          <h3 className="mb-1 text-xl font-extrabold">Brillo (Fully Kiosk)</h3>
          <p className="mb-2 text-ink-2">Solo funciona dentro de Fully Kiosk Browser con la “JavaScript Interface” activada. Vacío = no tocar el brillo.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['brightnessDay', 'brightnessNight'] as const).map((k) => (
              <Field key={k} label={k === 'brightnessDay' ? 'De día' : 'De noche'}>
                <div className="flex items-center gap-3">
                  {k === 'brightnessDay' ? <Sun size={22} className="shrink-0 text-ink-3" /> : <Moon size={22} className="shrink-0 text-ink-3" />}
                  <input
                    type="range"
                    min={0}
                    max={255}
                    step={5}
                    value={p[k] ?? 128}
                    onChange={(e) => onChange({ [k]: Number(e.target.value) })}
                    className={`w-full accent-[var(--accent)] ${p[k] == null ? 'opacity-40' : ''}`}
                  />
                  <Toggle checked={p[k] != null} onChange={(v) => onChange({ [k]: v ? (k === 'brightnessDay' ? 200 : 30) : null })} label="Controlar brillo" />
                </div>
              </Field>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// ---------------- Fotos y marco (hogar) ----------------
export function FrameSettingsPanel() {
  const boot = useStore((s) => s.boot)!;
  const demo = useStore((s) => s.demo);
  const [f, setF] = useState<FrameSettings>(boot.settings.frame);
  const [busy, setBusy] = useState(false);
  const photos = usePhotos();
  const up = (p: Partial<FrameSettings>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    if (demo) return toast('En el modo demostración la configuración no se guarda');
    setBusy(true);
    try {
      const saved = await api<Settings>('/api/settings', { method: 'PUT', body: { ...boot.settings, frame: f } });
      updateBootLocal({ settings: saved });
      toast('Configuración del marco guardada', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const albums = photos?.albums ?? [];
  const count = photos?.photos.filter((p) => p.in_frame).length ?? 0;
  return (
    <div className="max-w-2xl space-y-5">
      <h2 className="mb-1 text-2xl font-extrabold">Fotos y marco digital</h2>
      <p className="text-ink-2">
        Cómo se ven las fotos en todas las pantallas. Cada dispositivo elige si usa el marco y cuándo (en su sección “Este dispositivo” o desde “Usuarios y dispositivos”).
      </p>
      <Card>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-lg font-bold">{count} foto{count === 1 ? '' : 's'} en el marco</div>
            <div className="text-sm text-ink-3">
              {boot.photoStorage === 'bucket' ? 'Guardadas en el almacenamiento privado del hogar (no tienen enlaces públicos).' : boot.photoStorage === 'database' ? 'Guardadas en la base de datos (modo de prueba).' : ''}
            </div>
          </div>
          <Button onClick={() => navigate('/fotos')}><Image size={20} /> Ir a Fotos</Button>
        </div>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cambiar de foto cada">
          <select className={inputCls} value={f.intervalSec} onChange={(e) => up({ intervalSec: Number(e.target.value) })}>
            {[10, 15, 20, 30, 60, 120, 300].map((s) => (
              <option key={s} value={s}>{s < 60 ? `${s} segundos` : `${s / 60} minuto${s > 60 ? 's' : ''}`}</option>
            ))}
          </select>
        </Field>
        <Field label="Orden">
          <select className={inputCls} value={f.order} onChange={(e) => up({ order: e.target.value as FrameSettings['order'] })}>
            <option value="random">Aleatorio</option>
            <option value="newest">Las más nuevas primero</option>
            <option value="oldest">Las más viejas primero</option>
          </select>
        </Field>
        <Field label="Transición">
          <select className={inputCls} value={f.transition} onChange={(e) => up({ transition: e.target.value as FrameSettings['transition'] })}>
            <option value="zoom">Fundido con acercamiento lento</option>
            <option value="fade">Fundido</option>
            <option value="none">Sin transición</option>
          </select>
        </Field>
        <Field label="Encuadre">
          <select className={inputCls} value={f.fit} onChange={(e) => up({ fit: e.target.value as FrameSettings['fit'] })}>
            <option value="cover">Llenar la pantalla</option>
            <option value="contain">Foto completa con fondo difuminado</option>
          </select>
        </Field>
      </div>
      <p className="text-sm text-ink-3">Las fotos verticales en una pantalla horizontal (y las horizontales en una vertical) se muestran siempre completas, con fondo difuminado.</p>
      <Card>
        <div className="mb-1 text-lg font-bold">Sobre la foto</div>
        {([
          ['showClock', 'Hora y fecha'],
          ['showWeather', 'Temperatura'],
          ['showNextEvent', 'Próximo evento de hoy'],
          ['showCaption', 'Texto de la foto'],
        ] as const).map(([k, label]) => (
          <Row key={k} label={label}>
            <Toggle checked={f[k]} onChange={(v) => up({ [k]: v })} label={label} />
          </Row>
        ))}
      </Card>
      {albums.length > 0 && (
        <Card>
          <div className="mb-1 text-lg font-bold">Álbumes que se muestran</div>
          <p className="mb-2 text-sm text-ink-3">Sin ninguno marcado, se muestran todas las fotos.</p>
          {albums.map((a) => (
            <Row key={a.id} label={a.name}>
              <Toggle
                checked={f.albums.includes(a.id)}
                onChange={(v) => up({ albums: v ? [...f.albums, a.id] : f.albums.filter((x) => x !== a.id) })}
                label={a.name}
              />
            </Row>
          ))}
        </Card>
      )}
      <Button kind="primary" onClick={save} disabled={busy}><Check size={20} /> Guardar cambios</Button>
    </div>
  );
}

// ---------------- Dispositivos (administración) ----------------
export interface DeviceRow {
  id: number;
  kind: 'user' | 'device';
  name: string;
  email: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
  current: boolean;
  display: Partial<DisplayProfile> | null;
  status: {
    appVersion?: string; screen?: string; showing?: string; path?: string; standalone?: boolean; fully?: boolean; wakeLock?: boolean;
    battery?: number | null; plugged?: boolean | null; outbox?: number; online?: boolean; uptimeMin?: number; photosCached?: number | null;
  } | null;
  status_at: string | null;
  command: { type: string; at: string } | null;
  lock?: LockConfig;
}

export const isOnline = (d: DeviceRow) => !!d.status_at && Date.now() - Date.parse(d.status_at) < 7 * 60_000;
export const DevIcon = (d: DeviceRow) => (/tablet|ipad|cocina/i.test(d.name) || d.kind === 'device' ? Tablet : /iphone|celular/i.test(d.name) ? Smartphone : Monitor);
const SHOWING: Record<string, string> = { calendar: 'Calendario', frame: 'Marco de fotos', night: 'Reloj nocturno', off: 'Pantalla negra', module: 'Otra sección' };
const MODE_LABEL: Record<string, string> = { calendar: 'Calendario permanente', frameIdle: 'Fotos sin uso', frame: 'Marco permanente' };

export function deviceSummary(d: DeviceRow) {
  const parts: string[] = [];
  if (d.status?.showing && isOnline(d)) parts.push(`Muestra: ${SHOWING[d.status.showing] ?? d.status.showing}`);
  if (d.display?.mode) parts.push(MODE_LABEL[d.display.mode] ?? d.display.mode);
  if (d.lock?.enabled) parts.push('Con PIN');
  return parts.join(' · ');
}

export function DeviceSheet({ device, onClose, onChanged }: { device: DeviceRow; onClose: () => void; onChanged: () => void }) {
  const boot = useStore((s) => s.boot)!;
  const tz = boot.settings.timeZone;
  const [name, setName] = useState(device.name);
  const [profile, setProfile] = useState<DisplayProfile>({ ...defaultDisplay(), ...(device.display ?? {}) });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const st = device.status;
  const online = isOnline(device);
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString('es-AR', { timeZone: tz, day: 'numeric', month: 'short' })} ${localTime(d, tz)}`;
  };
  const command = async (type: string, label: string) => {
    try {
      await api(`/api/devices/${device.id}/command`, { method: 'POST', body: { type } });
      toast(online ? `${label}: enviado. Se aplica en menos de un minuto.` : `${label}: quedó pendiente; se aplica cuando el dispositivo se conecte.`, 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/devices/${device.id}`, { method: 'PATCH', body: { name: name.trim() || device.name, ...(dirty ? { display: profile } : {}) } });
      toast(dirty ? 'Guardado. El dispositivo lo aplica en menos de un minuto.' : 'Guardado', 'ok');
      onChanged();
      onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const BatIcon = st?.plugged ? BatteryCharging : Battery;
  return (
    <Sheet
      open
      wide
      onClose={onClose}
      title={device.name}
      footer={
        <Button kind="primary" onClick={save} disabled={busy}>
          <Check size={20} /> Guardar
        </Button>
      }
    >
      <div className="space-y-5">
        <Card>
          <div className="mb-2 flex items-center gap-2">
            <span className={`h-3 w-3 rounded-full ${online ? 'bg-[#3e9f5a]' : 'bg-ink-3'}`} />
            <span className="text-lg font-bold">{online ? 'En línea' : device.status_at ? `Visto por última vez ${fmt(device.status_at)}` : `Último uso ${fmt(device.last_seen_at)}`}</span>
          </div>
          {st ? (
            <div className="grid gap-x-6 gap-y-1 text-base text-ink-2 sm:grid-cols-2">
              {st.showing && <div>Muestra: <b>{SHOWING[st.showing] ?? st.showing}</b></div>}
              {st.screen && <div>Pantalla: <b>{st.screen}</b>{st.standalone ? ' · app instalada' : ' · navegador'}</div>}
              {st.battery != null && (
                <div className="flex items-center gap-1">
                  <BatIcon size={18} /> Batería: <b>{st.battery} %</b>
                  {st.plugged ? ' · cargando' : st.plugged === false ? ' · sin cargador' : ''}
                </div>
              )}
              <div>Pantalla siempre encendida: <b>{st.wakeLock ? 'sí' : 'no'}</b></div>
              <div>Fully Kiosk: <b>{st.fully ? 'detectado' : 'no'}</b></div>
              {st.photosCached != null && <div>Fotos guardadas para usar sin conexión: <b>{st.photosCached}</b></div>}
              {!!st.outbox && <div className="text-danger">Cambios sin enviar: <b>{st.outbox}</b></div>}
              {st.uptimeMin != null && <div>Abierta hace: <b>{st.uptimeMin < 120 ? `${st.uptimeMin} min` : `${Math.round(st.uptimeMin / 60)} h`}</b></div>}
              {st.appVersion && <div>Versión: <b>{st.appVersion}</b></div>}
            </div>
          ) : (
            <p className="text-ink-3">Este dispositivo todavía no informó su estado (se actualiza al abrir la versión nueva de la app).</p>
          )}
        </Card>

        <div>
          <h3 className="mb-2 text-xl font-extrabold">Acciones a distancia</h3>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => command('reload', 'Recargar')}><RotateCw size={20} /> Recargar</Button>
            <Button onClick={() => command('frame', 'Mostrar fotos')}><Image size={20} /> Mostrar fotos</Button>
            <Button onClick={() => command('calendar', 'Volver al calendario')}><CalendarDays size={20} /> Volver al calendario</Button>
            <Button onClick={() => command('sync', 'Sincronizar')}><RefreshCw size={20} /> Sincronizar</Button>
            <Button onClick={() => command('identify', 'Identificar')}><ScanEye size={20} /> Identificar</Button>
          </div>
        </div>

        <RemoteLock deviceId={device.id} initial={device.lock} onChanged={onChanged} />

        <Field label="Nombre del dispositivo">
          <input className={inputCls} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>

        <div>
          <h3 className="mb-1 text-xl font-extrabold">Pantalla de este dispositivo</h3>
          <p className="mb-3 text-ink-2">Los cambios se aplican solos en el dispositivo, sin tener que tocarlo.</p>
          <DisplayForm
            remote
            settings={boot.settings}
            value={profile}
            onChange={(p) => {
              setProfile((x) => ({ ...x, ...p }));
              setDirty(true);
            }}
          />
        </div>
      </div>
    </Sheet>
  );
}

export const RevokeButton = ({ onClick }: { onClick: () => void }) => (
  <Button kind="danger" onClick={onClick}><Trash2 size={18} /> Revocar</Button>
);
