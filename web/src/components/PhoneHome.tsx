// Inicio en el celular: una tarjeta grande con lo de hoy y, debajo, una tarjeta por sección con un resumen.
// Solo se usa en pantallas angostas (celular vertical); la tablet sigue con la vista de semana pensada para verse de lejos.
import { useMemo, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { navigate } from '../lib/router';
import { useStore } from '../lib/store';
import { useOrg } from '../lib/org';
import { colorClass } from '../lib/colors';
import { eventsByDay } from '../lib/viewmodel';
import { addDays, fmtDayNum, fmtLongDate, fmtWeekdayLong, hhmm, minutesOfDay, range, startOfWeek } from '../lib/time';
import { countdownText, kindInfo, upcoming } from '../lib/special';
import { balanceOf, periodAt, progressOf, routineOnDay } from '../lib/routines';
import { usePhotos } from '../lib/photos';
import { useRoutines } from '../screens/RoutinesScreen';
import { mealsKey, mealsPath, SLOTS } from '../screens/MealsScreen';
import { SPECIAL_KEY, SPECIAL_PATH } from '../screens/SpecialScreen';
import { NAV } from './Shell';
import { Avatar } from './ui';
import { memberOf } from '../calendar/EventCard';
import type { MealsData, Member, ShoppingData, SpecialData, TasksData, ViewEvent } from '../lib/types';

const MAX_TODAY = 5;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function PhoneHome({ today, now, tz, events, members, onOpen, onCalendar }: {
  today: string;
  now: Date;
  tz: string;
  events: ViewEvent[];
  members: Map<number, Member>;
  onOpen: (e: ViewEvent) => void;
  /** Abre el calendario en el día de hoy. */
  onCalendar: () => void;
}) {
  return (
    <div className="scroll-y min-h-0 flex-1 space-y-3 pb-44 pt-1">
      <TodayCard today={today} now={now} tz={tz} events={events} members={members} onOpen={onOpen} onCalendar={onCalendar} />
      <Sections today={today} now={now} tz={tz} events={events} />
    </div>
  );
}

// ---------------- Hoy ----------------
function TodayCard({ today, now, tz, events, members, onOpen, onCalendar }: Parameters<typeof PhoneHome>[0]) {
  const nowMin = minutesOfDay(now, tz);
  const byDay = useMemo(() => eventsByDay(events, range(today, 15)), [events, today]);
  const all = byDay.get(today) ?? [];
  // Un evento con hora que ya terminó hoy se cuenta pero no ocupa lugar.
  const finished = (e: ViewEvent) => !e.all_day && e.endDay === today && e.endMin <= nowMin;
  const pending = all.filter((e) => !finished(e));
  const shown = pending.slice(0, MAX_TODAY);
  const more = pending.length - shown.length;
  const done = all.length - pending.length;
  // Si hoy no queda nada, se muestra lo próximo.
  let next: { day: string; e: ViewEvent } | null = null;
  if (!pending.length) {
    for (let i = 1; i < 15 && !next; i++) {
      const d = addDays(today, i);
      const first = byDay.get(d)?.[0];
      if (first) next = { day: d, e: first };
    }
  }

  return (
    <section className="rounded-[1.75rem] bg-today p-4 shadow-soft ring-2 ring-accent/40" aria-label="Hoy">
      <div className="mb-3 flex items-center gap-3">
        <span className="tabular grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-accent text-3xl font-extrabold text-accent-ink">{fmtDayNum(today)}</span>
        <div className="min-w-0 flex-1">
          <div className="text-2xl font-extrabold leading-tight">Hoy, {fmtWeekdayLong(today).toLowerCase()}</div>
          <div className="truncate text-base font-semibold text-ink-2">
            {all.length ? plural(all.length, 'evento', 'eventos') : 'Sin eventos'}
            {done > 0 && ` · ${plural(done, 'terminado', 'terminados')}`}
          </div>
        </div>
      </div>

      <div className="space-y-2">
        {shown.map((e) => (
          <TodayRow key={e.id} e={e} m={memberOf(e, members)} now={!e.all_day && (e.startDay < today || e.startMin <= nowMin) && (e.endDay > today || e.endMin > nowMin)} today={today} onOpen={onOpen} />
        ))}
        {!pending.length && (
          <div className="rounded-2xl bg-surface px-4 py-3">
            <div className="text-lg font-extrabold">{all.length ? 'Por hoy no queda nada más' : 'Día libre 🌿'}</div>
            {next && (
              <button className="mt-1 block w-full truncate text-left text-base font-semibold text-ink-2" onClick={() => onOpen(next.e)}>
                Próximo: {next.day === addDays(today, 1) ? 'mañana' : fmtLongDate(next.day).toLowerCase()}
                {!next.e.all_day && next.e.startDay === next.day ? ` ${hhmm(next.e.startMin)}` : ''} · {next.e.summary}
              </button>
            )}
          </div>
        )}
      </div>

      <button className="mt-3 flex min-h-11 w-full items-center justify-between rounded-2xl px-1 text-base font-bold text-accent" onClick={onCalendar}>
        <span>{more > 0 ? `${plural(more, 'evento más', 'eventos más')} hoy` : 'Ver el calendario'}</span>
        <ChevronRight size={22} aria-hidden />
      </button>
    </section>
  );
}

function TodayRow({ e, m, now, today, onOpen }: { e: ViewEvent; m: Member | undefined; now: boolean; today: string; onOpen: (e: ViewEvent) => void }) {
  let when: string;
  if (e.all_day || (e.startDay < today && e.endDay > today)) when = 'Todo el día';
  else if (e.startDay < today) when = `Hasta las ${hhmm(e.endMin)}`;
  else if (e.endDay > today) when = `Desde las ${hhmm(e.startMin)}`;
  else when = `${hhmm(e.startMin)} – ${hhmm(e.endMin)}`;
  return (
    <button
      onClick={() => onOpen(e)}
      className={`${colorClass(m?.color)} flex w-full items-center gap-3 overflow-hidden rounded-2xl bg-surface py-2.5 pl-3 pr-3 text-left active:scale-[0.98]`}
      style={{ boxShadow: 'inset 6px 0 0 var(--m-strong)' }}
    >
      <div className="min-w-0 flex-1 pl-2">
        <div className="truncate text-lg font-extrabold leading-snug">{e.summary}</div>
        <div className="tabular flex items-center gap-2 text-[0.95rem] font-semibold text-ink-2">
          {now && (
            <span className="rounded-full px-2 text-xs font-extrabold uppercase tracking-wide" style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}>
              Ahora
            </span>
          )}
          <span className="truncate">
            {when}
            {m ? ` · ${m.name}` : ''}
          </span>
        </div>
      </div>
      {m && <Avatar member={m} size={34} />}
    </button>
  );
}

