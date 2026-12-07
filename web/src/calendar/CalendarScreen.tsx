import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, SlidersHorizontal, CalendarSearch, WandSparkles } from 'lucide-react';
import { QuickAdd } from '../components/QuickAdd';
import { loadRange, useStore } from '../lib/store';
import { getPrefs, setPrefs, usePrefs, type ViewName } from '../lib/prefs';
import { useViewEvents } from '../lib/viewmodel';
import { useIdle, useMedia, useMinute } from '../lib/hooks';
import { addDays, addMonths, fmtDayMonth, fmtLongDate, fmtMonthYear, fmtRangeTitle, localDate, startOfMonth, startOfWeek, zonedToUtc } from '../lib/time';
import type { ViewEvent } from '../lib/types';
import { colorClass } from '../lib/colors';
import { Avatar, Button, Sheet, Toggle } from '../components/ui';
import { AgendaView, DayView, MembersView, MonthView, WeekView } from './views';
import { EventDetail, EventForm, type FormTarget } from './EventSheets';
import { HomeWidgets } from '../components/HomeWidgets';
import { PhoneHome } from '../components/PhoneHome';
import { navigate } from '../lib/router';
import { useOrg } from '../lib/org';
import type { SpecialData, SpecialDate } from '../lib/types';
import { kindInfo, occurrencesInRange } from '../lib/special';
import { SPECIAL_KEY, SPECIAL_PATH, SpecialForm } from '../screens/SpecialScreen';

const SPECIAL_PREFIX = 'special:';

/** Las Fechas especiales (cumpleaños, aniversarios, viajes…) como eventos de todo el día, solo para mostrar. */
function specialViewEvents(items: SpecialDate[], from: string, to: string, hiddenMembers: number[]): ViewEvent[] {
  const hidden = new Set(hiddenMembers);
  const out: ViewEvent[] = [];
  for (const item of items) {
    if (item.member_id != null && hidden.has(item.member_id)) continue;
    for (const o of occurrencesInRange(item, from, to)) {
      const emoji = item.emoji || kindInfo(item.kind).emoji;
      const summary = `${emoji} ${item.title}${o.age != null ? ` (${o.age})` : ''}`;
      out.push({
        id: `${SPECIAL_PREFIX}${item.id}:${o.start}`,
        calendar_id: -1,
        google_id: '',
        ical_uid: null,
        recurring_event_id: null,
        summary,
        description: null,
        location: null,
        all_day: true,
        start_at: `${o.start}T00:00:00Z`,
        end_at: `${addDays(o.end, 1)}T00:00:00Z`,
        start_date: o.start,
        end_date: addDays(o.end, 1),
        original_start: null,
        etag: null,
        html_link: null,
        editable: false,
        reminders: null,
        series_recurrence: null,
        memberIds: item.member_id != null ? [item.member_id] : [],
        calendarIds: [],
        startDay: o.start,
        endDay: o.end,
        startMin: 0,
        endMin: 24 * 60,
      });
    }
  }
  return out;
}

const VIEWS: { id: ViewName; label: string }[] = [
  { id: 'week', label: 'Semana' },
  { id: 'month', label: 'Mes' },
  { id: 'day', label: 'Día' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'members', label: 'Integrantes' },
];

function rangeFor(view: ViewName, anchor: string): [string, string] {
  switch (view) {
    case 'week':
      return [startOfWeek(anchor), addDays(startOfWeek(anchor), 7)];
    case 'month': {
      const s = startOfWeek(startOfMonth(anchor));
      return [s, addDays(s, 42)];
    }
    case 'agenda':
      return [anchor, addDays(anchor, 30)];
    default:
      return [anchor, addDays(anchor, 1)];
  }
}

function step(view: ViewName, anchor: string, dir: number) {
  if (view === 'week') return addDays(anchor, 7 * dir);
  if (view === 'month') return addMonths(startOfMonth(anchor), dir);
  if (view === 'agenda') return addDays(anchor, 30 * dir);
  return addDays(anchor, dir);
}

function title(view: ViewName, anchor: string, phone: boolean) {
  if (phone && view === 'agenda') return fmtDayMonth(anchor);
  if (view === 'week') {
    const s = startOfWeek(anchor);
    return fmtRangeTitle(s, addDays(s, 6));
  }
  if (view === 'month') return fmtMonthYear(anchor);
  if (view === 'agenda') return `Desde el ${fmtLongDate(anchor).toLowerCase()}`;
  return fmtLongDate(anchor);
}

