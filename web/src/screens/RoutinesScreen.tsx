// Rutinas infantiles (pensadas para Magnolia): pasos con íconos grandes que se marcan con un toque, voz
// que lee cada paso, estrellas, festejo al terminar, objetivo semanal y recompensas. Se usa sin saber leer.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, Gift, History, Minus, Pencil, Plus, Star, Trash2, Trophy, Undo2, Volume2 } from 'lucide-react';
import { toast, useStore } from '../lib/store';
import { orgChange, uid, useOrg } from '../lib/org';
import { useMinute } from '../lib/hooks';
import { colorClass } from '../lib/colors';
import { addDays, fmtLongDate, localDate, minutesOfDay } from '../lib/time';
import { canSpeak, speak } from '../lib/speech';
import {
  balanceOf, DAY_LETTERS, DAY_NAMES, doneSet, PERIODS, periodAt, periodInfo, progressOf, REWARD_ICONS, REWARD_TEMPLATES, ROUTINE_ICONS, routineOnDay, STEP_ICONS, stepsOf, TEMPLATES,
} from '../lib/routines';
import type { Member, Reward, Routine, RoutinePeriod, RoutineStep, RoutinesData, StarEntry } from '../lib/types';
import { Avatar, Button, Field, inputCls, Sheet, Toggle } from '../components/ui';
import { ChipChoice, EmojiGrid, EmptyState, ModuleScreen, Segmented, useFastPoll } from '../components/common';

export const ROUTINES_KEY = 'routines';
export const ROUTINES_PATH = '/api/routines';
/** Se relee también al cambiar el día del hogar (el total semanal y "hoy" dependen de la fecha). */
export function useRoutines(enabled = true) {
  const tz = useStore((st) => st.boot?.settings.timeZone ?? 'America/Argentina/Buenos_Aires');
  const day = localDate(useMinute(), tz);
  return useOrg<RoutinesData>(ROUTINES_KEY, ROUTINES_PATH, enabled, day);
}

// ---------- Acciones (optimistas, funcionan sin conexión) ----------
function bumpStars(d: RoutinesData, memberId: number, delta: number, countsForWeek: boolean): RoutinesData['stars'] {
  const has = d.stars.some((s) => s.member_id === memberId);
  const list = has ? d.stars : [...d.stars, { member_id: memberId, balance: 0, week: 0 }];
  return list.map((s) => (s.member_id === memberId ? { ...s, balance: s.balance + delta, week: s.week + (countsForWeek ? delta : 0) } : s));
}

export function checkStep(r: Routine, step: RoutineStep, day: string, done: boolean, by: string) {
  return orgChange<RoutinesData>(ROUTINES_KEY, 'POST', '/api/routines/check', { stepId: step.id, day, done }, step.title, (d) => {
    const already = d.checks.some((c) => c.step_id === step.id && c.day === day);
    if (done === already) return d;
    const checks = done
      ? [...d.checks, { step_id: step.id, routine_id: r.id, day, done_at: new Date().toISOString(), done_by: by }]
      : d.checks.filter((c) => !(c.step_id === step.id && c.day === day));
    let next: RoutinesData = { ...d, checks };
    if (r.member_id != null) {
      const wasComplete = progressOf(d, r, day).complete;
      const isComplete = progressOf(next, r, day).complete;
      let delta = (done ? 1 : -1) * step.stars;
      if (isComplete && !wasComplete) delta += r.bonus;
      if (wasComplete && !isComplete) delta -= r.bonus;
      next = { ...next, stars: bumpStars(d, r.member_id, delta, true) };
    }
    return next;
  });
}

