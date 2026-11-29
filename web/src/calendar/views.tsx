import { Fragment, useEffect, useMemo, useRef } from 'react';
import { useMedia } from '../lib/hooks';
import { Plus } from 'lucide-react';
import type { Member, ViewEvent } from '../lib/types';
import { eventsByDay } from '../lib/viewmodel';
import { addDays, fmtDayNum, fmtLongDate, fmtWeekdayLong, fmtWeekdayShort, hhmm, minutesOfDay, range, startOfMonth, startOfWeek } from '../lib/time';
import { EventCard, memberOf, timeLabel } from './EventCard';
import { colorClass } from '../lib/colors';
import { Avatar } from '../components/ui';

export interface ViewProps {
  anchor: string;
  today: string;
  events: ViewEvent[];
  members: Map<number, Member>;
  onOpen: (e: ViewEvent) => void;
  onCreate: (date: string, startMin?: number) => void;
  onPickDay: (date: string) => void;
  phone: boolean;
  now: Date;
  tz: string;
}

// ---------------- Semana ----------------
export function WeekView(p: ViewProps) {
  const days = range(startOfWeek(p.anchor), 7);
  const byDay = useMemo(() => eventsByDay(p.events, days), [p.events, days[0]]);
  // Columnas angostas (celular acostado, pantallas chicas): tarjetas compactas sin avatar; el color ya identifica.
  const narrow = useMedia('(max-width: 1100px)');
  if (p.phone) return <DayList {...p} days={days} byDay={byDay} showEmpty />;
  return (
    <div className="grid min-h-0 flex-1 grid-cols-7 gap-2 short:gap-1.5">
      {days.map((d) => {
        const list = byDay.get(d) ?? [];
        const isToday = d === p.today;
        const past = d < p.today;
        return (
          <section
            key={d}
            className={`flex min-h-0 flex-col overflow-hidden rounded-3xl ${isToday ? 'bg-today ring-2 ring-accent/60' : 'bg-surface'} shadow-soft`}
            aria-label={fmtLongDate(d)}
          >
            <button onClick={() => p.onPickDay(d)} className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-3 text-left short:gap-1 short:px-2 short:pb-1 short:pt-1.5">
              <span className={`text-base font-bold ${isToday ? 'text-accent' : past ? 'text-ink-3' : 'text-ink-2'}`}>{fmtWeekdayShort(d)}</span>
              <span
                className={`tabular grid h-10 min-w-10 place-items-center rounded-full px-1 text-2xl font-extrabold short:h-8 short:min-w-8 short:text-xl ${
                  isToday ? 'bg-accent text-accent-ink' : past ? 'text-ink-3' : ''
                }`}
              >
                {fmtDayNum(d)}
              </span>
            </button>
            <div
              className={`scroll-y no-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 px-2 pb-2 ${past ? 'opacity-70' : ''}`}
              onClick={() => p.onCreate(d)}
            >
              {list.map((e) => (
                <EventCard key={e.id} e={e} members={p.members} day={d} onOpen={p.onOpen} size={narrow ? 'sm' : 'md'} showAvatar={!narrow} />
              ))}
              <button
                className="mt-auto flex min-h-12 items-center justify-center rounded-xl text-ink-3 opacity-0 transition hover:opacity-100 focus:opacity-100 active:opacity-100"
                aria-label={`Agregar evento el ${fmtLongDate(d)}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  p.onCreate(d);
                }}
              >
                <Plus size={22} />
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------------- Lista por días (celular / agenda) ----------------
function DayList(p: ViewProps & { days: string[]; byDay: Map<string, ViewEvent[]>; showEmpty?: boolean }) {
  const todayRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    todayRef.current?.scrollIntoView({ block: 'start' });
  }, [p.days[0]]);
  const visible = p.days.filter((d) => p.showEmpty || d === p.today || (p.byDay.get(d)?.length ?? 0) > 0);
  return (
    <div className="scroll-y min-h-0 flex-1 space-y-3 pb-24">
      {visible.length === 0 && <div className="rounded-3xl bg-surface p-8 text-center text-xl text-ink-2">No hay eventos en este período.</div>}
      {visible.map((d) => {
        const list = p.byDay.get(d) ?? [];
        const isToday = d === p.today;
        return (
          <div key={d} ref={isToday ? todayRef : undefined} className={`rounded-3xl p-3 shadow-soft sm:p-4 ${isToday ? 'bg-today ring-2 ring-accent/50' : 'bg-surface'}`}>
            <div className="mb-2 flex items-center gap-3">
              <span className={`tabular grid h-11 w-11 place-items-center rounded-full text-xl font-extrabold ${isToday ? 'bg-accent text-accent-ink' : 'bg-surface-2'}`}>
                {fmtDayNum(d)}
              </span>
              <button className="flex-1 text-left" onClick={() => p.onPickDay(d)}>
                <div className="text-lg font-extrabold">{isToday ? 'Hoy' : d === addDays(p.today, 1) ? 'Mañana' : fmtWeekdayLong(d)}</div>
                <div className="text-sm text-ink-2">{fmtLongDate(d)}</div>
              </button>
              <button className="grid h-12 w-12 place-items-center rounded-full text-ink-2 active:bg-surface-2" onClick={() => p.onCreate(d)} aria-label="Agregar evento">
                <Plus size={24} />
              </button>
            </div>
            <div className="space-y-1.5">
              {list.length === 0 && <div className="px-2 py-1 text-ink-3">Sin eventos</div>}
              {list.map((e) => (
                <EventCard key={e.id} e={e} members={p.members} day={d} onOpen={p.onOpen} size="lg" />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AgendaView(p: ViewProps) {
  const days = range(p.anchor, 30);
  const byDay = useMemo(() => eventsByDay(p.events, days), [p.events, days[0]]);
  return <DayList {...p} days={days} byDay={byDay} />;
}

// ---------------- Mes ----------------
export function MonthView(p: ViewProps) {
  const first = startOfMonth(p.anchor);
  const gridStart = startOfWeek(first);
  const weeks = Math.ceil((((new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7) + daysInMonth(first)) / 7);
  const days = range(gridStart, weeks * 7);
  const byDay = useMemo(() => eventsByDay(p.events, days), [p.events, days[0], days.length]);
  const max = p.phone ? 1 : weeks > 5 ? 2 : 3;
  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-3xl bg-surface p-2 shadow-soft">
      <div className="grid grid-cols-7 pb-1">
        {range(gridStart, 7).map((d) => (
          <div key={d} className="text-center text-sm font-bold text-ink-2">
            {fmtWeekdayShort(d)}
          </div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 gap-1" style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}>
        {days.map((d) => {
          const list = byDay.get(d) ?? [];
          const inMonth = d.slice(0, 7) === first.slice(0, 7);
          const isToday = d === p.today;
          return (
            <button
              key={d}
              onClick={() => p.onPickDay(d)}
              className={`flex min-h-0 flex-col overflow-hidden rounded-2xl p-1 text-left transition active:scale-[0.98] ${isToday ? 'bg-today ring-2 ring-accent/60' : 'bg-surface-2'} ${inMonth ? '' : 'opacity-45'}`}
            >
              <span className={`tabular mb-0.5 grid h-8 w-8 place-items-center rounded-full text-lg font-extrabold ${isToday ? 'bg-accent text-accent-ink' : ''}`}>{fmtDayNum(d)}</span>
              <div className="flex min-h-0 flex-col gap-0.5">
                {list.slice(0, max).map((e) => {
                  const m = memberOf(e, p.members);
                  return (
                    <div
                      key={e.id}
                      className={`${colorClass(m?.color)} truncate rounded-md px-1.5 py-0.5 text-xs font-bold sm:text-sm`}
                      style={{ background: e.all_day ? 'var(--m-strong)' : 'var(--m-soft)', color: e.all_day ? 'white' : 'var(--m-ink)' }}
                    >
                      {!e.all_day && d === e.startDay && !p.phone && <span className="tabular opacity-75">{hhmm(e.startMin)} </span>}
                      {e.summary}
                    </div>
                  );
                })}
                {list.length > max && <div className="px-1 text-xs font-bold text-ink-2">+{list.length - max} más</div>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
function daysInMonth(first: string) {
  const [y, m] = first.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// ---------------- Día (grilla horaria) ----------------
const HOUR_PX = 64;

interface Placed {
  e: ViewEvent;
  top: number;
  height: number;
  col: number;
  cols: number;
}
function layoutDay(list: ViewEvent[], day: string): Placed[] {
  const items = list
    .filter((e) => !e.all_day && !(e.startDay < day && e.endDay > day))
    .map((e) => {
      const s = e.startDay < day ? 0 : e.startMin;
      const en = e.endDay > day ? 24 * 60 : e.endMin;
      return { e, s, en: Math.max(en, s + 20) };
    })
    .sort((a, b) => a.s - b.s || b.en - a.en);
  const placed: Placed[] = [];
  let group: { e: ViewEvent; s: number; en: number; col: number }[] = [];
  let groupEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...group.map((g) => g.col + 1));
    for (const g of group) placed.push({ e: g.e, top: (g.s / 60) * HOUR_PX, height: ((g.en - g.s) / 60) * HOUR_PX, col: g.col, cols });
    group = [];
  };
  for (const it of items) {
    if (it.s >= groupEnd && group.length) flush();
    const used = new Set(group.filter((g) => g.en > it.s).map((g) => g.col));
    let col = 0;
    while (used.has(col)) col++;
    group.push({ ...it, col });
    groupEnd = Math.max(groupEnd, it.en);
  }
  if (group.length) flush();
  return placed;
}

export function DayView(p: ViewProps & { startHour: number }) {
  const day = p.anchor;
  const byDay = useMemo(() => eventsByDay(p.events, [day]), [p.events, day]);
  const list = byDay.get(day) ?? [];
  const allDay = list.filter((e) => e.all_day || (e.startDay < day && e.endDay > day));
  const placed = useMemo(() => layoutDay(list, day), [list, day]);
  const scroller = useRef<HTMLDivElement>(null);
  const isToday = day === p.today;
  const nowMin = minutesOfDay(p.now, p.tz);
  useEffect(() => {
    const h = isToday ? Math.max(0, Math.floor(nowMin / 60) - 1) : p.startHour;
    scroller.current?.scrollTo({ top: h * HOUR_PX });
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-3xl bg-surface shadow-soft">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <div className={`text-xl font-extrabold ${isToday ? 'text-accent' : ''}`}>{isToday ? 'Hoy · ' : ''}{fmtLongDate(day)}</div>
        <div className="flex flex-1 flex-wrap gap-1.5">
          {allDay.map((e) => (
            <div key={e.id} className="min-w-40 max-w-xs flex-1">
              <EventCard e={e} members={p.members} day={day} onOpen={p.onOpen} size="sm" />
            </div>
          ))}
        </div>
      </div>
      <div ref={scroller} className="scroll-y relative min-h-0 flex-1">
        <div className="relative" style={{ height: 24 * HOUR_PX }}>
          {Array.from({ length: 24 }, (_, h) => (
            <Fragment key={h}>
              <div className="absolute left-0 right-0 border-t border-line" style={{ top: h * HOUR_PX }} />
              <div className="tabular absolute left-2 w-14 -translate-y-1/2 bg-surface text-right text-sm font-semibold text-ink-3" style={{ top: h * HOUR_PX }}>
                {h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}
              </div>
              <button
                className="absolute left-16 right-0"
                style={{ top: h * HOUR_PX, height: HOUR_PX / 2 }}
                onClick={() => p.onCreate(day, h * 60)}
                aria-label={`Crear evento a las ${h}:00`}
              />
              <button
                className="absolute left-16 right-0"
                style={{ top: h * HOUR_PX + HOUR_PX / 2, height: HOUR_PX / 2 }}
                onClick={() => p.onCreate(day, h * 60 + 30)}
                aria-label={`Crear evento a las ${h}:30`}
              />
            </Fragment>
          ))}
          <div className="pointer-events-none absolute left-16 right-2 top-0 bottom-0">
            {placed.map(({ e, top, height, col, cols }) => {
              const m = memberOf(e, p.members);
              return (
                <button
                  key={e.id}
                  onClick={() => p.onOpen(e)}
                  className={`${colorClass(m?.color)} pointer-events-auto absolute overflow-hidden rounded-xl px-3 py-1.5 text-left active:scale-[0.99] ${e.pending ? 'pending-stripe outline-2 outline-dashed' : ''}`}
                  style={{
                    top: top + 1,
                    height: Math.max(height - 2, 26),
                    left: `calc(${(col / cols) * 100}% + 2px)`,
                    width: `calc(${100 / cols}% - 4px)`,
                    background: 'var(--m-soft)',
                    color: 'var(--m-ink)',
                    borderLeft: '5px solid var(--m-strong)',
                  }}
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-lg font-extrabold leading-tight">{e.summary}</div>
                      {height > 40 && <div className="tabular text-sm font-bold opacity-80">{timeLabel(e, day)}{e.location ? ` · ${e.location}` : ''}</div>}
                    </div>
                    {m && height > 40 && <Avatar member={m} size={26} />}
                  </div>
                </button>
              );
            })}
          </div>
          {isToday && (
            <div className="pointer-events-none absolute left-14 right-0 flex items-center" style={{ top: (nowMin / 60) * HOUR_PX }}>
              <span className="h-3 w-3 rounded-full bg-accent" />
              <span className="h-0.5 flex-1 bg-accent" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------- Por integrante ----------------
export function MembersView(p: ViewProps) {
  const day = p.anchor;
  const byDay = useMemo(() => eventsByDay(p.events, [day]), [p.events, day]);
  const list = byDay.get(day) ?? [];
  const members = [...p.members.values()].sort((a, b) => a.sort - b.sort);
  const unassigned = list.filter((e) => e.memberIds.length === 0);
  const cols = members.map((m) => ({ m, list: list.filter((e) => e.memberIds.includes(m.id)) }));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className={`px-1 text-xl font-extrabold ${day === p.today ? 'text-accent' : ''}`}>{day === p.today ? 'Hoy · ' : ''}{fmtLongDate(day)}</div>
      <div className={`flex min-h-0 flex-1 gap-2 ${p.phone ? 'scroll-y flex-col' : ''}`}>
        {cols.map(({ m, list }) => (
          <section key={m.id} className={`${colorClass(m.color)} flex min-h-0 flex-1 flex-col rounded-3xl bg-surface shadow-soft ${p.phone ? 'flex-none' : 'min-w-0'}`}>
            <div className="flex items-center gap-3 rounded-t-3xl px-4 py-3" style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}>
              <Avatar member={m} size={40} />
              <div className="min-w-0 flex-1 truncate text-xl font-extrabold">{m.name}</div>
              <span className="tabular text-base font-bold opacity-70">{list.length}</span>
            </div>
            <div className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-2" onClick={() => p.onCreate(day)}>
              {list.length === 0 && <div className="p-3 text-center text-ink-3">Libre</div>}
              {list.map((e) => (
                <EventCard key={e.id} e={e} members={p.members} day={day} onOpen={p.onOpen} showAvatar={e.memberIds.length > 1} />
              ))}
            </div>
          </section>
        ))}
        {unassigned.length > 0 && (
          <section className="flex min-h-0 flex-1 flex-col rounded-3xl bg-surface shadow-soft">
            <div className="px-4 py-3 text-xl font-extrabold text-ink-2">Sin asignar</div>
            <div className="scroll-y flex min-h-0 flex-1 flex-col gap-1.5 p-2">
              {unassigned.map((e) => (
                <EventCard key={e.id} e={e} members={p.members} day={day} onOpen={p.onOpen} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
