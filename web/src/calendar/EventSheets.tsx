import { useMemo, useState } from 'react';
import { Bell, CalendarDays, Clock, ExternalLink, MapPin, Pencil, Repeat, Trash2, AlignLeft, Lock, PartyPopper } from 'lucide-react';
import type { Calendar, CalEvent, EventInput, Member, ViewEvent } from '../lib/types';
import { createEvent, deleteEvent, todayStr, updateEvent, useStore } from '../lib/store';
import { SpecialForm } from '../screens/SpecialScreen';
import { addDays, fmtFullDate, hhmm, pad } from '../lib/time';
import { colorClass } from '../lib/colors';
import { Avatar, Button, Field, inputCls, Sheet, Toggle } from '../components/ui';
import { timeLabel } from './EventCard';

// ---------- Utilidades ----------
const REC_LABELS: Record<EventInput['recurrence'], string> = {
  none: 'No se repite',
  daily: 'Todos los días',
  weekly: 'Todas las semanas',
  weekdays: 'Días hábiles (lunes a viernes)',
  monthly: 'Todos los meses',
  yearly: 'Todos los años',
  keep: 'Repetición personalizada (se mantiene)',
};

export function classifyRecurrence(rec: string[] | null | undefined): EventInput['recurrence'] {
  const r = rec?.find((x) => x.startsWith('RRULE:'));
  if (!r) return 'none';
  const rule = r.slice(6);
  const parts = Object.fromEntries(rule.split(';').map((kv) => kv.split('=')));
  const extra = Object.keys(parts).filter((k) => !['FREQ', 'BYDAY', 'WKST'].includes(k));
  if (extra.length || rec!.length > 1) return 'keep';
  if (parts.FREQ === 'DAILY' && !parts.BYDAY) return 'daily';
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === 'MO,TU,WE,TH,FR') return 'weekdays';
  if (parts.FREQ === 'WEEKLY' && (!parts.BYDAY || !parts.BYDAY.includes(','))) return 'weekly';
  if (parts.FREQ === 'MONTHLY' && !parts.BYDAY) return 'monthly';
  if (parts.FREQ === 'YEARLY' && !parts.BYDAY) return 'yearly';
  return 'keep';
}

const REMINDERS: { v: EventInput['reminder']; label: string }[] = [
  { v: 'default', label: 'Predeterminado de Google' },
  { v: 'none', label: 'Sin recordatorio' },
  { v: 0, label: 'A la hora del evento' },
  { v: 10, label: '10 minutos antes' },
  { v: 30, label: '30 minutos antes' },
  { v: 60, label: '1 hora antes' },
  { v: 120, label: '2 horas antes' },
  { v: 1440, label: '1 día antes' },
];
function reminderOf(ev: CalEvent | null): EventInput['reminder'] {
  const r = ev?.reminders;
  if (!r || r.useDefault) return 'default';
  if (!r.overrides?.length) return 'none';
  return r.overrides[0].minutes;
}
function reminderLabel(ev: CalEvent) {
  const v = reminderOf(ev);
  return REMINDERS.find((r) => r.v === v)?.label ?? `${v} minutos antes`;
}

/** Quita HTML de las descripciones de Google y deja texto plano. */
function plain(html: string) {
  const d = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n'), 'text/html');
  return (d.body.textContent ?? '').trim();
}

const writable = (c: Calendar) => c.enabled && (c.access_role === 'owner' || c.access_role === 'writer');

