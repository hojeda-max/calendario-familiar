// Configuración → Avisos: activar las notificaciones en este dispositivo y elegir qué novedades recibir.
// Las preferencias son de cada persona (valen para todos sus dispositivos).
import { useEffect, useRef, useState } from 'react';
import { BellOff, BellRing, Share, SquarePlus } from 'lucide-react';
import { api } from '../lib/api';
import { toast, useStore } from '../lib/store';
import { currentEndpoint, disablePush, enablePush, permission, pushSupport } from '../lib/push';
import { Button, Field, inputCls, Toggle } from '../components/ui';

export interface NotifyPrefs {
  events: boolean;
  reminder: number;
  allDayReminder: boolean;
  shopping: boolean;
  tasks: 'mine' | 'all' | 'off';
  routines: boolean;
  rewards: boolean;
  dates: boolean;
  datesBefore: number;
  morning: boolean;
  morningTime: string;
  shoppingPending: boolean;
  shoppingTime: string;
  quiet: boolean;
  quietFrom: string;
  quietTo: string;
}
interface Info {
  available: boolean;
  publicKey: string | null;
  prefs: NotifyPrefs;
  memberId: number | null;
  endpoints: string[];
  devices: number;
}

const Card = ({ children }: { children: React.ReactNode }) => <div className="rounded-2xl border border-line bg-surface-2 p-4">{children}</div>;