export function CalendarScreen({ home = false }: { home?: boolean }) {
  const boot = useStore((s) => s.boot)!;
  const tz = boot.settings.timeZone;
  const prefs = usePrefs();
  const phone = useMedia('(max-width: 640px)');
  const now = useMinute();
  const today = localDate(now, tz);
  const [anchor, setAnchor] = useState(today);
  const view: ViewName = home ? (phone ? 'agenda' : 'week') : prefs.view;
  const calEvents = useViewEvents();
  const showSpecial = boot.settings.modules.special;
  const special = useOrg<SpecialData>(SPECIAL_KEY, SPECIAL_PATH, showSpecial);
  const [editSpecial, setEditSpecial] = useState<SpecialDate | null>(null);
  const members = useMemo(() => new Map(boot.members.map((m) => [m.id, m])), [boot.members]);

  const [detail, setDetail] = useState<ViewEvent | null>(null);
  const [form, setForm] = useState<FormTarget | null>(null);
  const [quick, setQuick] = useState(false);
  const [filters, setFilters] = useState(false);

  // Si cambió el día (medianoche) y se estaba mirando "hoy", avanzar solo.
  const prevToday = useRef(today);
  useEffect(() => {
    if (prevToday.current !== today) {
      setAnchor((a) => (a === prevToday.current ? today : a));
      prevToday.current = today;
    }
  }, [today]);

  // Tras un rato sin uso, volver a hoy (útil en la tablet de la cocina).
  const backToToday = useCallback(() => {
    if (!detail && !form && !editSpecial) setAnchor(localDate(new Date(), tz));
  }, [detail, form, editSpecial, tz]);
  useIdle(prefs.returnToTodayMin, backToToday);

  const phoneHome = home && phone;
  // El inicio del celular siempre muestra hoy, aunque el calendario haya quedado en otro mes.
  const [rs, re] = rangeFor(view, phoneHome ? today : anchor);
  const events = useMemo(() => {
    if (!showSpecial || !special?.items.length) return calEvents;
    // Un evento destacado con cuenta regresiva ya está en el calendario: no se repite.
    const norm = (t: string) => t.trim().toLowerCase();
    const existing = new Set(calEvents.map((e) => `${e.startDay}|${norm(e.summary)}`));
    const extra = specialViewEvents(special.items, rs, re, prefs.hiddenMembers).filter((v) => {
      const item = special.items.find((x) => v.id.toString().startsWith(`${SPECIAL_PREFIX}${x.id}:`));
      return !item || !existing.has(`${v.startDay}|${norm(item.title)}`);
    });
    return [...extra, ...calEvents];
  }, [calEvents, showSpecial, special, rs, re, prefs.hiddenMembers]);
  const openEvent = useCallback(
    (e: ViewEvent) => {
      if (typeof e.id === 'string' && e.id.startsWith(SPECIAL_PREFIX)) {
        const id = e.id.slice(SPECIAL_PREFIX.length).split(':')[0];
        const item = special?.items.find((x) => x.id === id);
        if (item) setEditSpecial(item);
        return;
      }
      setDetail(e);
    },
    [special],
  );
  useEffect(() => {
    loadRange(zonedToUtc(rs, '00:00', tz).toISOString(), zonedToUtc(re, '00:00', tz).toISOString());
  }, [rs, re, tz]);

  // Gestos: deslizar horizontalmente para avanzar/retroceder.
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s || view === 'agenda') return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.8 && Date.now() - s.t < 600) setAnchor((a) => step(view, a, dx < 0 ? 1 : -1));
  };

  const dateInput = useRef<HTMLInputElement>(null);
  const hiddenMembers = new Set(prefs.hiddenMembers);
  const visibleCalendars = boot.calendars.filter((c) => c.enabled);
  const filterCount = prefs.hiddenMembers.length + prefs.hiddenCalendars.filter((id) => visibleCalendars.some((c) => c.id === id)).length;

  // Fecha propuesta para un evento nuevo: hoy si está en pantalla; si no, el primer día visible.
  const defaultDate = today >= rs && today < re ? today : view === 'month' ? startOfMonth(anchor) : view === 'week' ? rs : anchor;

  const common = {
    anchor,
    today,
    events,
    members,
    onOpen: openEvent,
    onCreate: (date: string, startMin?: number) => setForm({ ev: null, scope: 'single', date, startMin }),
    onPickDay: (d: string) => {
      setAnchor(d);
      if (!home) setPrefs({ view: 'day' });
    },
    phone,
    now,
    tz,
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-2 px-2 sm:px-0 short:gap-1.5">
      {/* Inicio en celular: tarjeta de hoy y una tarjeta por sección */}
      {phoneHome && (
        <PhoneHome today={today} now={now} tz={tz} events={events} members={members}
          onOpen={openEvent}
          onCalendar={() => {
            // El calendario conserva el día que se estaba mirando: desde Inicio se abre siempre en hoy.
            setAnchor(today);
            navigate('/calendario');
          }}
        />
      )}
      {!phoneHome && (
        <>
        {/* Barra de herramientas */}
        <div className="flex flex-wrap items-center gap-2 short:gap-1.5">
          <div className="flex flex-1 items-center justify-between gap-1 rounded-2xl bg-surface p-1 shadow-soft sm:flex-none short:p-0.5">
            <button className="grid h-12 w-12 place-items-center rounded-xl active:bg-surface-2 short:h-10 short:w-10" onClick={() => setAnchor((a) => step(view, a, -1))} aria-label="Anterior">
              <ChevronLeft size={28} />
            </button>
            <button
              className={`h-12 rounded-xl px-4 text-lg font-extrabold short:h-10 short:px-3 ${anchor === today ? 'text-ink-3' : 'bg-accent-soft text-accent'}`}
              onClick={() => setAnchor(today)}
            >
              Hoy
            </button>
            <button className="grid h-12 w-12 place-items-center rounded-xl active:bg-surface-2 short:h-10 short:w-10" onClick={() => setAnchor((a) => step(view, a, 1))} aria-label="Siguiente">
              <ChevronRight size={28} />
            </button>
          </div>
          <button className="relative order-first flex min-h-12 w-full min-w-0 items-center gap-2 rounded-2xl px-2 text-left sm:order-none sm:w-auto sm:flex-1 short:min-h-10" onClick={() => dateInput.current?.showPicker?.() ?? dateInput.current?.click()}>
            <span className="truncate text-xl font-extrabold sm:text-2xl short:!text-lg">{title(view, anchor, phone)}</span>
            <CalendarSearch size={20} className="shrink-0 text-ink-3" aria-hidden />
            <input
              ref={dateInput}
              type="date"
              className="pointer-events-none absolute inset-0 opacity-0"
              tabIndex={-1}
              aria-label="Elegir fecha"
              value={anchor}
              onChange={(e) => e.target.value && setAnchor(e.target.value)}
            />
          </button>
          {!home && (
            <div className="no-scrollbar order-last flex w-full overflow-x-auto rounded-2xl bg-surface p-1 shadow-soft lg:order-none lg:w-auto">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  onClick={() => setPrefs({ view: v.id })}
                  className={`h-11 flex-1 whitespace-nowrap rounded-xl px-3 text-base font-bold transition short:h-9 ${view === v.id ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
                >
                  {v.label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => setFilters(true)}
            className="relative grid h-14 w-14 place-items-center rounded-2xl bg-surface shadow-soft active:scale-95 short:h-11 short:w-11"
            aria-label="Filtrar integrantes y calendarios"
          >
            <SlidersHorizontal size={24} />
            {filterCount > 0 && <span className="absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-accent text-xs font-bold text-accent-ink">{filterCount}</span>}
          </button>
          <button
            onClick={() => setQuick(true)}
            className="hidden h-14 w-14 place-items-center rounded-2xl bg-accent-soft text-accent shadow-soft active:scale-95 sm:grid short:h-11 short:w-11"
            aria-label="Agendar con una frase"
            title="Agendar con una frase (escribir o dictar)"
          >
            <WandSparkles size={26} />
          </button>
          <span className="hidden sm:block">
            <Button kind="primary" className="h-14 short:h-11" onClick={() => setForm({ ev: null, scope: 'single', date: defaultDate })}>
              <Plus size={24} /> Evento
            </Button>
          </span>
        </div>

        {/* Filtro rápido por integrante (y, en Inicio, los widgets a continuación) */}
        {!phone && boot.members.length > 0 && (
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1 short:hidden">
            {boot.members.map((m) => {
              const off = hiddenMembers.has(m.id);
              return (
                <button
                  key={m.id}
                  onClick={() => setPrefs({ hiddenMembers: off ? prefs.hiddenMembers.filter((x) => x !== m.id) : [...prefs.hiddenMembers, m.id] })}
                  className={`${colorClass(m.color)} inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-4 text-base font-bold transition ${off ? 'opacity-40 grayscale' : ''}`}
                  style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}
                  aria-pressed={!off}
                >
                  <Avatar member={m} size={32} /> {m.name}
                </button>
              );
            })}
            {home && <HomeWidgets today={today} lead={<span className="mx-1 w-px shrink-0 self-stretch bg-line" aria-hidden />} />}
          </div>
        )}

        <div
          className={`flex min-h-0 flex-1 flex-col ${view === 'month' ? 'short:min-h-[26rem]' : view === 'agenda' ? '' : 'short:min-h-[15rem]'}`}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          {view === 'week' && <WeekView {...common} />}
          {view === 'month' && <MonthView {...common} />}
          {view === 'day' && <DayView {...common} startHour={getPrefs().dayViewStart} />}
          {view === 'agenda' && <AgendaView {...common} />}
          {view === 'members' && <MembersView {...common} />}
          {boot.calendars.filter((c) => c.enabled).length === 0 && <EmptyCalendarsHint />}
        </div>
        </>
      )}

      {/* Botones flotantes en celular */}
      <button
        onClick={() => setQuick(true)}
        className="fixed bottom-44 right-6 z-30 grid h-14 w-14 place-items-center rounded-full bg-surface text-accent shadow-xl active:scale-95 sm:hidden"
        aria-label="Agendar con una frase"
      >
        <WandSparkles size={26} />
      </button>
      <button
        onClick={() => setForm({ ev: null, scope: 'single', date: defaultDate })}
        className="fixed bottom-24 right-5 z-30 grid h-16 w-16 place-items-center rounded-full bg-accent text-accent-ink shadow-xl active:scale-95 sm:hidden"
        aria-label="Nuevo evento"
      >
        <Plus size={32} />
      </button>

      <EventDetail
        ev={detail}
        onClose={() => setDetail(null)}
        onEdit={(ev, scope) => {
          setDetail(null);
          setForm({ ev, scope });
        }}
      />
      <EventForm target={form} onClose={() => setForm(null)} today={today} />
      <QuickAdd
        open={quick}
        onClose={() => setQuick(false)}
        onAdjust={(draft) => {
          setQuick(false);
          setForm({ ev: null, scope: 'single', draft });
        }}
      />
      <SpecialForm item={editSpecial} onClose={() => setEditSpecial(null)} members={boot.members} today={today} />
      <FilterSheet open={filters} onClose={() => setFilters(false)} />
    </div>
  );
}

function EmptyCalendarsHint() {
  const role = useStore((s) => s.boot?.principal.role);
  const demo = useStore((s) => s.demo);
  if (demo) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1/3 flex justify-center px-4">
      <div className="pointer-events-auto max-w-lg rounded-3xl bg-surface p-6 text-center shadow-xl">
        <div className="text-2xl font-extrabold">Todavía no hay calendarios</div>
        <p className="mt-2 text-lg text-ink-2">
          {role === 'admin'
            ? 'Vinculá una cuenta de Google y elegí qué calendarios mostrar.'
            : 'Pedile a un administrador que vincule una cuenta de Google.'}
        </p>
        {role === 'admin' && (
          <a href="/configuracion/calendarios" className="mt-4 inline-flex min-h-12 items-center rounded-2xl bg-accent px-5 text-lg font-bold text-accent-ink">
            Ir a Calendarios
          </a>
        )}
      </div>
    </div>
  );
}

function FilterSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const boot = useStore((s) => s.boot)!;
  const prefs = usePrefs();
  const cals = boot.calendars.filter((c) => c.enabled);
  const members = new Map(boot.members.map((m) => [m.id, m]));
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Qué mostrar"
      footer={
        <>
          <Button kind="ghost" onClick={() => setPrefs({ hiddenMembers: [], hiddenCalendars: [] })}>Mostrar todo</Button>
          <Button kind="primary" onClick={onClose}>Listo</Button>
        </>
      }
    >
      <p className="mb-3 text-ink-2">Estas preferencias se guardan solo en este dispositivo.</p>
      <h3 className="mb-2 text-lg font-extrabold">Integrantes</h3>
      <div className="mb-5 space-y-2">
        {boot.members.map((m) => {
          const on = !prefs.hiddenMembers.includes(m.id);
          return (
            <div key={m.id} className="flex items-center gap-3 rounded-2xl bg-surface-2 px-3 py-2">
              <Avatar member={m} size={36} />
              <span className="flex-1 text-lg font-bold">{m.name}</span>
              <Toggle checked={on} label={m.name} onChange={(v) => setPrefs({ hiddenMembers: v ? prefs.hiddenMembers.filter((x) => x !== m.id) : [...prefs.hiddenMembers, m.id] })} />
            </div>
          );
        })}
      </div>
      <h3 className="mb-2 text-lg font-extrabold">Calendarios</h3>
      <div className="space-y-2">
        {cals.length === 0 && <p className="text-ink-3">No hay calendarios habilitados.</p>}
        {cals.map((c) => {
          const on = !prefs.hiddenCalendars.includes(c.id);
          const m = c.member_id ? members.get(c.member_id) : undefined;
          return (
            <div key={c.id} className="flex items-center gap-3 rounded-2xl bg-surface-2 px-3 py-2">
              <span className={`${colorClass(m?.color)} h-6 w-6 rounded-full`} style={{ background: 'var(--m-strong)' }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-bold">{c.summary}</span>
                <span className="block truncate text-sm text-ink-3">{m ? m.name : 'Sin integrante'} · {c.account_email}</span>
              </span>
              <Toggle checked={on} label={c.summary} onChange={(v) => setPrefs({ hiddenCalendars: v ? prefs.hiddenCalendars.filter((x) => x !== c.id) : [...prefs.hiddenCalendars, c.id] })} />
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}