function saveRoutine(r: Routine, steps: RoutineStep[], isNew: boolean) {
  const body = { memberId: r.member_id, title: r.title, icon: r.icon, period: r.period, days: r.days, bonus: r.bonus, active: r.active, steps: steps.map((s) => ({ id: s.id, title: s.title, icon: s.icon, stars: s.stars })) };
  return orgChange<RoutinesData>(ROUTINES_KEY, 'PUT', `/api/routines/${r.id}`, body, r.title, (d) => ({
    ...d,
    routines: isNew ? [...d.routines, r] : d.routines.map((x) => (x.id === r.id ? r : x)),
    steps: [...d.steps.filter((s) => s.routine_id !== r.id), ...steps.map((s, i) => ({ ...s, routine_id: r.id, sort: i }))],
  }));
}
function deleteRoutine(r: Routine) {
  return orgChange<RoutinesData>(ROUTINES_KEY, 'DELETE', `/api/routines/${r.id}`, undefined, r.title, (d) => ({
    ...d,
    routines: d.routines.filter((x) => x.id !== r.id),
    steps: d.steps.filter((s) => s.routine_id !== r.id),
  }));
}
function saveReward(rw: Reward, isNew: boolean) {
  return orgChange<RoutinesData>(ROUTINES_KEY, 'PUT', `/api/rewards/${rw.id}`, { memberId: rw.member_id, title: rw.title, icon: rw.icon, cost: rw.cost, active: rw.active }, rw.title, (d) => ({
    ...d,
    rewards: isNew ? [...d.rewards, rw] : d.rewards.map((x) => (x.id === rw.id ? rw : x)),
  }));
}
function deleteReward(rw: Reward) {
  return orgChange<RoutinesData>(ROUTINES_KEY, 'DELETE', `/api/rewards/${rw.id}`, undefined, rw.title, (d) => ({ ...d, rewards: d.rewards.filter((x) => x.id !== rw.id) }));
}
function redeem(rw: Reward, memberId: number, by: string, today: string) {
  const ref = uid();
  const entry: StarEntry = { id: 'tmp-' + ref, member_id: memberId, delta: -rw.cost, reason: rw.title, icon: rw.icon, source: 'reward', day: today, created_at: new Date().toISOString(), created_by: by };
  return orgChange<RoutinesData>(ROUTINES_KEY, 'POST', `/api/rewards/${rw.id}/redeem`, { memberId, ref }, rw.title, (d) => ({
    ...d,
    log: [entry, ...d.log],
    stars: bumpStars(d, memberId, -rw.cost, false),
  }));
}
function manualStars(memberId: number, delta: number, reason: string, by: string, today: string) {
  const ref = uid();
  const entry: StarEntry = { id: 'tmp-' + ref, member_id: memberId, delta, reason, icon: delta > 0 ? '⭐' : '➖', source: 'manual', day: today, created_at: new Date().toISOString(), created_by: by };
  return orgChange<RoutinesData>(ROUTINES_KEY, 'POST', '/api/stars', { memberId, delta, reason, ref }, reason, (d) => ({
    ...d,
    log: [entry, ...d.log],
    stars: bumpStars(d, memberId, delta, delta > 0),
  }));
}
function undoEntry(e: StarEntry) {
  return orgChange<RoutinesData>(ROUTINES_KEY, 'DELETE', `/api/stars/${e.id}`, undefined, e.reason, (d) => ({
    ...d,
    log: d.log.filter((x) => x.id !== e.id),
    stars: bumpStars(d, e.member_id, -e.delta, e.delta > 0 && e.source !== 'goal' && e.source !== 'reward'),
  }));
}

