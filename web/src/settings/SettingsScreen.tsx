import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Download, KeyRound, Link2, LogOut, Plus, RefreshCw, Trash2, Unlink, AlertTriangle, Tablet, Smartphone, Monitor } from 'lucide-react';
import { navigate, usePath } from '../lib/router';
import { exitDemo, logout, refreshBoot, toast, updateBootLocal, useStore, forceSync } from '../lib/store';
import { setPrefs, usePrefs, type ThemePref, type ViewName } from '../lib/prefs';
import { api } from '../lib/api';
import { COLOR_NAMES, colorClass } from '../lib/colors';
import type { ColorName, Member, Settings } from '../lib/types';
import { Avatar, Button, Field, inputCls, Sheet, Toggle } from '../components/ui';
import { localTime } from '../lib/time';
import { applyUpdate, useUpdateAvailable } from '../lib/pwa';

const SECTIONS = [
  { id: 'general', label: 'General', admin: true },
  { id: 'integrantes', label: 'Integrantes', admin: true },
  { id: 'calendarios', label: 'Calendarios', admin: true },
  { id: 'acceso', label: 'Usuarios y dispositivos', admin: true },
  { id: 'dispositivo', label: 'Este dispositivo', admin: false },
];

export function SettingsScreen() {
  const path = usePath();
  const role = useStore((s) => s.boot?.principal.role);
  const isAdmin = role === 'admin';
  const sections = SECTIONS.filter((s) => isAdmin || !s.admin);
  const current = path.split('/')[2] ?? (isAdmin ? 'general' : 'dispositivo');
  const sec = sections.find((s) => s.id === current) ?? sections[0];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-2 sm:flex-row sm:px-0">
      <aside className="flex shrink-0 gap-2 overflow-x-auto sm:w-64 sm:flex-col">
        <button onClick={() => navigate('/')} className="flex min-h-12 items-center gap-2 rounded-2xl px-3 text-lg font-bold text-ink-2">
          <ArrowLeft size={22} /> Volver
        </button>
        {sections.map((s) => (
          <button
            key={s.id}
            onClick={() => navigate('/configuracion/' + s.id, true)}
            className={`min-h-12 shrink-0 whitespace-nowrap rounded-2xl px-4 text-left text-lg font-bold ${s.id === sec.id ? 'bg-surface text-accent shadow-soft' : 'text-ink-2'}`}
          >
            {s.label}
          </button>
        ))}
      </aside>
      <div className="scroll-y min-h-0 flex-1 rounded-3xl bg-surface p-4 shadow-soft sm:p-6">
        {!isAdmin && sec.id !== 'dispositivo' ? null : (
          <>
            {sec.id === 'general' && <General />}
            {sec.id === 'integrantes' && <Members />}
            {sec.id === 'calendarios' && <Calendars />}
            {sec.id === 'acceso' && <Access />}
            {sec.id === 'dispositivo' && <ThisDevice />}
          </>
        )}
      </div>
    </div>
  );
}

const H = ({ children }: { children: React.ReactNode }) => <h2 className="mb-4 text-2xl font-extrabold">{children}</h2>;
const Card = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <div className={`rounded-2xl border border-line bg-surface-2 p-4 ${className}`}>{children}</div>
);

function useDemoGuard() {
  const demo = useStore((s) => s.demo);
  return () => {
    if (demo) toast('En el modo demostración la configuración no se guarda');
    return demo;
  };
}

