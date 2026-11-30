import { useMemo, useState } from 'react';
import { BookmarkPlus, Check, ChefHat, ChevronLeft, ChevronRight, Pencil, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { useStore, toast } from '../lib/store';
import { orgChange, uid, useOrg } from '../lib/org';
import { getPrefs } from '../lib/prefs';
import { useMedia, useMinute } from '../lib/hooks';
import type { MealSlot, MealsData, PlannedMeal, SavedMeal, ShoppingData } from '../lib/types';
import { addDays, fmtDayNum, fmtLongDate, fmtRangeTitle, fmtWeekdayShort, localDate, range, startOfWeek } from '../lib/time';
import { catalogKey, guessCategory } from '../lib/shopping';
import { Button, Field, inputCls, Sheet, Toggle } from '../components/ui';
import { EmojiGrid, ModuleScreen, ScreenTitle } from '../components/common';
import { addShoppingItem } from './ShoppingScreen';

export const SLOTS: { id: MealSlot; label: string; emoji: string }[] = [
  { id: 'desayuno', label: 'Desayuno', emoji: '☕' },
  { id: 'almuerzo', label: 'Almuerzo', emoji: '🍝' },
  { id: 'merienda', label: 'Merienda', emoji: '🧉' },
  { id: 'cena', label: 'Cena', emoji: '🌙' },
];
const MEAL_EMOJIS = ['🍽️', '🍝', '🍕', '🍔', '🥗', '🍲', '🥩', '🍗', '🐟', '🌮', '🥘', '🍳', '🥞', '🍞', '🥪', '🍜', '🍚', '🥧', '🔥', '🍰'];

export const mealsKey = (weekStart: string) => `meals:${weekStart}`;
export const mealsPath = (weekStart: string) => `/api/meals?start=${weekStart}&end=${addDays(weekStart, 7)}`;

export function MealsScreen() {
  const boot = useStore((s) => s.boot)!;
  const now = useMinute();
  const today = localDate(now, boot.settings.timeZone);
  const [week, setWeek] = useState(startOfWeek(today));
  const key = mealsKey(week);
  const data = useOrg<MealsData>(key, mealsPath(week));
  const phone = useMedia('(max-width: 640px)');
  const [cell, setCell] = useState<{ day: string; slot: MealSlot } | null>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  const days = range(week, 7);
  const plan = useMemo(() => new Map((data?.plan ?? []).map((p) => [`${p.day}|${p.slot}`, p])), [data]);

  return (
    <ModuleScreen
      toolbar={
        <>
          <ScreenTitle>Menú semanal</ScreenTitle>
          <div className="flex items-center gap-1 rounded-2xl bg-surface p-1 shadow-soft short:p-0.5">
            <button className="grid h-12 w-12 place-items-center rounded-xl active:bg-surface-2 short:h-10 short:w-10" onClick={() => setWeek((w) => addDays(w, -7))} aria-label="Semana anterior">
              <ChevronLeft size={28} />
            </button>
            <button className={`h-12 rounded-xl px-4 text-lg font-extrabold short:h-10 ${week === startOfWeek(today) ? 'text-ink-3' : 'bg-accent-soft text-accent'}`} onClick={() => setWeek(startOfWeek(today))}>
              Hoy
            </button>
            <button className="grid h-12 w-12 place-items-center rounded-xl active:bg-surface-2 short:h-10 short:w-10" onClick={() => setWeek((w) => addDays(w, 7))} aria-label="Semana siguiente">
              <ChevronRight size={28} />
            </button>
          </div>
          <span className="hidden text-xl font-extrabold text-ink-2 md:inline">{fmtRangeTitle(week, addDays(week, 6))}</span>
          <Button className="h-12 short:h-10" onClick={() => setSavedOpen(true)}>
            <ChefHat size={22} /> <span className="hidden sm:inline">Comidas frecuentes</span>
          </Button>
        </>
      }
    >
      {!data ? null : phone ? (
        <div className="space-y-3">
          {days.map((d) => (
            <section key={d} className={`rounded-3xl p-3 shadow-soft ${d === today ? 'bg-today ring-2 ring-accent/40' : 'bg-surface'}`}>
              <h2 className={`mb-2 text-xl font-extrabold ${d === today ? 'text-accent' : ''}`}>{fmtLongDate(d)}</h2>
              <div className="space-y-1.5">
                {SLOTS.map((s) => {
                  const p = plan.get(`${d}|${s.id}`);
                  return (
                    <button key={s.id} onClick={() => setCell({ day: d, slot: s.id })} className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-surface-2 px-3 py-2 text-left">
                      <span className="w-24 shrink-0 text-sm font-bold text-ink-2">{s.emoji} {s.label}</span>
                      <span className={`min-w-0 flex-1 text-lg font-bold ${p ? '' : 'text-ink-3'}`}>{p?.text ?? '—'}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid h-full min-h-[30rem] gap-1.5" style={{ gridTemplateColumns: 'auto repeat(7, minmax(0, 1fr))', gridTemplateRows: 'auto repeat(4, minmax(5rem, 1fr))' }}>
          <div />
          {days.map((d) => (
            <div key={d} className={`rounded-2xl py-1.5 text-center ${d === today ? 'bg-accent text-accent-ink' : ''}`}>
              <div className="text-sm font-bold uppercase tracking-wide opacity-80">{fmtWeekdayShort(d)}</div>
              <div className="text-2xl font-extrabold leading-tight">{fmtDayNum(d)}</div>
            </div>
          ))}
          {SLOTS.map((s) => (
            <SlotRow key={s.id} slot={s} days={days} plan={plan} today={today} onOpen={(day) => setCell({ day, slot: s.id })} />
          ))}
        </div>
      )}
      {cell && data && <CellSheet key={`${cell.day}|${cell.slot}`} cell={cell} weekKey={key} data={data} current={plan.get(`${cell.day}|${cell.slot}`)} onClose={() => setCell(null)} />}
      {savedOpen && data && <SavedMealsSheet weekKey={key} saved={data.saved} onClose={() => setSavedOpen(false)} />}
    </ModuleScreen>
  );
}

function SlotRow({ slot, days, plan, today, onOpen }: { slot: (typeof SLOTS)[number]; days: string[]; plan: Map<string, PlannedMeal>; today: string; onOpen: (day: string) => void }) {
  return (
    <>
      <div className="flex flex-col items-center justify-center px-1 text-center">
        <span className="text-2xl" aria-hidden>{slot.emoji}</span>
        <span className="text-sm font-bold text-ink-2 [writing-mode:horizontal-tb]">{slot.label}</span>
      </div>
      {days.map((d) => {
        const p = plan.get(`${d}|${slot.id}`);
        return (
          <button
            key={d}
            onClick={() => onOpen(d)}
            className={`group flex min-h-0 items-center justify-center overflow-hidden rounded-2xl p-2 text-center shadow-soft transition active:scale-[0.98] ${d === today ? 'bg-today ring-2 ring-accent/30' : 'bg-surface'}`}
            aria-label={`${slot.label} del ${fmtLongDate(d)}${p ? `: ${p.text}` : ''}`}
          >
            {p ? (
              <span className="line-clamp-3 text-lg font-bold leading-snug">{p.text}</span>
            ) : (
              <Plus size={22} className="text-ink-3 opacity-40" aria-hidden />
            )}
          </button>
        );
      })}
    </>
  );
}

function CellSheet({ cell, weekKey, data, current, onClose }: { cell: { day: string; slot: MealSlot }; weekKey: string; data: MealsData; current?: PlannedMeal; onClose: () => void }) {
  const shopping = useOrg<ShoppingData>('shopping', '/api/shopping');
  const [text, setText] = useState(current?.text ?? '');
  const [mealId, setMealId] = useState<string | null>(current?.meal_id ?? null);
  const [remember, setRemember] = useState(false);
  const slot = SLOTS.find((s) => s.id === cell.slot)!;
  const selected = data.saved.find((m) => m.id === mealId && m.name === text.trim());
  const suggestions = [...data.saved].sort((a, b) => Number(b.slots.includes(cell.slot)) - Number(a.slots.includes(cell.slot)) || b.uses - a.uses);
  const exists = data.saved.some((m) => catalogKey(m.name) === catalogKey(text));

  const save = (value = text, id = selected?.id ?? null) => {
    const clean = value.trim();
    let mid = id;
    if (clean && remember && !exists) {
      mid = uid();
      const meal: SavedMeal = { id: mid, name: clean, emoji: null, slots: [cell.slot], ingredients: [], uses: 0 };
      orgChange<MealsData>(weekKey, 'PUT', `/api/meals/saved/${mid}`, { name: clean, emoji: null, slots: [cell.slot], ingredients: [] }, clean, (d) => ({ ...d, saved: [...d.saved, meal] }));
    }
    orgChange<MealsData>(weekKey, 'PUT', '/api/meals/plan', { day: cell.day, slot: cell.slot, text: clean, mealId: mid }, clean || 'Quitar comida', (d) => ({
      ...d,
      plan: [...d.plan.filter((p) => !(p.day === cell.day && p.slot === cell.slot)), ...(clean ? [{ day: cell.day, slot: cell.slot, text: clean, meal_id: mid }] : [])],
      saved: mid && mid !== current?.meal_id ? d.saved.map((m) => (m.id === mid ? { ...m, uses: m.uses + 1 } : m)) : d.saved,
    }));
    onClose();
  };

  const addIngredients = () => {
    if (!selected) return;
    const lists = shopping?.lists ?? [];
    const list = lists.find((l) => l.id === getPrefs().shoppingList) ?? lists[0];
    if (!list) return toast('No se encontró la lista de compras. Abrí Compras una vez y volvé a intentar.', 'error');
    const already = new Set((shopping?.items ?? []).filter((i) => i.list_id === list.id && !i.checked).map((i) => catalogKey(i.name)));
    const known = new Map((shopping?.catalog ?? []).map((c) => [c.key, c.category]));
    const toAdd = selected.ingredients.filter((ing) => !already.has(catalogKey(ing)));
    toAdd.forEach((ing) => addShoppingItem(list.id, ing, '', guessCategory(ing, known)));
    toast(toAdd.length ? `Se agregaron ${toAdd.length} ingredientes a «${list.name}»` : 'Los ingredientes ya estaban en la lista', 'ok');
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={`${slot.emoji} ${slot.label} · ${fmtLongDate(cell.day)}`}
      footer={
        <>
          {current && (
            <Button kind="danger" className="mr-auto" onClick={() => save('', null)}>
              <Trash2 size={20} /> Quitar
            </Button>
          )}
          <Button kind="ghost" onClick={onClose}>Cancelar</Button>
          <Button kind="primary" onClick={() => save()}><Check size={20} /> Guardar</Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="¿Qué comemos?">
          <input
            className={inputCls}
            value={text}
            maxLength={200}
            placeholder="Por ejemplo: milanesas con puré"
            onChange={(e) => {
              setText(e.target.value);
              setMealId(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
        </Field>
        {suggestions.length > 0 && (
          <Field label="Comidas frecuentes" group>
            <div className="flex flex-wrap gap-2">
              {suggestions.map((m) => (
                <button
                  key={m.id}
                  onClick={() => {
                    setText(m.name);
                    setMealId(m.id);
                  }}
                  aria-pressed={selected?.id === m.id}
                  className={`min-h-12 rounded-2xl border px-4 text-lg font-bold transition active:scale-[0.97] ${selected?.id === m.id ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface-2'}`}
                >
                  {m.emoji ?? '🍽️'} {m.name}
                </button>
              ))}
            </div>
          </Field>
        )}
        {text.trim() && !exists && (
          <label className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-3">
            <span className="text-lg font-bold">Guardar como comida frecuente</span>
            <Toggle checked={remember} onChange={setRemember} label="Guardar como comida frecuente" />
          </label>
        )}
        {selected && selected.ingredients.length > 0 && (
          <div className="rounded-2xl bg-surface-2 p-4">
            <div className="mb-2 text-base font-bold text-ink-2">Ingredientes</div>
            <p className="mb-3 text-lg">{selected.ingredients.join(', ')}</p>
            <Button onClick={addIngredients}>
              <ShoppingCart size={20} /> Agregar a Compras
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function SavedMealsSheet({ weekKey, saved, onClose }: { weekKey: string; saved: SavedMeal[]; onClose: () => void }) {
  const [edit, setEdit] = useState<Partial<SavedMeal> | null>(null);
  if (edit) return <SavedMealEditor weekKey={weekKey} meal={edit} onClose={() => setEdit(null)} />;
  return (
    <Sheet
      open
      onClose={onClose}
      title="Comidas frecuentes"
      footer={
        <Button kind="primary" onClick={() => setEdit({})}>
          <BookmarkPlus size={20} /> Nueva comida
        </Button>
      }
    >
      <p className="mb-3 text-ink-2">Guardá las comidas que se repiten para elegirlas con un toque. Si les cargás ingredientes, podés mandarlos a la lista de compras.</p>
      {saved.length === 0 && <p className="text-ink-3">Todavía no hay comidas guardadas.</p>}
      <div className="space-y-2">
        {saved.map((m) => (
          <button key={m.id} onClick={() => setEdit(m)} className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-2 px-4 py-2 text-left">
            <span className="text-2xl" aria-hidden>{m.emoji ?? '🍽️'}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-lg font-bold">{m.name}</span>
              <span className="block truncate text-sm text-ink-3">
                {m.slots.map((s) => SLOTS.find((x) => x.id === s)?.label).join(', ') || 'Cualquier comida'}
                {m.ingredients.length ? ` · ${m.ingredients.length} ingredientes` : ''}
              </span>
            </span>
            <Pencil size={20} className="text-ink-3" aria-hidden />
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function SavedMealEditor({ weekKey, meal, onClose }: { weekKey: string; meal: Partial<SavedMeal>; onClose: () => void }) {
  const isNew = !meal.id;
  const [name, setName] = useState(meal.name ?? '');
  const [emoji, setEmoji] = useState<string | null>(meal.emoji ?? '🍽️');
  const [slots, setSlots] = useState<MealSlot[]>(meal.slots ?? []);
  const [ingredients, setIngredients] = useState((meal.ingredients ?? []).join('\n'));
  const save = () => {
    if (!name.trim()) return toast('Escribí el nombre de la comida', 'error');
    const id = meal.id ?? uid();
    const ing = ingredients.split(/\n|,/).map((s) => s.trim()).filter(Boolean).slice(0, 60);
    const m: SavedMeal = { id, name: name.trim(), emoji, slots, ingredients: ing, uses: meal.uses ?? 0 };
    orgChange<MealsData>(weekKey, 'PUT', `/api/meals/saved/${id}`, { name: m.name, emoji, slots, ingredients: ing }, m.name, (d) => ({
      ...d,
      saved: isNew ? [...d.saved, m] : d.saved.map((x) => (x.id === id ? m : x)),
    }));
    onClose();
  };
  const del = () => {
    orgChange<MealsData>(weekKey, 'DELETE', `/api/meals/saved/${meal.id}`, undefined, meal.name ?? '', (d) => ({ ...d, saved: d.saved.filter((x) => x.id !== meal.id) }));
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={isNew ? 'Nueva comida frecuente' : 'Editar comida'}
      footer={
        <>
          {!isNew && <Button kind="danger" className="mr-auto" onClick={del}><Trash2 size={20} /> Eliminar</Button>}
          <Button kind="ghost" onClick={onClose}>Volver</Button>
          <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Nombre"><input className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus={isNew} /></Field>
        <Field label="Para" group>
          <div className="flex flex-wrap gap-2">
            {SLOTS.map((s) => {
              const on = slots.includes(s.id);
              return (
                <button key={s.id} type="button" aria-pressed={on} onClick={() => setSlots(on ? slots.filter((x) => x !== s.id) : [...slots, s.id])}
                  className={`min-h-12 rounded-2xl border px-4 text-lg font-bold ${on ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface-2 text-ink-2'}`}>
                  {s.emoji} {s.label}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Ícono" group><EmojiGrid options={MEAL_EMOJIS} value={emoji} onChange={setEmoji} /></Field>
        <Field label="Ingredientes" hint="Uno por renglón. Sirven para mandarlos a la lista de compras.">
          <textarea className={`${inputCls} min-h-32 py-3`} value={ingredients} onChange={(e) => setIngredients(e.target.value)} placeholder={'Carne para milanesa\nPan rallado\nPapas'} />
        </Field>
      </div>
    </Sheet>
  );
}