// ---------- Pantalla ----------
export function RoutinesScreen() {
  useFastPoll();
  const boot = useStore((s) => s.boot)!;
  const data = useRoutines();
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const today = localDate(now, tz);
  const nowPeriod = periodAt(minutesOfDay(now, tz));
  const isDevice = boot.principal.role === 'device';
  const by = boot.principal.name;

  // Integrantes con rutinas primero (Magnolia), después el resto.
  const withRoutines = useMemo(() => new Set((data?.routines ?? []).map((r) => r.member_id)), [data]);
  const members = useMemo(() => [...boot.members].sort((a, b) => Number(withRoutines.has(b.id)) - Number(withRoutines.has(a.id)) || a.sort - b.sort), [boot.members, withRoutines]);
  const requested = Number(new URLSearchParams(location.search).get('integrante')) || null;
  const [memberId, setMemberId] = useState<number | null>(requested);
  const member = members.find((m) => m.id === memberId) ?? members.find((m) => withRoutines.has(m.id)) ?? members[0];
  const [tab, setTab] = useState<'routines' | 'rewards' | 'history'>('routines');
  const [period, setPeriod] = useState<RoutinePeriod | null>(null);
  const [editing, setEditing] = useState(false);
  const [party, setParty] = useState<{ text: string; emoji: string } | null>(null);

  if (!member) return <EmptyState icon="👧" title="Primero agregá integrantes" text="En Configuración → Integrantes." />;
  const mine = (data?.routines ?? []).filter((r) => r.member_id === member.id && routineOnDay(r, today));
  const periodsAvailable = PERIODS.filter((p) => mine.some((r) => r.period === p.id));
  const shownPeriod: RoutinePeriod | null =
    period && periodsAvailable.some((p) => p.id === period) ? period : periodsAvailable.find((p) => p.id === nowPeriod)?.id ?? periodsAvailable.find((p) => p.id === 'any')?.id ?? periodsAvailable[0]?.id ?? null;
  const shown = mine.filter((r) => r.period === shownPeriod);
  const { balance, week } = balanceOf(data, member.id);
  const goal = boot.settings.stars.weeklyGoals[String(member.id)] ?? 0;
  const speakOn = boot.settings.stars.speak && canSpeak();

  const celebrate = (text: string, emoji = '🎉') => {
    setParty({ text, emoji });
    if (speakOn) speak(text);
  };

  return (
    <ModuleScreen
      toolbar={
        <>
          <div className="no-scrollbar mr-auto flex max-w-full gap-2 overflow-x-auto px-1 py-1">
            {members.map((m) => {
              const on = m.id === member.id;
              const b = balanceOf(data, m.id).balance;
              return (
                <button
                  key={m.id}
                  onClick={() => setMemberId(m.id)}
                  aria-pressed={on}
                  className={`${colorClass(m.color)} inline-flex min-h-14 shrink-0 items-center gap-2 rounded-full border-[3px] py-1 pl-1 pr-4 text-xl font-extrabold transition short:min-h-11 ${on ? 'shadow-soft' : 'opacity-55'}`}
                  style={{ background: 'var(--m-soft)', color: 'var(--m-ink)', borderColor: on ? 'var(--m-strong)' : 'transparent' }}
                >
                  <Avatar member={m} size={44} />
                  {m.name}
                  {(withRoutines.has(m.id) || b !== 0) && <span className="tabular text-lg">⭐{b}</span>}
                </button>
              );
            })}
          </div>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { id: 'routines', label: <span className="inline-flex items-center gap-1.5"><Star size={20} /> Rutinas</span> },
              { id: 'rewards', label: <span className="inline-flex items-center gap-1.5"><Gift size={20} /> Premios</span> },
              { id: 'history', label: <span className="inline-flex items-center gap-1.5"><History size={20} /> Historial</span> },
            ]}
          />
          {!isDevice && (
            <Button onClick={() => setEditing(true)} className="h-12 short:h-11">
              <Pencil size={20} /> Editar
            </Button>
          )}
        </>
      }
    >
      {!data ? null : (
        <div className={`${colorClass(member.color)} space-y-4`}>
          <StarBar balance={balance} week={week} goal={goal} bonus={boot.settings.stars.goalBonus} />
          {tab === 'routines' &&
            (mine.length === 0 ? (
              <EmptyState
                icon="🌈"
                title={`${member.name} no tiene rutinas para hoy`}
                text={isDevice ? 'Se crean desde el celular o la computadora (Rutinas → Editar).' : 'Creá una rutina de mañana o de noche con pasos e íconos grandes.'}
                action={!isDevice ? <Button kind="primary" onClick={() => setEditing(true)}><Plus size={22} /> Crear rutina</Button> : undefined}
              />
            ) : (
              <>
                {periodsAvailable.length > 1 && (
                  <div className="flex justify-center gap-3" role="tablist" aria-label="Momento del día">
                    {periodsAvailable.map((p) => {
                      const on = p.id === shownPeriod;
                      return (
                        <button
                          key={p.id}
                          role="tab"
                          aria-selected={on}
                          aria-label={p.label}
                          onClick={() => {
                            setPeriod(p.id);
                            if (speakOn) speak(p.id === 'any' ? 'Todo el día' : `Rutina de la ${p.label.toLowerCase()}`);
                          }}
                          className={`flex h-20 w-28 flex-col items-center justify-center rounded-3xl border-[3px] text-4xl transition short:h-14 ${on ? 'bg-surface shadow-soft' : 'border-transparent opacity-50'}`}
                          style={{ borderColor: on ? 'var(--m-strong)' : 'transparent' }}
                        >
                          <span aria-hidden>{p.emoji}</span>
                          <span className="text-sm font-bold text-ink-2">{p.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
                {shown.map((r) => (
                  <RoutineBoard
                    key={r.id}
                    r={r}
                    data={data}
                    today={today}
                    speakOn={speakOn}
                    onStep={(step, done) => {
                      const before = progressOf(data, r, today);
                      checkStep(r, step, today, done, by);
                      if (done && before.done + 1 === before.total) {
                        setTimeout(() => celebrate(`¡Muy bien, ${member.name}! Terminaste la ${r.title.toLowerCase()}.`, r.icon ?? '🎉'), 500);
                      }
                    }}
                  />
                ))}
              </>
            ))}
          {tab === 'rewards' && (
            <Rewards data={data} member={member} balance={balance} isDevice={isDevice} today={today} by={by} onRedeemed={(rw) => celebrate(`¡Canjeaste ${rw.title.toLowerCase()}!`, rw.icon ?? '🎁')} />
          )}
          {tab === 'history' && <StarHistory data={data} member={member} isDevice={isDevice} tz={tz} today={today} by={by} />}
        </div>
      )}
      {editing && data && <RoutineEditor data={data} member={member} onClose={() => setEditing(false)} />}
      {party && <Celebration text={party.text} emoji={party.emoji} onDone={() => setParty(null)} />}
    </ModuleScreen>
  );
}

function StarBar({ balance, week, goal, bonus }: { balance: number; week: number; goal: number; bonus: number }) {
  const pct = goal ? Math.min(100, Math.round((week / goal) * 100)) : 0;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-3xl bg-surface px-4 py-3 shadow-soft">
      <div className="flex items-center gap-2" aria-label={`${balance} estrellas`}>
        <span className="text-5xl short:text-4xl" aria-hidden>⭐</span>
        <span className="tabular text-5xl font-black short:text-4xl" style={{ color: 'var(--m-ink)' }}>{balance}</span>
      </div>
      {goal > 0 && (
        <div className="min-w-[14rem] flex-1">
          <div className="mb-1 flex items-center justify-between text-lg font-bold text-ink-2">
            <span className="inline-flex items-center gap-1.5"><Trophy size={20} aria-hidden /> Esta semana</span>
            <span className="tabular">{week} / {goal}{week >= goal ? ' 🏆' : bonus ? ` · premio +${bonus}⭐` : ''}</span>
          </div>
          <div className="h-5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={week} aria-valuemax={goal}>
            <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, background: 'var(--m-strong)' }} />
          </div>
        </div>
      )}
    </div>
  );
}

function RoutineBoard({ r, data, today, speakOn, onStep }: { r: Routine; data: RoutinesData; today: string; speakOn: boolean; onStep: (s: RoutineStep, done: boolean) => void }) {
  const steps = stepsOf(data, r.id);
  const done = doneSet(data, today);
  const pr = progressOf(data, r, today);
  return (
    <section className="rounded-[2rem] p-3 sm:p-4" style={{ background: 'color-mix(in srgb, var(--m-soft) 70%, transparent)' }}>
      <div className="mb-3 flex items-center gap-3 px-1">
        <span className="text-4xl" aria-hidden>{r.icon ?? periodInfo(r.period).emoji}</span>
        <h2 className="min-w-0 flex-1 truncate text-2xl font-extrabold" style={{ color: 'var(--m-ink)' }}>{r.title}</h2>
        <div className="flex gap-1" aria-label={`${pr.done} de ${pr.total}`}>
          {steps.map((s) => (
            <span key={s.id} className="h-4 w-4 rounded-full border-2 sm:h-5 sm:w-5" style={{ borderColor: 'var(--m-strong)', background: done.has(s.id) ? 'var(--m-strong)' : 'transparent' }} />
          ))}
        </div>
        {pr.complete && <span className="text-3xl" aria-label="Completa">🎉</span>}
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(9.5rem, 46%), 1fr))' }}>
        {steps.map((s) => (
          <StepTile key={s.id} s={s} done={done.has(s.id)} speakOn={speakOn} onToggle={(v) => onStep(s, v)} />
        ))}
      </div>
    </section>
  );
}