function Row({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div>
        <div className="text-lg font-bold">{label}</div>
        {hint && <div className="text-sm text-ink-3">{hint}</div>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function NotifySettings() {
  const boot = useStore((s) => s.boot)!;
  const demo = useStore((s) => s.demo);
  const [info, setInfo] = useState<Info | null>(null);
  const [mine, setMine] = useState<string | null>(null); // suscripción de este dispositivo
  const [busy, setBusy] = useState(false);
  const support = pushSupport();
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (demo) return;
    api<Info>('/api/notifications').then(setInfo).catch((e) => toast((e as Error).message, 'error'));
    currentEndpoint().then(setMine).catch(() => {});
  }, [demo]);

  if (boot.principal.kind === 'device') {
    return (
      <div className="max-w-3xl space-y-4">
        <h2 className="text-2xl font-extrabold">Avisos</h2>
        <p className="text-lg text-ink-2">Los dispositivos del hogar no reciben avisos. Cada persona los activa en su propio celular, entrando con su cuenta.</p>
      </div>
    );
  }
  if (demo) {
    return (
      <div className="max-w-3xl space-y-4">
        <h2 className="text-2xl font-extrabold">Avisos</h2>
        <p className="text-lg text-ink-2">En el modo demostración no se envían avisos.</p>
      </div>
    );
  }
  if (!info) return <p className="text-ink-3">Cargando…</p>;

  const on = Boolean(mine && info.endpoints.includes(mine));
  const p = info.prefs;

  const save = (prefs: NotifyPrefs, memberId = info.memberId) => {
    setInfo({ ...info, prefs, memberId });
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      api('/api/notifications/prefs', { method: 'PUT', body: { prefs, memberId } })
        .then(() => toast('Preferencias guardadas', 'ok'))
        .catch((e) => toast((e as Error).message, 'error'));
    }, 600);
  };
  const up = (patch: Partial<NotifyPrefs>) => save({ ...p, ...patch });

  const activate = async () => {
    if (!info.publicKey) return;
    setBusy(true);
    try {
      const ep = await enablePush(info.publicKey);
      setMine(ep);
      setInfo((x) => (x ? { ...x, endpoints: [...x.endpoints, ep], devices: x.devices + 1 } : x));
      await api('/api/notifications/test', { method: 'POST' }).catch(() => {});
      toast('¡Avisos activados! Te mandamos uno de prueba.', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const deactivate = async () => {
    setBusy(true);
    try {
      await disablePush();
      setInfo((x) => (x ? { ...x, endpoints: x.endpoints.filter((e) => e !== mine), devices: Math.max(0, x.devices - 1) } : x));
      setMine(null);
      toast('Avisos desactivados en este dispositivo');
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    try {
      await api('/api/notifications/test', { method: 'POST' });
      toast('Aviso de prueba enviado', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <h2 className="text-2xl font-extrabold">Avisos</h2>

      <Card>
        {support === 'install' ? (
          <div className="space-y-2 text-lg">
            <p className="font-bold">Para recibir avisos en el iPhone o el iPad, primero instalá la app:</p>
            <p className="text-ink-2">1. Tocá <Share size={20} className="inline align-text-bottom" /> <b>Compartir</b> en Safari.</p>
            <p className="text-ink-2">2. Elegí <SquarePlus size={20} className="inline align-text-bottom" /> <b>Agregar a inicio</b>.</p>
            <p className="text-ink-2">3. Abrí la app desde el ícono nuevo y volvé a esta pantalla.</p>
          </div>
        ) : support === 'old-ios' ? (
          <p className="text-lg">Este iPhone/iPad necesita iOS 16.4 o posterior para recibir avisos. Actualizalo desde Ajustes → General → Actualización de software.</p>
        ) : support === 'unsupported' || !info.available ? (
          <p className="text-lg">Este navegador no puede recibir avisos.</p>
        ) : on ? (
          <div className="flex flex-wrap items-center gap-3">
            <BellRing className="text-accent" size={28} />
            <div className="mr-auto">
              <div className="text-lg font-bold">Avisos activados en este dispositivo</div>
              <div className="text-sm text-ink-3">{info.devices > 1 ? `También en ${info.devices - 1} dispositivo${info.devices > 2 ? 's' : ''} más tuyo${info.devices > 2 ? 's' : ''}.` : 'Podés activarlos también en tus otros dispositivos.'}</div>
            </div>
            <Button onClick={test}>Probar</Button>
            <Button kind="danger" onClick={deactivate} disabled={busy}><BellOff size={20} /> Desactivar</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <div className="mr-auto text-lg">
              <div className="font-bold">Recibí las novedades de la familia en este dispositivo</div>
              {permission() === 'denied' && <div className="text-sm text-danger">El permiso está bloqueado: habilitalo en Ajustes → Notificaciones → Calendario.</div>}
            </div>
            <Button kind="primary" onClick={activate} disabled={busy}><BellRing size={20} /> Activar avisos</Button>
          </div>
        )}
      </Card>

      <Field label="¿Quién sos en la familia?" hint="Para avisarte de las tareas que te asignan.">
        <select className={inputCls} value={info.memberId ?? ''} onChange={(e) => save(p, e.target.value ? Number(e.target.value) : null)}>
          <option value="">Prefiero no elegir</option>
          {boot.members.map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      </Field>

      <Card>
        <h3 className="mb-1 text-xl font-extrabold">📅 Calendario</h3>
        <Row label="Resumen del día" hint="Los eventos de hoy, todos juntos, a la mañana." checked={p.morning} onChange={(v) => up({ morning: v })} />
        {p.morning && (
          <Field label="Hora del resumen">
            <input type="time" className={inputCls} value={p.morningTime} onChange={(e) => e.target.value && up({ morningTime: e.target.value })} />
          </Field>
        )}
        <Row label="Eventos nuevos, cambiados o borrados" checked={p.events} onChange={(v) => up({ events: v })} />
        <Field label="Recordatorio antes de que empiece un evento">
          <select className={inputCls} value={p.reminder} onChange={(e) => up({ reminder: Number(e.target.value) })}>
            <option value={0}>Sin recordatorio</option>
            <option value={10}>10 minutos antes</option>
            <option value={15}>15 minutos antes</option>
            <option value={30}>30 minutos antes</option>
            <option value={60}>1 hora antes</option>
            <option value={120}>2 horas antes</option>
          </select>
        </Field>
        <Row label="Eventos de todo el día" hint="Un aviso a las 8 de la mañana." checked={p.allDayReminder} onChange={(v) => up({ allDayReminder: v })} />
      </Card>

      <Card>
        <h3 className="mb-1 text-xl font-extrabold">🛒 Listas</h3>
        <Row label="Cosas nuevas en las listas de compras" checked={p.shopping} onChange={(v) => up({ shopping: v })} />
        <Row label="Compras pendientes" hint="Una vez por día, lo que falta comprar (si hay algo)." checked={p.shoppingPending} onChange={(v) => up({ shoppingPending: v })} />
        {p.shoppingPending && (
          <Field label="Hora del recordatorio de compras">
            <input type="time" className={inputCls} value={p.shoppingTime} onChange={(e) => e.target.value && up({ shoppingTime: e.target.value })} />
          </Field>
        )}
        <Field label="Tareas">
          <select className={inputCls} value={p.tasks} onChange={(e) => up({ tasks: e.target.value as NotifyPrefs['tasks'] })}>
            <option value="mine">Las que me asignan (y las de toda la familia)</option>
            <option value="all">Todas las tareas nuevas</option>
            <option value="off">Ninguna</option>
          </select>
        </Field>
      </Card>

      <Card>
        <h3 className="mb-1 text-xl font-extrabold">🌟 Rutinas y premios</h3>
        <Row label="Cuando completa una rutina" checked={p.routines} onChange={(v) => up({ routines: v })} />
        <Row label="Cuando canjea un premio" checked={p.rewards} onChange={(v) => up({ rewards: v })} />
      </Card>

      <Card>
        <h3 className="mb-1 text-xl font-extrabold">🎂 Cumpleaños y aniversarios</h3>
        <Row label="Avisarme el mismo día" hint="A las 9 de la mañana." checked={p.dates} onChange={(v) => up({ dates: v })} />
        {p.dates && (
          <Field label="Y también antes">
            <select className={inputCls} value={p.datesBefore} onChange={(e) => up({ datesBefore: Number(e.target.value) })}>
              <option value={0}>Solo el mismo día</option>
              <option value={1}>1 día antes</option>
              <option value={2}>2 días antes</option>
              <option value={3}>3 días antes</option>
              <option value={7}>1 semana antes</option>
            </select>
          </Field>
        )}
      </Card>

      <Card>
        <Row label="🌙 No molestar de noche" hint="Las novedades de la noche no se avisan. Los recordatorios de eventos sí." checked={p.quiet} onChange={(v) => up({ quiet: v })} />
        {p.quiet && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Desde">
              <input type="time" className={inputCls} value={p.quietFrom} onChange={(e) => e.target.value && up({ quietFrom: e.target.value })} />
            </Field>
            <Field label="Hasta">
              <input type="time" className={inputCls} value={p.quietTo} onChange={(e) => e.target.value && up({ quietTo: e.target.value })} />
            </Field>
          </div>
        )}
      </Card>
      <p className="text-sm text-ink-3">No te avisamos de los cambios que hacés vos. Estas preferencias valen para todos tus dispositivos.</p>
    </div>
  );
}
