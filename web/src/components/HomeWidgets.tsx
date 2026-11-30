// Widgets de la pantalla de inicio: tareas del día, comidas de hoy, cuentas regresivas y feriados.
// Cada uno se activa o desactiva en Configuración → General → Pantalla de inicio.
import type { ReactNode } from 'react';
import { navigate } from '../lib/router';
import { useStore } from '../lib/store';
import { useOrg } from '../lib/org';
import type { MealsData, SpecialData, TasksData } from '../lib/types';
import { daysBetween, startOfWeek } from '../lib/time';
import { countdownText, kindInfo, upcoming } from '../lib/special';
import { mealsKey, mealsPath, SLOTS } from '../screens/MealsScreen';
import { SPECIAL_KEY, SPECIAL_PATH } from '../screens/SpecialScreen';
import { useRoutines } from '../screens/RoutinesScreen';
import { balanceOf, periodAt, progressOf, routineOnDay } from '../lib/routines';
import { minutesOfDay } from '../lib/time';
import { useMinute } from '../lib/hooks';

function Chip({ onClick, children, label }: { onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button onClick={onClick} aria-label={label} className="inline-flex min-h-11 max-w-[22rem] shrink-0 items-center gap-2 rounded-full bg-surface px-4 text-base font-bold shadow-soft active:scale-[0.97]">
      {children}
    </button>
  );
}

export function HomeWidgets({ today, lead }: { today: string; lead?: ReactNode }) {
  const s = useStore((st) => st.boot!.settings);
  const showTasks = s.modules.tasks && s.widgets.tasks;
  const showMeals = s.modules.meals && s.widgets.meals;
  const showCount = s.modules.special && s.widgets.countdowns;
  const showHol = s.modules.special && s.widgets.holidays;
  const showRoutines = s.modules.routines && s.widgets.routines;
  const showSummary = s.modules.assistant && s.widgets.summary;
  const members = useStore((st) => st.boot!.members);
  const routines = useRoutines(showRoutines);
  const now = useMinute();
  const week = startOfWeek(today);
  const tasks = useOrg<TasksData>('tasks', '/api/tasks', showTasks);
  const meals = useOrg<MealsData>(mealsKey(week), mealsPath(week), showMeals);
  const special = useOrg<SpecialData>(SPECIAL_KEY, SPECIAL_PATH, showCount || showHol);

  const chips: ReactNode[] = [];
  if (showSummary) {
    chips.push(
      <Chip key="summary" onClick={() => navigate('/asistente')} label="Resumen del día y asistente">
        <span aria-hidden>✨</span> <span>Resumen del día</span>
      </Chip>,
    );
  }
  if (showRoutines && routines) {
    const p = periodAt(minutesOfDay(now, s.timeZone));
    for (const m of members) {
      const rs = routines.routines.filter((r) => r.member_id === m.id && routineOnDay(r, today) && (r.period === p || r.period === 'any'));
      if (!rs.length) continue;
      const prog = rs.map((r) => progressOf(routines, r, today)).reduce((a, x) => ({ done: a.done + x.done, total: a.total + x.total }), { done: 0, total: 0 });
      chips.push(
        <Chip key={`r${m.id}`} onClick={() => navigate(`/rutinas?integrante=${m.id}`)} label={`Rutina de ${m.name}`}>
          <span aria-hidden>{rs[0].icon ?? '⭐'}</span>
          <span>{m.name}</span>
          <span className={`tabular shrink-0 ${prog.done >= prog.total ? 'text-[#2f7d4a]' : 'text-accent'}`}>{prog.done >= prog.total ? '¡Lista! 🎉' : `${prog.done}/${prog.total}`}</span>
          <span className="tabular shrink-0 text-ink-2">⭐{balanceOf(routines, m.id).balance}</span>
        </Chip>,
      );
    }
  }
  if (showTasks && tasks) {
    const due = tasks.tasks.filter((t) => t.status === 'open' && t.due_date && t.due_date <= today);
    const late = due.filter((t) => t.due_date! < today).length;
    chips.push(
      <Chip key="tasks" onClick={() => navigate('/tareas')}>
        <span aria-hidden>✅</span>
        {due.length ? (
          <span>
            {due.length} tarea{due.length > 1 ? 's' : ''} para hoy{late ? <span className="text-danger"> · {late} atrasada{late > 1 ? 's' : ''}</span> : null}
          </span>
        ) : (
          <span className="text-ink-2">Tareas al día</span>
        )}
      </Chip>,
    );
  }
  if (showMeals && meals) {
    const todays = SLOTS.filter((x) => x.id === 'almuerzo' || x.id === 'cena')
      .map((x) => ({ x, p: meals.plan.find((p) => p.day === today && p.slot === x.id) }))
      .filter((m) => m.p);
    chips.push(
      <Chip key="meals" onClick={() => navigate('/menu')}>
        {todays.length ? (
          todays.map(({ x, p }) => (
            <span key={x.id} className="inline-flex min-w-0 items-center gap-1">
              <span aria-hidden>{x.emoji}</span>
              <span className="truncate">{p!.text}</span>
            </span>
          ))
        ) : (
          <>
            <span aria-hidden>🍽️</span> <span className="text-ink-2">¿Qué comemos hoy?</span>
          </>
        )}
      </Chip>,
    );
  }
  if (showCount && special) {
    for (const o of upcoming(special.items, today, true).filter((o) => o.days <= 365).slice(0, 3)) {
      chips.push(
        <Chip key={o.item.id} onClick={() => navigate('/fechas')}>
          <span aria-hidden>{o.item.emoji ?? kindInfo(o.item.kind).emoji}</span>
          <span className="truncate">{o.item.title}</span>
          <span className="tabular shrink-0 text-accent">{countdownText(o)}</span>
        </Chip>,
      );
    }
  }
  if (showHol && special) {
    const h = special.holidays.find((x) => x.date >= today && daysBetween(today, x.date) <= 30);
    if (h) {
      chips.push(
        <Chip key="hol" onClick={() => navigate('/fechas')}>
          <span aria-hidden>🎉</span>
          <span className="truncate">{h.title}</span>
          <span className="tabular shrink-0 text-accent">{countdownText({ days: daysBetween(today, h.date), ongoing: false, past: false })}</span>
        </Chip>,
      );
    }
  }
  if (!chips.length) return null;
  return (
    <>
      {lead}
      {chips}
    </>
  );
}
