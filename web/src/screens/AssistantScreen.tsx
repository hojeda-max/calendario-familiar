// Asistente familiar: agendar con una frase, resumen del día (también en voz alta), superposiciones de
// eventos y sugerencias (completar el menú, lista del súper desde el menú, ideas de comidas con IA).
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarPlus, ChefHat, ChevronRight, Lightbulb, ListChecks, Mic, Settings2, ShoppingCart, Sparkles, Volume2, Wand2 } from 'lucide-react';
import { loadRange, toast, useStore } from '../lib/store';
import { orgChange, uid, useOrg } from '../lib/org';
import { getPrefs } from '../lib/prefs';
import { navigate } from '../lib/router';
import { useMinute } from '../lib/hooks';
import { useViewEvents } from '../lib/viewmodel';
import { api } from '../lib/api';
import { daySummary, mealFillPlan, overlaps, takeShared } from '../lib/assistant';
import { canDictate, canSpeak, speak, stopSpeaking } from '../lib/speech';
import { catalogKey, guessCategory } from '../lib/shopping';
import { addDays, fmtLongDate, hhmm, localDate, minutesOfDay, startOfWeek, zonedToUtc } from '../lib/time';
import type { EventInput, MealsData, SavedMeal, ShoppingData, SpecialData, TasksData } from '../lib/types';
import { useWeather } from '../components/Weather';
import { Button, Sheet } from '../components/ui';
import { ModuleScreen, ScreenTitle, Segmented } from '../components/common';
import { QuickAdd } from '../components/QuickAdd';
import { EventForm } from '../calendar/EventSheets';
import { mealsKey, mealsPath, SLOTS } from './MealsScreen';
import { SPECIAL_KEY, SPECIAL_PATH } from './SpecialScreen';
import { addShoppingItem } from './ShoppingScreen';
import { useRoutines } from './RoutinesScreen';

export function useDaySummary(day: string) {
  const boot = useStore((s) => s.boot)!;
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const today = localDate(now, tz);
  const m = boot.settings.modules;
  const events = useViewEvents();
  const weather = useWeather();
  const tasks = useOrg<TasksData>('tasks', '/api/tasks', m.tasks);
  const week = startOfWeek(day);
  const meals = useOrg<MealsData>(mealsKey(week), mealsPath(week), m.meals);
  const special = useOrg<SpecialData>(SPECIAL_KEY, SPECIAL_PATH, m.special);
  const routines = useRoutines(m.routines);
  return useMemo(
    () => daySummary({ boot, day, today, nowMin: minutesOfDay(now, tz), events, weather, tasks, meals, special, routines }),
    [boot, day, today, now, tz, events, weather, tasks, meals, special, routines],
  );
}