function StepTile({ s, done, speakOn, onToggle }: { s: RoutineStep; done: boolean; speakOn: boolean; onToggle: (done: boolean) => void }) {
  const [fly, setFly] = useState(0);
  const [askUndo, setAskUndo] = useState(false);
  useEffect(() => {
    if (!askUndo) return;
    const t = setTimeout(() => setAskUndo(false), 3500);
    return () => clearTimeout(t);
  }, [askUndo]);
  const tap = () => {
    if (done) {
      // Para no perder estrellas por un toque sin querer: desmarcar pide un segundo toque.
      if (askUndo) {
        setAskUndo(false);
        onToggle(false);
      } else setAskUndo(true);
      return;
    }
    setFly((n) => n + 1);
    if (speakOn) speak(`${s.title}. ¡Muy bien!`);
    onToggle(true);
  };
  return (
    <button
      onClick={tap}
      aria-pressed={done}
      aria-label={`${s.title}${done ? ' (hecho)' : ''}`}
      className={`relative flex min-h-40 flex-col items-center justify-center gap-1 overflow-visible rounded-3xl border-4 p-3 text-center transition active:scale-95 short:min-h-32 ${done ? 'text-white' : 'bg-surface shadow-soft'}`}
      style={{ borderColor: done ? 'var(--m-strong)' : 'transparent', background: done ? 'var(--m-strong)' : undefined }}
    >
      <span className={`text-7xl leading-none short:text-6xl ${done ? 'opacity-90' : ''}`} aria-hidden>{s.icon ?? '⭐'}</span>
      <span className={`text-xl font-extrabold leading-tight ${done ? '' : 'text-ink'}`}>{s.title}</span>
      {s.stars > 0 && !done && <span className="text-base font-bold text-ink-3" aria-hidden>{'⭐'.repeat(Math.min(s.stars, 5))}</span>}
      {done && (
        <span className="anim-bounce absolute right-2 top-2 grid h-11 w-11 place-items-center rounded-full bg-white" style={{ color: 'var(--m-strong)' }}>
          <Check size={30} strokeWidth={4} />
        </span>
      )}
      {askUndo && (
        <span className="anim-fade absolute inset-0 grid place-items-center rounded-[1.25rem] bg-black/55 text-xl font-extrabold text-white">
          <span className="inline-flex items-center gap-2"><Undo2 size={24} /> ¿Desmarcar?</span>
        </span>
      )}
      {fly > 0 && (
        <span key={fly} className="star-fly text-4xl" aria-hidden>
          ⭐{s.stars > 1 ? `×${s.stars}` : ''}
        </span>
      )}
    </button>
  );
}

function Celebration({ text, emoji, onDone }: { text: string; emoji: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 4500);
    return () => clearTimeout(t);
  }, [onDone]);
  const bits = useMemo(
    () =>
      Array.from({ length: 26 }, (_, i) => ({
        e: ['⭐', '🎉', '✨', '🌟', '🎈', emoji][i % 6],
        left: Math.random() * 100,
        dx: `${(Math.random() - 0.5) * 30}vw`,
        rot: `${Math.round((Math.random() - 0.5) * 720)}deg`,
        dur: `${2.2 + Math.random() * 1.6}s`,
        delay: `${Math.random() * 0.8}s`,
        size: 28 + Math.random() * 30,
      })),
    [emoji],
  );
  return createPortal(
    <div className="anim-fade fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-black/45" onClick={onDone} role="alert">
      {bits.map((b, i) => (
        <span key={i} className="confetti" style={{ left: `${b.left}%`, fontSize: b.size, ['--dx' as string]: b.dx, ['--rot' as string]: b.rot, ['--dur' as string]: b.dur, ['--delay' as string]: b.delay }}>
          {b.e}
        </span>
      ))}
      <div className="anim-bounce mx-6 max-w-xl rounded-[2.5rem] bg-surface px-8 py-10 text-center shadow-2xl">
        <div className="text-8xl" aria-hidden>{emoji}</div>
        <div className="mt-4 text-3xl font-black leading-tight">{text}</div>
      </div>
    </div>,
    document.body,
  );
}