// ---------------- Secciones ----------------
function Sections({ today, now, tz, events }: { today: string; now: Date; tz: string; events: ViewEvent[] }) {
  const s = useStore((st) => st.boot!.settings);
  const allMembers = useStore((st) => st.boot!.members);
  const mod = s.modules;
  const week = startOfWeek(today);
  const tasks = useOrg<TasksData>('tasks', '/api/tasks', mod.tasks);
  const shopping = useOrg<ShoppingData>('shopping', '/api/shopping', mod.shopping);
  const meals = useOrg<MealsData>(mealsKey(week), mealsPath(week), mod.meals);
  const special = useOrg<SpecialData>(SPECIAL_KEY, SPECIAL_PATH, mod.special);
  const routines = useRoutines(mod.routines);
  const photos = usePhotos(mod.photos);
  const loading = <span className="text-ink-3">Cargando…</span>;

  const summary: Record<string, ReactNode> = {};

  {
    const days = range(addDays(today, 1), 7);
    const ids = new Set<string | number>();
    const byDay = eventsByDay(events, days);
    for (const d of days) for (const e of byDay.get(d) ?? []) ids.add(e.id);
    summary['/calendario'] = ids.size ? `${plural(ids.size, 'evento', 'eventos')} en los próximos 7 días` : 'Semana tranquila por delante';
  }

  if (mod.tasks) {
    if (!tasks) summary['/tareas'] = loading;
    else {
      const open = tasks.tasks.filter((t) => t.status === 'open');
      const due = open.filter((t) => t.due_date && t.due_date <= today);
      const late = due.filter((t) => t.due_date! < today).length;
      summary['/tareas'] = due.length ? (
        <>
          {plural(due.length, 'para hoy', 'para hoy')}
          {late > 0 && <span className="font-bold text-danger"> · {plural(late, 'atrasada', 'atrasadas')}</span>}
        </>
      ) : open.length ? (
        `Nada para hoy · ${plural(open.length, 'pendiente', 'pendientes')}`
      ) : (
        'Todo hecho ✔'
      );
    }
  }

  if (mod.shopping) {
    if (!shopping) summary['/compras'] = loading;
    else {
      const missing = shopping.items.filter((i) => !i.checked);
      const lists = new Set(missing.map((i) => i.list_id)).size;
      summary['/compras'] = missing.length
        ? `${plural(missing.length, 'cosa', 'cosas')} por comprar${lists > 1 ? ` en ${lists} listas` : ''}`
        : 'No falta nada';
    }
  }

  if (mod.meals) {
    if (!meals) summary['/menu'] = loading;
    else {
      const todays = SLOTS.filter((x) => x.id === 'almuerzo' || x.id === 'cena')
        .map((x) => meals.plan.find((p) => p.day === today && p.slot === x.id))
        .filter((p) => p != null);
      summary['/menu'] = todays.length ? `Hoy: ${todays.map((p) => p.text).join(' · ')}` : '¿Qué comemos hoy?';
    }
  }

  if (mod.special) {
    if (!special) summary['/fechas'] = loading;
    else {
      const o = upcoming(special.items, today)[0];
      const h = special.holidays.find((x) => x.date >= today);
      if (o && o.days <= 365) summary['/fechas'] = `${o.item.emoji ?? kindInfo(o.item.kind).emoji} ${o.item.title} · ${countdownText(o).toLowerCase()}`;
      else if (h) summary['/fechas'] = `🎉 ${h.title}`;
      else summary['/fechas'] = 'Cumpleaños y fechas importantes';
    }
  }

  if (mod.routines) {
    if (!routines) summary['/rutinas'] = loading;
    else {
      const p = periodAt(minutesOfDay(now, tz));
      const parts: string[] = [];
      for (const m of allMembers) {
        const rs = routines.routines.filter((r) => r.member_id === m.id && routineOnDay(r, today) && (r.period === p || r.period === 'any'));
        if (!rs.length) continue;
        const prog = rs.map((r) => progressOf(routines, r, today)).reduce((a, x) => ({ done: a.done + x.done, total: a.total + x.total }), { done: 0, total: 0 });
        parts.push(`${m.name} ${prog.done >= prog.total ? '✔' : `${prog.done}/${prog.total}`} · ⭐${balanceOf(routines, m.id).balance}`);
      }
      summary['/rutinas'] = parts.length ? parts.join(' · ') : 'Nada para este momento del día';
    }
  }

  if (mod.photos) {
    if (!photos) summary['/fotos'] = loading;
    else summary['/fotos'] = photos.photos.length ? `${plural(photos.photos.length, 'foto', 'fotos')}${photos.albums.length ? ` · ${plural(photos.albums.length, 'álbum', 'álbumes')}` : ''}` : 'Subí las primeras fotos';
  }

  if (mod.assistant) summary['/asistente'] = 'Resumen del día y preguntas';

  const items = NAV.filter((n) => n.path !== '/' && (!('module' in n) || mod[n.module as keyof typeof mod]));
  return (
    <nav className="grid grid-cols-2 gap-3" aria-label="Secciones">
      {items.map(({ path, label, Icon }) => (
        <button
          key={path}
          onClick={() => navigate(path)}
          className="flex min-h-[7.25rem] flex-col items-stretch gap-1.5 rounded-3xl bg-surface p-4 text-left shadow-soft active:scale-[0.98]"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-lg font-extrabold leading-tight">{label}</span>
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent" aria-hidden>
              <Icon size={22} strokeWidth={2.2} />
            </span>
          </span>
          <span className="line-clamp-3 text-[0.95rem] font-semibold leading-snug text-ink-2">{summary[path]}</span>
        </button>
      ))}
    </nav>
  );
}