export function AssistantScreen() {
  const boot = useStore((s) => s.boot)!;
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const today = localDate(now, tz);
  const [which, setWhich] = useState<'today' | 'tomorrow'>(minutesOfDay(now, tz) >= 19 * 60 ? 'tomorrow' : 'today');
  const day = which === 'today' ? today : addDays(today, 1);
  const summary = useDaySummary(day);
  const events = useViewEvents();
  const [quick, setQuick] = useState(false);
  const [shared, setShared] = useState<{ text: string; file?: File } | null>(null);
  const [form, setForm] = useState<Partial<EventInput> | null>(null);
  const [speaking, setSpeaking] = useState(false);

  // Asegura los eventos de las próximas dos semanas (para superposiciones), aunque no se haya abierto el calendario.
  useEffect(() => {
    loadRange(zonedToUtc(addDays(today, -1), '00:00', tz).toISOString(), zonedToUtc(addDays(today, 15), '00:00', tz).toISOString());
  }, [today]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stopSpeaking(), []);
  // Llegó algo compartido desde otra app (nota de voz, captura o texto): se abre directo para agendarlo.
  useEffect(() => {
    if (!new URLSearchParams(location.search).has('compartir')) return;
    history.replaceState(history.state, '', '/asistente');
    takeShared().then((sh) => {
      if (!sh) return toast('No llegó nada para agendar. Probá compartir de nuevo.', 'info');
      setShared(sh);
      setQuick(true);
    });
  }, []);
  const ov = useMemo(() => overlaps(events, boot, today, addDays(today, 14)), [events, boot, today]);

  return (
    <ModuleScreen
      toolbar={
        <>
          <ScreenTitle>Asistente</ScreenTitle>
          {boot.principal.role === 'admin' && (
            <Button kind="ghost" onClick={() => navigate('/configuracion/asistente')}>
              <Settings2 size={20} /> Automatizaciones
            </Button>
          )}
        </>
      }
    >
      <div className="mx-auto grid max-w-6xl gap-4 lg:grid-cols-2">
        {/* Agendar con una frase */}
        <button
          onClick={() => setQuick(true)}
          className="flex min-h-24 items-center gap-4 rounded-3xl bg-accent px-5 py-4 text-left text-accent-ink shadow-soft active:scale-[0.99] lg:col-span-2"
        >
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white/20">{canDictate() ? <Mic size={30} /> : <Wand2 size={30} />}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-2xl font-extrabold">Agendar con una frase</span>
            <span className="block text-lg opacity-90">“Mañana Magnolia tiene pediatra a las 16:30”{boot.ai ? ' · o desde una foto o captura' : ''}</span>
          </span>
          <ChevronRight size={28} />
        </button>

        {/* Resumen */}
        <section className="rounded-3xl bg-surface p-4 shadow-soft sm:p-5">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-2xl font-extrabold">Resumen</h2>
            <Segmented
              value={which}
              onChange={setWhich}
              options={[
                { id: 'today', label: 'Hoy' },
                { id: 'tomorrow', label: 'Mañana' },
              ]}
            />
            {canSpeak() && (
              <Button
                kind="secondary"
                onClick={() => {
                  if (speaking) {
                    stopSpeaking();
                    setSpeaking(false);
                    return;
                  }
                  speak(`${summary.title}. ${summary.speech}`);
                  setSpeaking(true);
                  setTimeout(() => setSpeaking(false), 12_000);
                }}
                title="Escuchar el resumen"
              >
                <Volume2 size={20} /> {speaking ? 'Detener' : 'Escuchar'}
              </Button>
            )}
          </div>
          <div className="mb-2 text-lg font-bold text-accent">{summary.title}</div>
          <ul className="space-y-1.5">
            {summary.lines.map((l, i) => (
              <li key={i}>
                <button
                  disabled={!l.to}
                  onClick={() => l.to && navigate(l.to)}
                  className={`flex w-full items-start gap-3 rounded-xl px-2 py-1.5 text-left text-lg ${l.to ? 'active:bg-surface-2' : ''} ${l.tone === 'warn' ? 'font-bold text-danger' : l.tone === 'good' ? 'font-bold text-[#2f7d4a]' : ''}`}
                >
                  <span className="w-7 shrink-0 text-center" aria-hidden>{l.icon}</span>
                  <span className="min-w-0 flex-1">{l.text}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <div className="space-y-4">
          {/* Superposiciones */}
          <section className="rounded-3xl bg-surface p-4 shadow-soft sm:p-5">
            <h2 className="mb-3 flex items-center gap-2 text-2xl font-extrabold">
              <AlertTriangle size={24} className={ov.length ? 'text-danger' : 'text-ink-3'} /> Superposiciones
            </h2>
            {ov.length === 0 ? (
              <p className="text-lg text-ink-2">Nadie tiene dos cosas al mismo tiempo en las próximas dos semanas. 👌</p>
            ) : (
              <ul className="space-y-2">
                {ov.slice(0, 8).map(({ a, b, day: d }) => (
                  <li key={`${a.id}-${b.id}`} className="rounded-2xl bg-surface-2 px-3 py-2 text-lg">
                    <span className="font-bold">{d === today ? 'Hoy' : d === addDays(today, 1) ? 'Mañana' : fmtLongDate(d)}</span>
                    <span className="block text-ink-2">
                      {hhmm(a.startMin)} {a.summary} ↔ {hhmm(b.startMin)} {b.summary}
                      {' · '}
                      {[...new Set([...a.memberIds, ...b.memberIds])].map((id) => boot.members.find((m) => m.id === id)?.name).filter(Boolean).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Suggestions today={today} />
        </div>
      </div>

      <QuickAdd
        open={quick}
        initialText={shared?.text}
        initialFile={shared?.file}
        onClose={() => {
          setQuick(false);
          setShared(null);
        }}
        onAdjust={(d) => {
          setQuick(false);
          setShared(null);
          setForm(d);
        }}
      />
      <EventForm target={form ? { ev: null, scope: 'single', draft: form } : null} onClose={() => setForm(null)} today={today} />
    </ModuleScreen>
  );
}

function Suggestions({ today }: { today: string }) {
  const boot = useStore((s) => s.boot)!;
  const m = boot.settings.modules;
  const week = startOfWeek(today);
  const meals = useOrg<MealsData>(mealsKey(week), mealsPath(week), m.meals);
  const shopping = useOrg<ShoppingData>('shopping', '/api/shopping', m.shopping);
  const tasks = useOrg<TasksData>('tasks', '/api/tasks', m.tasks);
  const [fill, setFill] = useState(false);
  const [ideas, setIdeas] = useState(false);

  const fillPlan = meals ? mealFillPlan(meals, week, today) : [];
  // Ingredientes de lo planificado desde hoy que no están en la lista.
  const missing = useMemo(() => {
    if (!meals || !shopping) return [];
    const list = shopping.lists.find((l) => l.id === getPrefs().shoppingList) ?? shopping.lists[0];
    if (!list) return [];
    const have = new Set(shopping.items.filter((i) => i.list_id === list.id && !i.checked).map((i) => catalogKey(i.name)));
    const out = new Map<string, string>();
    for (const p of meals.plan.filter((p) => p.day >= today && p.meal_id)) {
      for (const ing of meals.saved.find((s) => s.id === p.meal_id)?.ingredients ?? []) {
        const k = catalogKey(ing);
        if (!have.has(k) && !out.has(k)) out.set(k, ing);
      }
    }
    return [...out.values()];
  }, [meals, shopping, today]);
  const late = (tasks?.tasks ?? []).filter((t) => t.status === 'open' && t.due_date && t.due_date < today);

  const addMissing = () => {
    if (!shopping) return;
    const list = shopping.lists.find((l) => l.id === getPrefs().shoppingList) ?? shopping.lists[0];
    const known = new Map(shopping.catalog.map((c) => [c.key, c.category]));
    for (const name of missing) addShoppingItem(list.id, name, '', guessCategory(name, known));
    toast(`${missing.length} ingrediente${missing.length > 1 ? 's' : ''} agregado${missing.length > 1 ? 's' : ''} a ${list.name}`, 'ok');
  };

  const items: { key: string; icon: React.ReactNode; title: string; text: string; action?: React.ReactNode }[] = [];
  if (m.meals && meals && fillPlan.length)
    items.push({
      key: 'fill',
      icon: <ChefHat size={26} />,
      title: 'Completar el menú de la semana',
      text: `Hay ${fillPlan.length} comida${fillPlan.length > 1 ? 's' : ''} sin planificar. Puedo proponer platos de sus comidas frecuentes.`,
      action: <Button onClick={() => setFill(true)}>Ver propuesta</Button>,
    });
  if (m.meals && meals && !meals.saved.length)
    items.push({ key: 'saved', icon: <ChefHat size={26} />, title: 'Guardá sus comidas frecuentes', text: 'Con sus platos de siempre puedo completar el menú y la lista del súper solo.', action: <Button onClick={() => navigate('/menu')}>Ir al menú</Button> });
  if (m.shopping && missing.length)
    items.push({
      key: 'shop',
      icon: <ShoppingCart size={26} />,
      title: 'Lista del súper desde el menú',
      text: `Faltan ${missing.length} ingrediente${missing.length > 1 ? 's' : ''} de lo que planificaron: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''}.`,
      action: <Button onClick={addMissing}>Agregar</Button>,
    });
  if (m.tasks && late.length)
    items.push({ key: 'late', icon: <ListChecks size={26} />, title: `${late.length} tarea${late.length > 1 ? 's' : ''} atrasada${late.length > 1 ? 's' : ''}`, text: late.slice(0, 3).map((t) => t.title).join(', '), action: <Button onClick={() => navigate('/tareas')}>Ver</Button> });
  if (boot.ai && m.meals)
    items.push({ key: 'ideas', icon: <Sparkles size={26} />, title: 'Ideas de comidas nuevas', text: 'La IA propone platos caseros distintos de los que ya comen, con sus ingredientes.', action: <Button onClick={() => setIdeas(true)}>Pedir ideas</Button> });

  return (
    <section className="rounded-3xl bg-surface p-4 shadow-soft sm:p-5">
      <h2 className="mb-3 flex items-center gap-2 text-2xl font-extrabold"><Lightbulb size={24} className="text-accent" /> Sugerencias</h2>
      {items.length === 0 ? (
        <p className="text-lg text-ink-2">Todo en orden por ahora. ✨</p>
      ) : (
        <ul className="space-y-3">
          {items.map((s) => (
            <li key={s.key} className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface-2 p-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">{s.icon}</span>
              <span className="min-w-[12rem] flex-1">
                <span className="block text-lg font-bold">{s.title}</span>
                <span className="block text-ink-2">{s.text}</span>
              </span>
              {s.action}
            </li>
          ))}
        </ul>
      )}
      {fill && meals && <FillMenu plan={fillPlan} weekKey={mealsKey(week)} onClose={() => setFill(false)} />}
      {ideas && <MealIdeas weekKey={mealsKey(week)} onClose={() => setIdeas(false)} />}
    </section>
  );
}

function FillMenu({ plan, weekKey, onClose }: { plan: ReturnType<typeof mealFillPlan>; weekKey: string; onClose: () => void }) {
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const k = (p: (typeof plan)[number]) => `${p.day}|${p.slot}`;
  const apply = () => {
    const chosen = plan.filter((p) => !skip.has(k(p)));
    for (const p of chosen) {
      orgChange<MealsData>(weekKey, 'PUT', '/api/meals/plan', { day: p.day, slot: p.slot, text: p.meal.name, mealId: p.meal.id }, p.meal.name, (d) => ({
        ...d,
        plan: [...d.plan.filter((x) => !(x.day === p.day && x.slot === p.slot)), { day: p.day, slot: p.slot, text: p.meal.name, meal_id: p.meal.id }],
      }));
    }
    toast(`Menú completado: ${chosen.length} comida${chosen.length === 1 ? '' : 's'}`, 'ok');
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Propuesta de menú"
      footer={
        <>
          <Button kind="ghost" onClick={onClose}>Cancelar</Button>
          <Button kind="primary" onClick={apply}><CalendarPlus size={20} /> Usar esta propuesta</Button>
        </>
      }
    >
      <p className="mb-3 text-lg text-ink-2">Tocá una comida para dejarla afuera. Se priorizan las que no comieron hace poco.</p>
      <div className="space-y-2">
        {plan
          .slice()
          .sort((a, b) => a.day.localeCompare(b.day) || a.slot.localeCompare(b.slot))
          .map((p) => {
            const off = skip.has(k(p));
            const slot = SLOTS.find((s) => s.id === p.slot)!;
            return (
              <button
                key={k(p)}
                onClick={() => setSkip((s) => {
                  const n = new Set(s);
                  if (n.has(k(p))) n.delete(k(p));
                  else n.add(k(p));
                  return n;
                })}
                className={`flex w-full items-center gap-3 rounded-2xl bg-surface-2 p-3 text-left ${off ? 'opacity-40 line-through' : ''}`}
              >
                <span className="w-32 shrink-0 text-base font-bold text-ink-2">{fmtLongDate(p.day).split(',')[0]} · {slot.emoji}</span>
                <span className="text-lg font-bold">{p.meal.emoji ? `${p.meal.emoji} ` : ''}{p.meal.name}</span>
              </button>
            );
          })}
      </div>
    </Sheet>
  );
}

function MealIdeas({ weekKey, onClose }: { weekKey: string; onClose: () => void }) {
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [ideas, setIdeas] = useState<{ name: string; emoji: string; slot: 'almuerzo' | 'cena'; ingredients: string[] }[] | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const ask = async () => {
    setBusy(true);
    try {
      const r = await api<{ ideas: NonNullable<typeof ideas> }>('/api/assistant/meal-ideas', { method: 'POST', body: { count: 6, hint: hint.trim() || undefined }, timeoutMs: 60_000 });
      setIdeas(r.ideas);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    ask();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (i: NonNullable<typeof ideas>[number]) => {
    const id = uid();
    const meal: SavedMeal = { id, name: i.name, emoji: i.emoji, slots: [i.slot], ingredients: i.ingredients, uses: 0 };
    orgChange<MealsData>(weekKey, 'PUT', `/api/meals/saved/${id}`, { name: i.name, emoji: i.emoji, slots: [i.slot], ingredients: i.ingredients }, i.name, (d) => ({ ...d, saved: [...d.saved, meal] }));
    setSaved((s) => new Set(s).add(i.name));
    toast(`Guardada en comidas frecuentes: ${i.name}`, 'ok');
  };
  return (
    <Sheet open onClose={onClose} wide title={<span className="inline-flex items-center gap-2"><Sparkles className="text-accent" /> Ideas de comidas</span>}>
      <div className="mb-4 flex gap-2">
        <input className="min-h-12 min-w-0 flex-1 rounded-2xl border border-line bg-surface-2 px-4 text-lg outline-none focus:border-accent" placeholder="Opcional: algo con pollo, rápido, sin horno…" value={hint} maxLength={200} onChange={(e) => setHint(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask()} />
        <Button onClick={ask} disabled={busy}>{busy ? 'Pensando…' : 'Otras ideas'}</Button>
      </div>
      {!ideas ? (
        <p className="py-6 text-center text-lg text-ink-2">Pensando ideas… 🍳</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {ideas.map((i) => (
            <div key={i.name} className="rounded-2xl bg-surface-2 p-3">
              <div className="flex items-center gap-2 text-xl font-extrabold">
                <span className="text-3xl" aria-hidden>{i.emoji}</span> {i.name}
              </div>
              <div className="mt-1 text-sm font-bold uppercase text-ink-3">{i.slot}</div>
              <div className="mt-1 text-ink-2">{i.ingredients.join(', ')}</div>
              <div className="mt-2">
                {saved.has(i.name) ? (
                  <span className="font-bold text-[#2f7d4a]">✓ Guardada</span>
                ) : (
                  <Button onClick={() => save(i)}>Guardar en comidas frecuentes</Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="mt-4 text-sm text-ink-3">Cada pedido es una consulta a la IA (centavos de dólar).</p>
    </Sheet>
  );
}