// ---------- Premios ----------
function Rewards({ data, member, balance, isDevice, today, by, onRedeemed }: {
  data: RoutinesData;
  member: Member;
  balance: number;
  isDevice: boolean;
  today: string;
  by: string;
  onRedeemed: (rw: Reward) => void;
}) {
  const list = data.rewards.filter((r) => r.active && (r.member_id == null || r.member_id === member.id)).sort((a, b) => a.cost - b.cost);
  const [confirm, setConfirm] = useState<Reward | null>(null);
  const [edit, setEdit] = useState<Partial<Reward> | null>(null);
  const [give, setGive] = useState(false);
  return (
    <div className="space-y-4">
      {list.length === 0 ? (
        <EmptyState icon="🎁" title="Todavía no hay premios" text={isDevice ? 'Los adultos los agregan desde su celular.' : 'Agregá premios para canjear con estrellas: elegir el postre, una peli, ir a la plaza…'} />
      ) : (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(13rem, 100%), 1fr))' }}>
          {list.map((rw) => {
            const ok = balance >= rw.cost;
            const pct = Math.min(100, Math.round((Math.max(balance, 0) / rw.cost) * 100));
            return (
              <div key={rw.id} className="flex flex-col items-center gap-2 rounded-3xl bg-surface p-4 text-center shadow-soft">
                <span className="text-7xl" aria-hidden>{rw.icon ?? '🎁'}</span>
                <span className="text-xl font-extrabold leading-tight">{rw.title}</span>
                <span className="tabular text-2xl font-black" style={{ color: 'var(--m-ink)' }}>⭐ {rw.cost}</span>
                <div className="h-3 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: 'var(--m-strong)' }} />
                </div>
                <Button kind={ok ? 'primary' : 'secondary'} disabled={!ok} onClick={() => setConfirm(rw)} className="w-full">
                  {ok ? '¡Canjear!' : `Faltan ${rw.cost - balance} ⭐`}
                </Button>
                {!isDevice && (
                  <button className="text-sm font-bold text-ink-3 underline" onClick={() => setEdit(rw)}>Editar</button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!isDevice && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setEdit({ member_id: null })}><Plus size={20} /> Nuevo premio</Button>
          <Button onClick={() => setGive(true)}><Star size={20} /> Dar o quitar estrellas</Button>
        </div>
      )}
      <Sheet
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title="¿Canjear el premio?"
        footer={
          <>
            <Button kind="ghost" onClick={() => setConfirm(null)}>Todavía no</Button>
            <Button
              kind="primary"
              onClick={() => {
                if (!confirm) return;
                redeem(confirm, member.id, by, today);
                onRedeemed(confirm);
                setConfirm(null);
              }}
            >
              <Gift size={20} /> Canjear
            </Button>
          </>
        }
      >
        {confirm && (
          <div className="flex items-center gap-4 py-2">
            <span className="text-7xl" aria-hidden>{confirm.icon ?? '🎁'}</span>
            <div className="text-2xl font-bold">
              {confirm.title}
              <div className="text-xl text-ink-2">Se descuentan ⭐ {confirm.cost} · quedan ⭐ {balance - confirm.cost}</div>
            </div>
          </div>
        )}
      </Sheet>
      {edit && <RewardForm reward={edit} onClose={() => setEdit(null)} member={member} />}
      {give && <GiveStars member={member} onClose={() => setGive(false)} today={today} by={by} />}
    </div>
  );
}

function RewardForm({ reward, onClose, member }: { reward: Partial<Reward>; onClose: () => void; member: Member }) {
  const members = useStore((s) => s.boot!.members);
  const isNew = !reward.id;
  const [title, setTitle] = useState(reward.title ?? '');
  const [icon, setIcon] = useState<string | null>(reward.icon ?? '🎁');
  const [cost, setCost] = useState(reward.cost ?? 10);
  const [memberId, setMemberId] = useState<number | null>(reward.member_id ?? null);
  const save = () => {
    if (!title.trim()) return toast('Escribí el premio', 'error');
    saveReward({ id: reward.id ?? uid(), member_id: memberId, title: title.trim(), icon, cost: Math.max(1, cost), sort: reward.sort ?? 0, active: true }, isNew);
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={isNew ? 'Nuevo premio' : 'Editar premio'}
      footer={
        <>
          {!isNew && (
            <Button kind="danger" className="mr-auto" onClick={() => { deleteReward(reward as Reward); onClose(); }}>
              <Trash2 size={20} /> Eliminar
            </Button>
          )}
          <Button kind="ghost" onClick={onClose}>Cancelar</Button>
          <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
        </>
      }
    >
      <div className="space-y-5">
        {isNew && (
          <div className="flex flex-wrap gap-2">
            {REWARD_TEMPLATES.map((t) => (
              <button key={t.title} className="min-h-11 rounded-full bg-surface-2 px-4 font-bold text-ink-2" onClick={() => { setTitle(t.title); setIcon(t.icon); setCost(t.cost); }}>
                {t.icon} {t.title}
              </button>
            ))}
          </div>
        )}
        <Field label="Premio">
          <input className={inputCls} value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="Por ejemplo: elegir el postre" />
        </Field>
        <Field label="Cuesta (estrellas)" group>
          <Stepper value={cost} onChange={setCost} min={1} max={500} />
        </Field>
        <Field label="Para quién" group>
          <ChipChoice
            value={memberId ?? 0}
            onChange={(v) => setMemberId(v || null)}
            options={[{ id: 0, label: 'Todos' }, ...members.map((m) => ({ id: m.id, label: m.name }))]}
          />
        </Field>
        <Field label="Ícono" group>
          <EmojiGrid options={REWARD_ICONS} value={icon} onChange={setIcon} />
        </Field>
        <p className="text-ink-3">Se muestra en la pantalla de {memberId ? members.find((m) => m.id === memberId)?.name : `${member.name} y del resto`}.</p>
      </div>
    </Sheet>
  );
}

function GiveStars({ member, onClose, today, by }: { member: Member; onClose: () => void; today: string; by: string }) {
  const [n, setN] = useState(1);
  const [reason, setReason] = useState('');
  const go = (sign: 1 | -1) => {
    manualStars(member.id, sign * n, reason.trim() || (sign > 0 ? 'Premio extra' : 'Corrección'), by, today);
    toast(sign > 0 ? `+${n} ⭐ para ${member.name}` : `−${n} ⭐`, 'ok');
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Estrellas de ${member.name}`}
      footer={
        <>
          <Button kind="ghost" onClick={() => go(-1)}><Minus size={20} /> Quitar</Button>
          <Button kind="primary" onClick={() => go(1)}><Plus size={20} /> Dar</Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Cuántas" group>
          <Stepper value={n} onChange={setN} min={1} max={100} />
        </Field>
        <Field label="Por qué (opcional)">
          <input className={inputCls} value={reason} maxLength={80} onChange={(e) => setReason(e.target.value)} placeholder="Por ejemplo: ayudó a poner la mesa" />
        </Field>
      </div>
    </Sheet>
  );
}

function Stepper({ value, onChange, min, max }: { value: number; onChange: (n: number) => void; min: number; max: number }) {
  const btn = 'grid h-14 w-14 place-items-center rounded-2xl bg-surface-2 border border-line active:scale-95 disabled:opacity-40';
  return (
    <div className="flex items-center gap-3">
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label="Menos"><Minus size={24} /></button>
      <span className="tabular min-w-16 text-center text-3xl font-black">{value}</span>
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label="Más"><Plus size={24} /></button>
    </div>
  );
}

// ---------- Historial ----------
function StarHistory({ data, member, isDevice, tz, today }: { data: RoutinesData; member: Member; isDevice: boolean; tz: string; today: string; by: string }) {
  const list = data.log.filter((e) => e.member_id === member.id);
  if (!list.length) return <EmptyState icon="⭐" title="Todavía no hay estrellas" text="Aparecen al completar pasos de las rutinas o tareas con estrellas." />;
  const days = new Map<string, StarEntry[]>();
  for (const e of list) days.set(e.day, [...(days.get(e.day) ?? []), e]);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {[...days].map(([day, entries]) => (
        <section key={day}>
          <h2 className="mb-2 px-1 text-lg font-extrabold text-ink-2">
            {day === today ? 'Hoy' : day === addDays(today, -1) ? 'Ayer' : fmtLongDate(day)}
            <span className="ml-2 font-bold text-ink-3">· {entries.reduce((a, e) => a + e.delta, 0) >= 0 ? '+' : ''}{entries.reduce((a, e) => a + e.delta, 0)} ⭐</span>
          </h2>
          <div className="space-y-2">
            {entries.map((e) => (
              <div key={e.id} className="flex items-center gap-3 rounded-2xl bg-surface p-3 shadow-soft">
                <span className="text-3xl" aria-hidden>{e.icon ?? (e.delta > 0 ? '⭐' : '🎁')}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-bold">{e.source === 'reward' ? `Canje: ${e.reason}` : e.reason}</span>
                  <span className="block text-sm font-semibold text-ink-3">
                    {new Date(e.created_at).toLocaleTimeString('es-AR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
                    {e.created_by ? ` · ${e.created_by}` : ''}
                  </span>
                </span>
                <span className={`tabular text-2xl font-black ${e.delta < 0 ? 'text-danger' : ''}`} style={e.delta > 0 ? { color: 'var(--m-ink)' } : undefined}>
                  {e.delta > 0 ? '+' : ''}{e.delta}
                </span>
                {!isDevice && (e.source === 'manual' || e.source === 'reward') && !String(e.id).startsWith('tmp-') && (
                  <button className="grid h-11 w-11 place-items-center rounded-full text-ink-3 active:bg-surface-2" onClick={() => undoEntry(e)} aria-label="Deshacer" title="Deshacer">
                    <Undo2 size={20} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------- Edición (adultos) ----------
function RoutineEditor({ data, member, onClose }: { data: RoutinesData; member: Member; onClose: () => void }) {
  const [edit, setEdit] = useState<{ r: Routine; steps: RoutineStep[]; isNew: boolean } | null>(null);
  const [pick, setPick] = useState(false);
  const list = data.routines.filter((r) => r.member_id === member.id);
  const start = (t?: (typeof TEMPLATES)[number]) => {
    const id = uid();
    setPick(false);
    setEdit({
      isNew: true,
      r: { id, member_id: member.id, title: t?.title ?? 'Nueva rutina', icon: t?.icon ?? '⭐', period: t?.period ?? 'morning', days: t?.days ?? [1, 2, 3, 4, 5, 6, 7], bonus: 2, sort: 0, active: true },
      steps: (t?.steps ?? []).map((s, i) => ({ id: uid(), routine_id: id, title: s.title, icon: s.icon, stars: 1, sort: i })),
    });
  };
  return (
    <Sheet open onClose={onClose} wide title={`Rutinas de ${member.name}`}>
      <div className="space-y-3">
        {list.map((r) => {
          const steps = stepsOf(data, r.id);
          return (
            <button
              key={r.id}
              onClick={() => setEdit({ r, steps, isNew: false })}
              className={`flex w-full items-center gap-3 rounded-2xl bg-surface-2 p-3 text-left ${r.active ? '' : 'opacity-50'}`}
            >
              <span className="text-4xl" aria-hidden>{r.icon ?? periodInfo(r.period).emoji}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xl font-extrabold">{r.title}</span>
                <span className="block text-base text-ink-2">
                  {periodInfo(r.period).label} · {r.days.length === 7 ? 'todos los días' : r.days.map((d) => DAY_LETTERS[d - 1]).join(' ')} · {steps.length} pasos {steps.map((s) => s.icon).join('')}
                </span>
              </span>
              <Pencil size={20} className="text-ink-3" />
            </button>
          );
        })}
        {pick ? (
          <div className="rounded-2xl border border-line p-3">
            <div className="mb-2 text-lg font-bold">Empezar desde…</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {TEMPLATES.map((t) => (
                <button key={t.title} onClick={() => start(t)} className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3 text-left">
                  <span className="text-3xl">{t.icon}</span>
                  <span>
                    <span className="block font-bold">{t.title}</span>
                    <span className="block text-sm text-ink-2">{t.steps.map((s) => s.icon).join(' ')}</span>
                  </span>
                </button>
              ))}
              <button onClick={() => start()} className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3 text-left font-bold">
                <Plus size={26} /> En blanco
              </button>
            </div>
          </div>
        ) : (
          <Button kind="primary" onClick={() => setPick(true)}><Plus size={20} /> Nueva rutina</Button>
        )}
        <p className="text-base text-ink-3">
          Cada paso marcado suma sus estrellas y completar la rutina suma el bonus. Si está activada la voz (Configuración → Rutinas y asistente), la tablet lee cada paso en voz alta.
        </p>
      </div>
      {edit && <RoutineForm init={edit} onClose={() => setEdit(null)} />}
    </Sheet>
  );
}

function RoutineForm({ init, onClose }: { init: { r: Routine; steps: RoutineStep[]; isNew: boolean }; onClose: () => void }) {
  const [r, setR] = useState<Routine>(init.r);
  const [steps, setSteps] = useState<RoutineStep[]>(init.steps);
  const [iconFor, setIconFor] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const up = (p: Partial<Routine>) => setR((x) => ({ ...x, ...p }));
  const upStep = (id: string, p: Partial<RoutineStep>) => setSteps((l) => l.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const move = (i: number, d: -1 | 1) =>
    setSteps((l) => {
      const n = [...l];
      const j = i + d;
      if (j < 0 || j >= n.length) return l;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });
  const save = () => {
    if (!r.title.trim()) return toast('Poné un nombre a la rutina', 'error');
    const clean = steps.filter((s) => s.title.trim()).map((s) => ({ ...s, title: s.title.trim() }));
    if (!clean.length) return toast('Agregá al menos un paso', 'error');
    if (!r.days.length) return toast('Elegí al menos un día', 'error');
    saveRoutine({ ...r, title: r.title.trim() }, clean, init.isNew);
    toast('Rutina guardada', 'ok');
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title={init.isNew ? 'Nueva rutina' : 'Editar rutina'}
      footer={
        confirmDel ? (
          <>
            <span className="mr-auto text-lg font-bold">¿Eliminar la rutina?</span>
            <Button kind="ghost" onClick={() => setConfirmDel(false)}>Cancelar</Button>
            <Button kind="danger" onClick={() => { deleteRoutine(r); onClose(); }}><Trash2 size={20} /> Eliminar</Button>
          </>
        ) : (
          <>
            {/* En el celular solo el tacho, para que Cancelar y Guardar entren en la misma fila. */}
            {!init.isNew && <Button kind="danger" className="mr-auto" title="Eliminar la rutina" onClick={() => setConfirmDel(true)}><Trash2 size={20} /> <span className="sr-only sm:not-sr-only">Eliminar</span></Button>}
            <Button kind="ghost" onClick={onClose}>Cancelar</Button>
            <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        <div className="flex items-end gap-3">
          <button type="button" onClick={() => setIconFor('routine')} className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-surface-2 text-4xl" aria-label="Ícono de la rutina">
            {r.icon ?? '⭐'}
          </button>
          <Field label="Nombre">
            <input className={inputCls} value={r.title} maxLength={60} onChange={(e) => up({ title: e.target.value })} />
          </Field>
        </div>
        <Field label="Momento del día" group>
          <ChipChoice value={r.period} onChange={(v) => up({ period: v })} options={PERIODS.map((p) => ({ id: p.id, label: `${p.emoji} ${p.label}` }))} />
        </Field>
        <Field label="Días" group>
          <div className="flex flex-wrap gap-2">
            {DAY_LETTERS.map((l, i) => {
              const d = i + 1;
              const on = r.days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  aria-label={DAY_NAMES[i]}
                  onClick={() => up({ days: on ? r.days.filter((x) => x !== d) : [...r.days, d].sort() })}
                  className={`h-12 w-12 rounded-full text-lg font-extrabold ${on ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-3'}`}
                >
                  {l}
                </button>
              );
            })}
          </div>
        </Field>
        <Field label="Pasos" group>
          <div className="space-y-2">
            {steps.map((s, i) => (
              <div key={s.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-surface-2 p-2 sm:flex-nowrap">
                <button type="button" onClick={() => setIconFor(s.id)} className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-surface text-3xl" aria-label="Elegir ícono">
                  {s.icon ?? '⭐'}
                </button>
                {/* En el celular el nombre ocupa toda la fila y los controles pasan abajo. */}
                <input className={`${inputCls} !min-h-12 min-w-0 flex-1 basis-[calc(100%-4.5rem)] sm:basis-auto`} value={s.title} maxLength={60} onChange={(e) => upStep(s.id, { title: e.target.value })} placeholder="Paso" aria-label={`Paso ${i + 1}`} />
                <div className="ml-auto flex items-center gap-1">
                  <button type="button" onClick={() => upStep(s.id, { stars: s.stars >= 3 ? 0 : s.stars + 1 })} className="h-12 min-w-14 rounded-xl bg-surface px-2 text-base font-bold" title="Estrellas de este paso" aria-label={`Estrellas: ${s.stars}`}>
                    {s.stars ? '⭐'.repeat(s.stars) : '—'}
                  </button>
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="grid h-12 w-10 place-items-center text-ink-3 disabled:opacity-30" aria-label="Subir"><ArrowUp size={20} /></button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === steps.length - 1} className="grid h-12 w-10 place-items-center text-ink-3 disabled:opacity-30" aria-label="Bajar"><ArrowDown size={20} /></button>
                  <button type="button" onClick={() => setSteps((l) => l.filter((x) => x.id !== s.id))} className="grid h-12 w-10 place-items-center text-ink-3" aria-label="Quitar paso"><Trash2 size={20} /></button>
                </div>
              </div>
            ))}
            <Button onClick={() => setSteps((l) => [...l, { id: uid(), routine_id: r.id, title: '', icon: '⭐', stars: 1, sort: l.length }])}>
              <Plus size={20} /> Agregar paso
            </Button>
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Bonus por completarla" group>
            <Stepper value={r.bonus} onChange={(n) => up({ bonus: n })} min={0} max={20} />
          </Field>
          <div className="flex items-center justify-between rounded-2xl bg-surface-2 px-4 py-3">
            <span className="text-lg font-bold">Activa</span>
            <Toggle checked={r.active} onChange={(v) => up({ active: v })} label="Activa" />
          </div>
        </div>
        {canSpeak() && (
          <Button kind="ghost" onClick={() => speak(steps.map((s) => s.title).filter(Boolean).join('. '))}>
            <Volume2 size={20} /> Escuchar los pasos
          </Button>
        )}
      </div>
      <Sheet open={iconFor !== null} onClose={() => setIconFor(null)} title="Elegí un ícono">
        <EmojiGrid
          options={iconFor === 'routine' ? [...ROUTINE_ICONS, ...STEP_ICONS] : STEP_ICONS}
          value={iconFor === 'routine' ? r.icon : steps.find((s) => s.id === iconFor)?.icon ?? null}
          onChange={(v) => {
            if (iconFor === 'routine') up({ icon: v });
            else if (iconFor) upStep(iconFor, { icon: v });
            setIconFor(null);
          }}
        />
      </Sheet>
    </Sheet>
  );
}