// ---------------- General ----------------
function General() {
  const boot = useStore((s) => s.boot)!;
  const [s, setS] = useState<Settings>(boot.settings);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ name: string; latitude: number; longitude: number }[]>([]);
  const demoGuard = useDemoGuard();
  const up = (p: Partial<Settings>) => setS((x) => ({ ...x, ...p }));
  const save = async () => {
    if (demoGuard()) return;
    setBusy(true);
    try {
      const saved = await api<Settings>('/api/settings', { method: 'PUT', body: s });
      updateBootLocal({ settings: saved });
      toast('Configuración guardada', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const search = async () => {
    if (query.trim().length < 2) return;
    try {
      const r = await api<{ results: typeof results }>(`/api/geocode?q=${encodeURIComponent(query)}`);
      setResults(r.results);
      if (!r.results.length) toast('No se encontró esa ubicación');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const modules: { k: keyof Settings['modules']; label: string }[] = [
    { k: 'tasks', label: 'Tareas' },
    { k: 'shopping', label: 'Compras' },
    { k: 'meals', label: 'Menú semanal' },
    { k: 'special', label: 'Fechas especiales' },
    { k: 'routines', label: 'Rutinas' },
    { k: 'photos', label: 'Fotos' },
  ];
  const widgets: { k: keyof Settings['widgets']; label: string }[] = [
    { k: 'tasks', label: 'Tareas para hoy' },
    { k: 'meals', label: 'Comidas de hoy' },
    { k: 'countdowns', label: 'Cuentas regresivas' },
    { k: 'holidays', label: 'Próximo feriado' },
  ];
  return (
    <div className="max-w-2xl space-y-6">
      <H>General</H>
      <Field label="Nombre del hogar">
        <input className={inputCls} value={s.householdName} maxLength={60} onChange={(e) => up({ householdName: e.target.value })} />
      </Field>

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <div className="text-lg font-bold">Clima</div>
            <div className="text-ink-2">Ubicación actual: {s.weather.name}</div>
          </div>
          <Toggle checked={s.showWeather} onChange={(v) => up({ showWeather: v })} label="Mostrar clima" />
        </div>
        <div className="flex gap-2">
          <input className={inputCls} placeholder="Buscar ciudad…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
          <Button onClick={search}>Buscar</Button>
        </div>
        {results.length > 0 && (
          <div className="mt-2 space-y-1">
            {results.map((r) => (
              <button
                key={`${r.latitude},${r.longitude}`}
                className="flex min-h-12 w-full items-center gap-2 rounded-xl px-3 text-left text-lg active:bg-surface"
                onClick={() => {
                  up({ weather: r });
                  setResults([]);
                  setQuery('');
                }}
              >
                {r.name}
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <div className="mb-3 text-lg font-bold">Horario diurno y nocturno</div>
        <p className="mb-3 text-ink-2">Con el tema "Automático", la pantalla pasa a modo oscuro en este horario.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Comienza el día">
            <input type="time" className={inputCls} value={s.dayStart} onChange={(e) => e.target.value && up({ dayStart: e.target.value })} />
          </Field>
          <Field label="Comienza la noche">
            <input type="time" className={inputCls} value={s.nightStart} onChange={(e) => e.target.value && up({ nightStart: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Field label="Frecuencia de sincronización con Google" hint="Además, cada cambio hecho desde la app se envía al instante.">
        <select className={inputCls} value={s.syncIntervalSec} onChange={(e) => up({ syncIntervalSec: Number(e.target.value) })}>
          <option value={60}>Cada 1 minuto</option>
          <option value={120}>Cada 2 minutos</option>
          <option value={300}>Cada 5 minutos</option>
          <option value={900}>Cada 15 minutos</option>
        </select>
      </Field>

      <Card>
        <div className="mb-1 text-lg font-bold">Módulos visibles</div>
        <p className="mb-3 text-ink-2">Ocultá los módulos que no usen. Rutinas y Fotos llegan en las próximas etapas y por ahora muestran "Próximamente".</p>
        <div className="space-y-2">
          {modules.map((m) => (
            <div key={m.k} className="flex items-center justify-between">
              <span className="text-lg">{m.label}</span>
              <Toggle checked={s.modules[m.k]} onChange={(v) => up({ modules: { ...s.modules, [m.k]: v } })} label={m.label} />
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <div className="mb-1 text-lg font-bold">Pantalla de inicio</div>
        <p className="mb-3 text-ink-2">Accesos rápidos que aparecen junto a los integrantes, arriba del calendario.</p>
        <div className="space-y-2">
          {widgets.map((w) => (
            <div key={w.k} className="flex items-center justify-between gap-3">
              <span className="text-lg">{w.label}</span>
              <Toggle checked={s.widgets[w.k]} onChange={(v) => up({ widgets: { ...s.widgets, [w.k]: v } })} label={w.label} />
            </div>
          ))}
        </div>
      </Card>

      <div className="flex gap-3">
        <Button kind="primary" onClick={save} disabled={busy}>
          <Check size={20} /> Guardar cambios
        </Button>
        <a href="/api/export" className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-line px-5 text-lg font-bold text-ink-2">
          <Download size={20} /> Descargar respaldo
        </a>
      </div>
    </div>
  );
}

// ---------------- Integrantes ----------------
async function resizeImage(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const s = Math.min(bmp.width, bmp.height);
  ctx.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
  bmp.close();
  return c.toDataURL('image/jpeg', 0.82);
}

function Members() {
  const boot = useStore((s) => s.boot)!;
  const [edit, setEdit] = useState<Partial<Member> | null>(null);
  return (
    <div className="max-w-2xl">
      <H>Integrantes y categorías</H>
      <p className="mb-4 text-ink-2">Cada integrante tiene un color. Después, en Calendarios, asociás cada calendario de Google a un integrante.</p>
      <div className="space-y-2">
        {boot.members.map((m) => (
          <button key={m.id} onClick={() => setEdit(m)} className={`${colorClass(m.color)} flex w-full items-center gap-4 rounded-2xl p-3 text-left`} style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}>
            <Avatar member={m} size={52} />
            <span className="flex-1 text-xl font-extrabold">{m.name}</span>
            <span className="text-base font-bold opacity-70">{COLOR_NAMES.find((c) => c.id === m.color)?.label}</span>
          </button>
        ))}
      </div>
      <Button className="mt-4" onClick={() => setEdit({ name: '', color: 'purple', avatar: '' })}>
        <Plus size={20} /> Agregar integrante o categoría
      </Button>
      {edit && <MemberEditor member={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function MemberEditor({ member, onClose }: { member: Partial<Member>; onClose: () => void }) {
  const [m, setM] = useState<Partial<Member>>(member);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const demoGuard = useDemoGuard();
  const isImg = m.avatar?.startsWith('data:image/');
  const save = async () => {
    if (demoGuard()) return;
    if (!m.name?.trim()) return toast('Escribí un nombre', 'error');
    setBusy(true);
    try {
      const body = { name: m.name.trim(), color: m.color, avatar: m.avatar || null };
      if (m.id) await api(`/api/members/${m.id}`, { method: 'PUT', body });
      else await api('/api/members', { method: 'POST', body });
      await refreshBoot();
      onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const del = async () => {
    if (demoGuard()) return;
    await api(`/api/members/${m.id}`, { method: 'DELETE' }).catch((e) => toast(e.message, 'error'));
    await refreshBoot();
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={m.id ? 'Editar integrante' : 'Nuevo integrante'}
      footer={
        <>
          {m.id && !confirm && <Button kind="danger" className="mr-auto" onClick={() => setConfirm(true)}><Trash2 size={20} /> Eliminar</Button>}
          {confirm && (
            <>
              <span className="mr-auto font-bold">Sus calendarios quedan sin integrante.</span>
              <Button kind="danger" onClick={del}>Sí, eliminar</Button>
            </>
          )}
          <Button kind="primary" onClick={save} disabled={busy}>Guardar</Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <Avatar member={{ id: 0, sort: 0, name: m.name || '?', color: (m.color ?? 'gray') as ColorName, avatar: m.avatar ?? null }} size={84} />
          <div className="flex flex-col gap-2">
            <Button onClick={() => file.current?.click()}>Subir foto</Button>
            {isImg && <Button kind="ghost" onClick={() => setM({ ...m, avatar: m.name?.[0] ?? '' })}>Quitar foto</Button>}
          </div>
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setM({ ...m, avatar: await resizeImage(f) });
            }}
          />
        </div>
        <Field label="Nombre">
          <input className={inputCls} value={m.name ?? ''} maxLength={40} onChange={(e) => setM({ ...m, name: e.target.value })} />
        </Field>
        {!isImg && (
          <Field label="Inicial o emoji del avatar" hint="Por ejemplo: H, 👵, 🏡, ⚽">
            <input className={inputCls} value={m.avatar ?? ''} maxLength={4} onChange={(e) => setM({ ...m, avatar: e.target.value })} />
          </Field>
        )}
        <Field label="Color" group>
          <div className="flex flex-wrap gap-3">
            {COLOR_NAMES.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setM({ ...m, color: c.id })}
                className={`${colorClass(c.id)} grid h-14 w-14 place-items-center rounded-full ring-offset-2 ring-offset-surface ${m.color === c.id ? 'ring-4 ring-ink' : ''}`}
                style={{ background: 'var(--m-strong)' }}
                aria-label={c.label}
                aria-pressed={m.color === c.id}
              >
                {m.color === c.id && <Check className="text-white" size={26} />}
              </button>
            ))}
          </div>
        </Field>
      </div>
    </Sheet>
  );
}

// ---------------- Calendarios ----------------
function Calendars() {
  const boot = useStore((s) => s.boot)!;
  const demo = useStore((s) => s.demo);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [unlink, setUnlink] = useState<number | null>(null);
  const demoGuard = useDemoGuard();
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const v = p.get('vinculada');
    if (v) {
      toast(`Cuenta ${v} vinculada. Elegí qué calendarios mostrar.`, 'ok');
      history.replaceState(null, '', location.pathname);
      refreshBoot();
    }
  }, []);
  const patch = async (id: number, body: { enabled?: boolean; memberId?: number | null; onlyColor?: string | null }) => {
    if (demoGuard()) return;
    setBusyId(id);
    try {
      const r = await api<{ syncError: string | null }>(`/api/calendars/${id}`, { method: 'PATCH', body, timeoutMs: 120_000 });
      if (r.syncError) toast(`No se pudieron importar los eventos: ${r.syncError}`, 'error');
      else if (body.enabled) toast('Eventos importados', 'ok');
      await refreshBoot();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };
  const refreshAccount = async (id: number) => {
    await api(`/api/accounts/${id}/refresh`, { method: 'POST' }).catch((e) => toast(e.message, 'error'));
    await refreshBoot();
    toast('Lista de calendarios actualizada', 'ok');
  };
  const removeAccount = async (id: number) => {
    await api(`/api/accounts/${id}`, { method: 'DELETE' }).catch((e) => toast(e.message, 'error'));
    setUnlink(null);
    await refreshBoot();
  };
  const ROLE: Record<string, string> = { owner: 'Propietario', writer: 'Puede editar', reader: 'Solo lectura', freeBusyReader: 'Solo disponibilidad' };

  return (
    <div className="max-w-3xl space-y-5">
      <H>Calendarios de Google</H>
      {!boot.googleConfigured && !demo && (
        <Card className="border-danger">
          <div className="flex gap-3">
            <AlertTriangle className="shrink-0 text-danger" />
            <div>
              <div className="text-lg font-bold">Falta configurar Google en el servidor</div>
              <p className="text-ink-2">Hay que cargar las variables GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en Railway. Ver la guía en la documentación del proyecto.</p>
            </div>
          </div>
        </Card>
      )}
      <p className="text-ink-2">
        Podés vincular una o varias cuentas. Los calendarios compartidos con esa cuenta (por ejemplo, el de Julieta) también aparecen acá. Activá los que quieras ver y
        asignales un integrante: el color del integrante se usa para sus eventos.
      </p>
      <a
        href={demo ? undefined : '/api/auth/google/start?purpose=link'}
        onClick={(e) => demo && (e.preventDefault(), demoGuard())}
        className="inline-flex min-h-14 items-center gap-2 rounded-2xl bg-accent px-5 text-lg font-bold text-accent-ink"
      >
        <Link2 size={22} /> Vincular cuenta de Google
      </a>

      {boot.accounts.map((a) => {
        const cals = boot.calendars.filter((c) => c.account_email === a.email);
        return (
          <Card key={a.id}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-extrabold">{a.email}</div>
                {a.status !== 'ok' ? (
                  <div className="flex items-center gap-1 font-bold text-danger">
                    <AlertTriangle size={16} /> Hay que volver a vincular esta cuenta
                  </div>
                ) : (
                  <div className="text-sm text-ink-3">{cals.filter((c) => c.enabled).length} de {cals.length} calendarios activos</div>
                )}
              </div>
              {a.status !== 'ok' && (
                <a href={`/api/auth/google/start?purpose=link&hint=${encodeURIComponent(a.email)}`} className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-accent px-4 font-bold text-accent-ink">
                  <KeyRound size={18} /> Volver a vincular
                </a>
              )}
              <Button kind="ghost" onClick={() => refreshAccount(a.id)} title="Actualizar lista"><RefreshCw size={20} /></Button>
              <Button kind="ghost" onClick={() => setUnlink(a.id)} title="Desvincular"><Unlink size={20} /></Button>
            </div>
            {unlink === a.id && (
              <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-surface p-3">
                <span className="flex-1 font-bold">¿Desvincular {a.email}? Sus eventos dejan de verse acá (no se borran de Google).</span>
                <Button kind="ghost" onClick={() => setUnlink(null)}>Cancelar</Button>
                <Button kind="danger" onClick={() => removeAccount(a.id)}>Desvincular</Button>
              </div>
            )}
            <div className="space-y-2">
              {cals.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-xl bg-surface p-3">
                  <Toggle checked={c.enabled} onChange={(v) => patch(c.id, { enabled: v })} label={`Mostrar ${c.summary}`} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-lg font-bold">
                      {c.summary} {c.is_primary && <span className="text-sm font-semibold text-ink-3">(principal)</span>}
                    </div>
                    <div className="text-sm text-ink-3">
                      {ROLE[c.access_role] ?? c.access_role}
                      {busyId === c.id && ' · importando…'}
                      {c.enabled && c.last_synced_at && busyId !== c.id && ` · sincronizado ${localTime(new Date(c.last_synced_at), boot.settings.timeZone)}`}
                    </div>
                    {c.last_error && c.enabled && <div className="text-sm font-bold text-danger">{c.last_error}</div>}
                    {c.only_color && (
                      <div className="text-sm font-semibold text-accent">
                        Solo se ven los eventos pintados de {GOOGLE_COLORS.find((g) => g.id === c.only_color)?.name ?? 'ese color'} en Google Calendar
                      </div>
                    )}
                  </div>
                  <select
                    className="min-h-12 rounded-xl border border-line bg-surface-2 px-3 text-base font-bold"
                    value={c.only_color ?? ''}
                    onChange={(e) => patch(c.id, { onlyColor: e.target.value || null })}
                    aria-label={`Qué eventos mostrar de ${c.summary}`}
                  >
                    <option value="">Todos los eventos</option>
                    {GOOGLE_COLORS.map((g) => (
                      <option key={g.id} value={g.id}>Solo color {g.name}</option>
                    ))}
                  </select>
                  <select
                    className="min-h-12 rounded-xl border border-line bg-surface-2 px-3 text-base font-bold"
                    value={c.member_id ?? ''}
                    onChange={(e) => patch(c.id, { memberId: e.target.value ? Number(e.target.value) : null })}
                    aria-label={`Integrante de ${c.summary}`}
                  >
                    <option value="">Sin integrante</option>
                    {boot.members.map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </Card>
        );
      })}
      {boot.accounts.length > 0 && (
        <Button onClick={() => forceSync()}>
          <RefreshCw size={20} /> Sincronizar ahora
        </Button>
      )}
    </div>
  );
}

// Colores de evento de Google Calendar (colorId → nombre en español, como en la app de Google).
const GOOGLE_COLORS = [
  { id: '10', name: 'Albahaca' },
  { id: '2', name: 'Salvia' },
  { id: '7', name: 'Pavo real' },
  { id: '9', name: 'Arándano' },
  { id: '1', name: 'Lavanda' },
  { id: '3', name: 'Uva' },
  { id: '4', name: 'Flamenco' },
  { id: '11', name: 'Tomate' },
  { id: '6', name: 'Mandarina' },
  { id: '5', name: 'Banana' },
  { id: '8', name: 'Grafito' },
];

// ---------------- Usuarios y dispositivos ----------------
interface UserRow { id: number; email: string; name: string | null; role: 'admin' | 'member'; last_login_at: string | null }
interface DeviceRow { id: number; kind: 'user' | 'device'; name: string; email: string | null; created_at: string; last_seen_at: string; current: boolean }

function Access() {
  const demo = useStore((s) => s.demo);
  const tz = useStore((s) => s.boot!.settings.timeZone);
  const me = useStore((s) => s.boot!.principal);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'member'>('member');
  const [code, setCode] = useState<{ code: string; expiresInMin: number } | null>(null);
  const demoGuard = useDemoGuard();
  const load = async () => {
    if (demo) return;
    const [u, d] = await Promise.all([api<{ users: UserRow[] }>('/api/users'), api<{ devices: DeviceRow[] }>('/api/devices')]);
    setUsers(u.users);
    setDevices(d.devices);
  };
  useEffect(() => {
    load().catch((e) => toast(e.message, 'error'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    if (demoGuard()) return;
    try {
      await api('/api/users', { method: 'POST', body: { email, role } });
      setEmail('');
      await load();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const fmt = (iso: string) => {
    const d = new Date(iso);
    return `${d.toLocaleDateString('es-AR', { timeZone: tz, day: 'numeric', month: 'short' })} ${localTime(d, tz)}`;
  };
  const DevIcon = (n: string) => (/tablet|ipad/i.test(n) ? Tablet : /iphone|celular/i.test(n) ? Smartphone : Monitor);
  return (
    <div className="max-w-3xl space-y-6">
      <H>Usuarios y dispositivos</H>
      <Card>
        <div className="mb-1 text-lg font-bold">Vincular la tablet del hogar</div>
        <p className="mb-3 text-ink-2">
          Generá un código y escribilo en la tablet (en la pantalla de inicio, "Vincular este dispositivo con un código"). La tablet queda con sesión permanente,
          puede ver y crear eventos, pero no accede a la configuración ni a las cuentas.
        </p>
        {code ? (
          <div className="flex items-center gap-4">
            <span className="tabular rounded-2xl bg-surface px-5 py-3 text-4xl font-extrabold tracking-[0.3em]">{code.code}</span>
            <span className="text-ink-2">Vence en {code.expiresInMin} minutos</span>
          </div>
        ) : (
          <Button kind="primary" onClick={async () => !demoGuard() && setCode(await api('/api/devices/pair-code', { method: 'POST' }))}>
            Generar código
          </Button>
        )}
      </Card>

      <div>
        <h3 className="mb-2 text-xl font-extrabold">Personas autorizadas</h3>
        <p className="mb-3 text-ink-2">Solo estas cuentas de Google pueden iniciar sesión. Los administradores pueden cambiar la configuración.</p>
        <div className="space-y-2">
          {users.map((u) => (
            <div key={u.id} className="flex items-center gap-3 rounded-xl bg-surface-2 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-lg font-bold">{u.name ?? u.email}</div>
                <div className="truncate text-sm text-ink-3">{u.email} · {u.role === 'admin' ? 'Administrador' : 'Integrante'}{u.last_login_at ? '' : ' · todavía no entró'}</div>
              </div>
              {u.id !== me.userId && (
                <Button kind="ghost" onClick={async () => { await api(`/api/users/${u.id}`, { method: 'DELETE' }); load(); }} title="Quitar acceso">
                  <Trash2 size={20} />
                </Button>
              )}
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <input className={`${inputCls} flex-1`} type="email" placeholder="correo@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className="min-h-14 rounded-2xl border border-line bg-surface-2 px-3 text-lg" value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'member')}>
            <option value="member">Integrante</option>
            <option value="admin">Administrador</option>
          </select>
          <Button kind="primary" onClick={add} disabled={!email.includes('@')}>Agregar</Button>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-xl font-extrabold">Sesiones activas</h3>
        <div className="space-y-2">
          {devices.map((d) => {
            const I = DevIcon(d.name);
            return (
              <div key={d.id} className="flex items-center gap-3 rounded-xl bg-surface-2 p-3">
                <I className="shrink-0 text-ink-3" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-lg font-bold">{d.name}{d.current && ' (este dispositivo)'}</div>
                  <div className="truncate text-sm text-ink-3">
                    {d.kind === 'device' ? 'Dispositivo del hogar' : d.email} · último uso {fmt(d.last_seen_at)}
                  </div>
                </div>
                {!d.current && (
                  <Button kind="danger" onClick={async () => { await api(`/api/devices/${d.id}`, { method: 'DELETE' }); load(); }}>Revocar</Button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------- Este dispositivo ----------------
function ThisDevice() {
  const prefs = usePrefs();
  const demo = useStore((s) => s.demo);
  const principal = useStore((s) => s.boot!.principal);
  const update = useUpdateAvailable();
  const themes: { id: ThemePref; label: string }[] = [
    { id: 'auto', label: 'Automático (según horario)' },
    { id: 'system', label: 'Según el sistema' },
    { id: 'light', label: 'Claro' },
    { id: 'dark', label: 'Oscuro' },
  ];
  const views: { id: ViewName; label: string }[] = [
    { id: 'week', label: 'Semana' },
    { id: 'month', label: 'Mes' },
    { id: 'day', label: 'Día' },
    { id: 'agenda', label: 'Agenda' },
    { id: 'members', label: 'Por integrante' },
  ];
  const fs = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      toast('Este navegador no permite pantalla completa. Instalá la app en la pantalla de inicio.', 'error');
    }
  };
  return (
    <div className="max-w-2xl space-y-5">
      <H>Este dispositivo</H>
      <p className="text-ink-2">
        Sesión: <b>{principal.kind === 'device' ? `dispositivo del hogar "${principal.name}"` : principal.email ?? principal.name}</b>
      </p>
      <Field label="Tema">
        <select className={inputCls} value={prefs.theme} onChange={(e) => setPrefs({ theme: e.target.value as ThemePref })}>
          {themes.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
      </Field>
      <Field label="Tamaño del texto" group>
        <div className="flex gap-2">
          {([1, 1.1, 1.2] as const).map((s, i) => (
            <Button key={s} kind={prefs.textScale === s ? 'primary' : 'secondary'} onClick={() => setPrefs({ textScale: s })}>
              {['Normal', 'Grande', 'Muy grande'][i]}
            </Button>
          ))}
        </div>
      </Field>
      <Field label="Vista inicial en Calendario">
        <select className={inputCls} value={prefs.view} onChange={(e) => setPrefs({ view: e.target.value as ViewName })}>
          {views.map((v) => (
            <option key={v.id} value={v.id}>{v.label}</option>
          ))}
        </select>
      </Field>
      <Field label="Volver a la fecha de hoy tras inactividad">
        <select className={inputCls} value={prefs.returnToTodayMin} onChange={(e) => setPrefs({ returnToTodayMin: Number(e.target.value) })}>
          <option value={0}>Nunca</option>
          <option value={2}>2 minutos</option>
          <option value={5}>5 minutos</option>
          <option value={15}>15 minutos</option>
        </select>
      </Field>
      <div className="flex flex-wrap gap-3">
        <Button onClick={fs}>Pantalla completa</Button>
        {update && <Button kind="primary" onClick={applyUpdate}>Actualizar a la nueva versión</Button>}
        {demo ? (
          import.meta.env.VITE_PREVIEW === '1' ? null : <Button kind="danger" onClick={exitDemo}>Salir del modo demostración</Button>
        ) : (
          <Button kind="danger" onClick={logout}><LogOut size={20} /> Cerrar sesión</Button>
        )}
      </div>
      <p className="text-sm text-ink-3">Versión {__APP_VERSION__}</p>
    </div>
  );
}