// ---------- Detalle ----------
export function EventDetail({ ev, onClose, onEdit }: { ev: ViewEvent | null; onClose: () => void; onEdit: (ev: ViewEvent, scope: 'single' | 'all') => void }) {
  const boot = useStore((s) => s.boot)!;
  const [ask, setAsk] = useState<null | 'edit' | 'delete'>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [highlight, setHighlight] = useState(false);
  if (!ev) return null;
  if (highlight) {
    // Destacar el evento con una cuenta regresiva (se guarda como fecha especial).
    return (
      <SpecialForm
        item={{ title: ev.summary, kind: 'event', date: ev.startDay, end_date: ev.endDay !== ev.startDay ? ev.endDay : null, yearly: false, member_id: ev.memberIds[0] ?? null, countdown: true }}
        onClose={() => {
          setHighlight(false);
          onClose();
        }}
        members={boot.members}
        today={todayStr()}
      />
    );
  }
  const members = new Map(boot.members.map((m) => [m.id, m]));
  const cals = ev.calendarIds.map((id) => boot.calendars.find((c) => c.id === id)).filter(Boolean) as Calendar[];
  const mainCal = boot.calendars.find((c) => c.id === ev.calendar_id);
  const canDelete = mainCal ? mainCal.access_role === 'owner' || mainCal.access_role === 'writer' : false;
  const isSeries = Boolean(ev.recurring_event_id);
  const m = ev.memberIds.length ? members.get(ev.memberIds[0]) : undefined;
  const dateText =
    ev.startDay === ev.endDay ? fmtFullDate(ev.startDay) : `${fmtFullDate(ev.startDay)} al ${fmtFullDate(ev.endDay)}`;
  const close = () => {
    setAsk(null);
    setConfirmDelete(false);
    onClose();
  };
  const doDelete = async (scope: 'single' | 'all') => {
    setBusy(true);
    const ok = await deleteEvent(ev, scope);
    setBusy(false);
    if (ok) close();
  };

  return (
    <Sheet
      open
      onClose={close}
      title={
        <div className={`${colorClass(m?.color)} flex items-center gap-3`}>
          <span className="h-10 w-2 shrink-0 rounded-full" style={{ background: 'var(--m-strong)' }} />
          <span className="min-w-0 break-words">{ev.summary}</span>
        </div>
      }
      footer={
        ev.pending ? (
          <span className="text-ink-2">Este cambio está pendiente de envío. Se podrá editar cuando vuelva la conexión.</span>
        ) : ask ? (
          <div className="flex w-full flex-col gap-2">
            <div className="text-lg font-bold">{ask === 'edit' ? '¿Qué querés modificar?' : '¿Qué querés eliminar?'}</div>
            <div className="flex flex-wrap gap-2">
              <Button kind={ask === 'delete' ? 'danger' : 'primary'} disabled={busy} onClick={() => (ask === 'edit' ? onEdit(ev, 'single') : doDelete('single'))}>
                Solo este evento
              </Button>
              <Button kind={ask === 'delete' ? 'danger' : 'secondary'} disabled={busy} onClick={() => (ask === 'edit' ? onEdit(ev, 'all') : doDelete('all'))}>
                Todos los de la serie
              </Button>
              <Button kind="ghost" onClick={() => setAsk(null)}>Cancelar</Button>
            </div>
          </div>
        ) : confirmDelete ? (
          <>
            <span className="mr-auto text-lg font-bold">¿Eliminar este evento?</span>
            <Button kind="ghost" onClick={() => setConfirmDelete(false)}>Cancelar</Button>
            <Button kind="danger" disabled={busy} onClick={() => doDelete('single')}>
              <Trash2 size={20} /> Eliminar
            </Button>
          </>
        ) : (
          <>
            {ev.html_link && (
              <a href={ev.html_link} target="_blank" rel="noreferrer" className="mr-auto inline-flex items-center gap-1 text-base font-semibold text-ink-2">
                <ExternalLink size={18} /> Ver en Google
              </a>
            )}
            {canDelete && (
              <Button kind="danger" onClick={() => (isSeries ? setAsk('delete') : setConfirmDelete(true))}>
                <Trash2 size={20} /> Eliminar
              </Button>
            )}
            {ev.editable ? (
              <Button kind="primary" onClick={() => (isSeries ? setAsk('edit') : onEdit(ev, 'single'))}>
                <Pencil size={20} /> Editar
              </Button>
            ) : (
              <span className="inline-flex items-center gap-1 text-ink-2">
                <Lock size={18} /> Solo lectura
              </span>
            )}
          </>
        )
      }
    >
      <div className="space-y-4 text-lg">
        <Row icon={<CalendarDays size={22} />}>{dateText}</Row>
        <Row icon={<Clock size={22} />}>{ev.all_day ? 'Todo el día' : timeLabel(ev)}</Row>
        {isSeries && <Row icon={<Repeat size={22} />}>{REC_LABELS[classifyRecurrence(ev.series_recurrence)] ?? 'Se repite'}</Row>}
        {ev.location && (
          <Row icon={<MapPin size={22} />}>
            <a className="underline decoration-line underline-offset-4" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}`}>
              {ev.location}
            </a>
          </Row>
        )}
        {!ev.pending && <Row icon={<Bell size={22} />}>{reminderLabel(ev)}</Row>}
        {ev.description && (
          <Row icon={<AlignLeft size={22} />}>
            <div className="whitespace-pre-wrap break-words select-text">{plain(ev.description)}</div>
          </Row>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {ev.memberIds.map((id) => {
            const mm = members.get(id);
            return (
              <span key={id} className={`${colorClass(mm?.color)} inline-flex items-center gap-2 rounded-full py-1 pl-1 pr-4 font-bold`} style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}>
                <Avatar member={mm} size={30} /> {mm?.name}
              </span>
            );
          })}
        </div>
        <div className="text-base text-ink-3">Calendario: {cals.map((c) => c.summary).join(', ')}</div>
        {boot.settings.modules.special && !ev.pending && ev.endDay >= todayStr() && (
          <button onClick={() => setHighlight(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-base font-bold text-ink-2 active:scale-95">
            <PartyPopper size={20} className="text-accent" /> Destacar con cuenta regresiva
          </button>
        )}
      </div>
    </Sheet>
  );
}

function Row({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 text-ink-3">{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

// ---------- Formulario ----------
export interface FormTarget {
  ev: ViewEvent | null; // null = nuevo
  scope: 'single' | 'all';
  date?: string;
  startMin?: number;
  memberId?: number;
  /** Borrador ya completado (por ejemplo, desde una frase o una captura). */
  draft?: Partial<EventInput>;
}

function TimeSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [h, m] = value.split(':');
  const mins = useMemo(() => {
    const base = Array.from({ length: 12 }, (_, i) => pad(i * 5));
    return base.includes(m) ? base : [...base, m].sort();
  }, [m]);
  const sel = 'min-h-14 rounded-2xl border border-line bg-surface-2 px-3 text-2xl font-bold tabular outline-none focus:border-accent';
  return (
    <div className="flex items-center gap-1" aria-label={label}>
      <select className={sel} value={h} onChange={(e) => onChange(`${e.target.value}:${m}`)} aria-label={`${label}: hora`}>
        {Array.from({ length: 24 }, (_, i) => pad(i)).map((x) => (
          <option key={x} value={x}>{x}</option>
        ))}
      </select>
      <span className="text-2xl font-bold">:</span>
      <select className={sel} value={m} onChange={(e) => onChange(`${h}:${e.target.value}`)} aria-label={`${label}: minutos`}>
        {mins.map((x) => (
          <option key={x} value={x}>{x}</option>
        ))}
      </select>
    </div>
  );
}

export function EventForm({ target, onClose, today }: { target: FormTarget | null; onClose: () => void; today: string }) {
  if (!target) return null;
  return <EventFormInner key={String(target.ev?.id ?? 'new') + target.scope} target={target} onClose={onClose} today={today} />;
}

function EventFormInner({ target, onClose, today }: { target: FormTarget; onClose: () => void; today: string }) {
  const boot = useStore((s) => s.boot)!;
  const ev = target.ev;
  const writableCals = boot.calendars.filter(writable);
  const members = boot.members.filter((m) => writableCals.some((c) => c.member_id === m.id));
  const memberCal = (mid: number) => writableCals.find((c) => c.member_id === mid && c.is_primary) ?? writableCals.find((c) => c.member_id === mid);

  const initial = useMemo(() => {
    if (ev) {
      const allDay = ev.all_day;
      return {
        calendarId: ev.calendar_id,
        summary: ev.summary,
        allDay,
        startDate: ev.startDay,
        endDate: ev.endDay,
        startTime: allDay ? '09:00' : hhmm(ev.startMin),
        endTime: allDay ? '10:00' : hhmm(Math.min(ev.endMin, 24 * 60 - 1)),
        location: ev.location ?? '',
        description: ev.description ? plain(ev.description) : '',
        recurrence: ev.recurring_event_id ? classifyRecurrence(ev.series_recurrence) : 'none',
        reminder: reminderOf(ev),
      } as EventInput;
    }
    const date = target.date ?? today;
    let start = target.startMin;
    if (start === undefined) {
      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      start = date === today ? Math.min(Math.ceil((nowMin + 1) / 30) * 30, 23 * 60) : 9 * 60;
    }
    const end = Math.min(start + 60, 23 * 60 + 55);
    const defMember = target.memberId ?? members[0]?.id;
    const cal = (defMember !== undefined && memberCal(defMember)) || writableCals[0];
    return {
      calendarId: cal?.id ?? 0,
      summary: '',
      allDay: false,
      startDate: date,
      endDate: date,
      startTime: hhmm(start),
      endTime: hhmm(end),
      location: '',
      description: '',
      recurrence: 'none',
      reminder: 'default',
      ...(target.draft ?? {}),
    } as EventInput;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const [f, setF] = useState<EventInput>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = (p: Partial<EventInput>) => setF((x) => ({ ...x, ...p }));
  const selectedCal = boot.calendars.find((c) => c.id === f.calendarId);
  const selectedMember = selectedCal?.member_id ?? null;
  const memberCals = selectedMember != null ? writableCals.filter((c) => c.member_id === selectedMember) : [];
  const otherCals = writableCals.filter((c) => c.member_id == null);
  const isInstance = Boolean(ev?.recurring_event_id);
  const showRecurrence = !isInstance || target.scope === 'all';
  const lockCalendar = isInstance; // mover series entre calendarios se hace desde Google

  if (!writableCals.length) {
    return (
      <Sheet open onClose={onClose} title="Nuevo evento">
        <p className="text-lg text-ink-2">
          Todavía no hay calendarios de Google con permiso de escritura habilitados. Un administrador puede vincular una cuenta y elegir calendarios en
          Configuración → Calendarios.
        </p>
      </Sheet>
    );
  }

  const submit = async () => {
    setErr(null);
    if (!f.summary.trim()) return setErr('Escribí un título');
    if (f.endDate < f.startDate) return setErr('La fecha de fin no puede ser anterior al inicio');
    if (!f.allDay && `${f.endDate}T${f.endTime}` <= `${f.startDate}T${f.startTime}`) return setErr('La hora de finalización debe ser posterior al inicio');
    setBusy(true);
    const input: EventInput = { ...f, summary: f.summary.trim(), startTime: f.allDay ? undefined : f.startTime, endTime: f.allDay ? undefined : f.endTime };
    const ok = ev ? await updateEvent(ev, input, target.scope) : await createEvent(input);
    setBusy(false);
    if (ok) onClose();
  };

  const chip = 'inline-flex min-h-14 items-center gap-2 rounded-full border-2 py-1 pl-1 pr-5 text-lg font-bold transition active:scale-95';

  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title={ev ? (target.scope === 'all' ? 'Editar toda la serie' : 'Editar evento') : 'Nuevo evento'}
      footer={
        <>
          {err && <span className="mr-auto text-lg font-bold text-danger">{err}</span>}
          <Button kind="ghost" onClick={onClose}>Cancelar</Button>
          <Button kind="primary" onClick={submit} disabled={busy} className="min-w-40">
            {busy ? 'Guardando…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <input
          className={`${inputCls} min-h-16 text-2xl font-bold`}
          placeholder="¿Qué hay que agendar?"
          value={f.summary}
          onChange={(e) => up({ summary: e.target.value })}
          autoFocus={!ev}
          enterKeyHint="done"
          maxLength={300}
        />

        <Field label="¿Para quién es?" group>
          <div className="flex flex-wrap gap-2">
            {members.map((m: Member) => {
              const active = selectedMember === m.id;
              return (
                <button
                  type="button"
                  key={m.id}
                  disabled={lockCalendar && !active}
                  onClick={() => {
                    const c = memberCal(m.id);
                    if (c) up({ calendarId: c.id });
                  }}
                  className={`${colorClass(m.color)} ${chip} disabled:opacity-40`}
                  style={{ borderColor: active ? 'var(--m-strong)' : 'transparent', background: 'var(--m-soft)', color: 'var(--m-ink)' }}
                  aria-pressed={active}
                >
                  <Avatar member={m} size={44} /> {m.name}
                </button>
              );
            })}
          </div>
        </Field>
        {(memberCals.length > 1 || otherCals.length > 0 || selectedMember == null) && (
          <Field label="Calendario">
            <select className={inputCls} value={f.calendarId} disabled={lockCalendar} onChange={(e) => up({ calendarId: Number(e.target.value) })}>
              {(memberCals.length ? memberCals : []).map((c) => (
                <option key={c.id} value={c.id}>{c.summary}</option>
              ))}
              {otherCals.length > 0 && (
                <optgroup label="Otros calendarios">
                  {otherCals.map((c) => (
                    <option key={c.id} value={c.id}>{c.summary}</option>
                  ))}
                </optgroup>
              )}
              {selectedMember == null && !otherCals.some((c) => c.id === f.calendarId) && selectedCal && <option value={selectedCal.id}>{selectedCal.summary}</option>}
            </select>
          </Field>
        )}

        <div className="flex items-center justify-between rounded-2xl bg-surface-2 px-4 py-3">
          <span className="text-lg font-bold">Todo el día</span>
          <Toggle checked={f.allDay} onChange={(v) => up({ allDay: v })} label="Todo el día" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field group label={f.allDay ? 'Desde' : 'Comienza'} hint={isInstance && target.scope === 'all' ? 'En la serie se conserva la fecha de inicio original.' : undefined}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Fecha de inicio"
                className={`${inputCls} w-auto flex-1`}
                value={f.startDate}
                disabled={isInstance && target.scope === 'all'}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  const diff = (Date.parse(f.endDate) - Date.parse(f.startDate)) / 864e5;
                  up({ startDate: v, endDate: addDays(v, Math.max(0, diff)) });
                }}
              />
              {!f.allDay && (
                <TimeSelect
                  label="Hora de inicio"
                  value={f.startTime!}
                  onChange={(v) => {
                    // Mantiene la duración al mover el inicio.
                    const [sh, sm] = f.startTime!.split(':').map(Number);
                    const [eh, em] = f.endTime!.split(':').map(Number);
                    const [nh, nm] = v.split(':').map(Number);
                    const dur = eh * 60 + em - (sh * 60 + sm);
                    const ne = nh * 60 + nm + (dur > 0 ? dur : 60);
                    up(f.startDate === f.endDate && ne < 24 * 60 ? { startTime: v, endTime: hhmm(ne) } : { startTime: v });
                  }}
                />
              )}
            </div>
          </Field>
          <Field group label={f.allDay ? 'Hasta' : 'Termina'}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                aria-label="Fecha de finalización"
                className={`${inputCls} w-auto flex-1`}
                value={f.endDate}
                min={f.startDate}
                disabled={isInstance && target.scope === 'all'}
                onChange={(e) => e.target.value && up({ endDate: e.target.value })}
              />
              {!f.allDay && <TimeSelect label="Hora de finalización" value={f.endTime!} onChange={(v) => up({ endTime: v })} />}
            </div>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {showRecurrence && (
            <Field label="Repetición">
              <select className={inputCls} value={f.recurrence} onChange={(e) => up({ recurrence: e.target.value as EventInput['recurrence'] })}>
                {(Object.keys(REC_LABELS) as EventInput['recurrence'][])
                  .filter((k) => k !== 'keep' || f.recurrence === 'keep' || initial.recurrence === 'keep')
                  .map((k) => (
                    <option key={k} value={k}>{REC_LABELS[k]}</option>
                  ))}
              </select>
            </Field>
          )}
          <Field label="Recordatorio">
            <select className={inputCls} value={String(f.reminder)} onChange={(e) => {
              const v = e.target.value;
              up({ reminder: v === 'default' || v === 'none' ? v : Number(v) });
            }}>
              {REMINDERS.map((r) => (
                <option key={String(r.v)} value={String(r.v)}>{r.label}</option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Ubicación">
          <input className={inputCls} value={f.location} onChange={(e) => up({ location: e.target.value })} placeholder="Opcional" maxLength={500} />
        </Field>
        <Field label="Notas">
          <textarea className={`${inputCls} min-h-28 py-3`} value={f.description} onChange={(e) => up({ description: e.target.value })} placeholder="Opcional" maxLength={8000} />
        </Field>
      </form>
    </Sheet>
  );
}
