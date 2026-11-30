import { useMemo, useState } from 'react';
import { Check, Columns3, Flag, History, List, Mic, Plus, Repeat as RepeatIcon, Trash2, Undo2 } from 'lucide-react';
import { useStore, toast } from '../lib/store';
import { orgChange, uid, useOrg } from '../lib/org';
import { setPrefs, usePrefs } from '../lib/prefs';
import { useMedia, useMinute } from '../lib/hooks';
import { colorClass } from '../lib/colors';
import type { Member, Repeat, Task, TaskLog, TasksData } from '../lib/types';
import { dueLabel, GROUP_LABELS, nextDue, PRIORITY_LABELS, REPEAT_LABELS, sortTasks, TASK_ICONS, taskGroup, type TaskGroup } from '../lib/tasks';
import { addDays, fmtLongDate, localDate } from '../lib/time';
import { Avatar, Button, Field, inputCls, Sheet } from '../components/ui';
import { TasksVoiceSheet } from './TasksVoice';
import { ChipChoice, EmojiGrid, EmptyState, MemberChoice, MemberFilter, ModuleScreen, ScreenTitle, Segmented, useFastPoll } from '../components/common';

const KEY = 'tasks';
const PATH = '/api/tasks';

// ---------- Acciones (optimistas, funcionan sin conexión) ----------
export function completeTask(t: Task, today: string, by: string) {
  const entry: TaskLog = { id: 'tmp-' + uid(), task_id: t.id, title: t.title, icon: t.icon, member_id: t.member_id, due_date: t.due_date, done_at: new Date().toISOString(), done_by: by };
  return orgChange<TasksData>(KEY, 'POST', `/api/tasks/${t.id}/complete`, { due: t.due_date }, t.title, (d) => ({
    log: [entry, ...d.log],
    tasks: d.tasks.map((x) =>
      x.id !== t.id ? x : t.repeat !== 'none' ? { ...x, due_date: nextDue(t.due_date ?? today, t.repeat, today) } : { ...x, status: 'done', completed_at: entry.done_at },
    ),
  }));
}
function reopenTask(taskId: string, label: string) {
  return orgChange<TasksData>(KEY, 'POST', `/api/tasks/${taskId}/reopen`, {}, label, (d) => {
    const idx = d.log.findIndex((l) => l.task_id === taskId);
    const last = idx >= 0 ? d.log[idx] : null;
    return {
      log: idx >= 0 ? d.log.filter((_, i) => i !== idx) : d.log,
      tasks: d.tasks.map((x) =>
        x.id !== taskId ? x : { ...x, status: 'open', completed_at: null, due_date: x.repeat !== 'none' && last ? last.due_date : x.due_date },
      ),
    };
  });
}

export function TasksScreen() {
  useFastPoll();
  const boot = useStore((s) => s.boot)!;
  const data = useOrg<TasksData>(KEY, PATH);
  const prefs = usePrefs();
  // Las columnas por integrante necesitan ancho y alto: en celulares acostados o pantallas chicas, lista.
  const roomy = useMedia('(min-width: 900px) and (min-height: 561px)');
  const now = useMinute();
  const today = localDate(now, boot.settings.timeZone);
  const [tab, setTab] = useState<'pending' | 'done'>('pending');
  const [member, setMember] = useState<number | 'all'>('all');
  const [edit, setEdit] = useState<Partial<Task> | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const members = boot.members;
  const layout = roomy ? prefs.tasksLayout : 'list';
  const by = boot.principal.name;

  const open = useMemo(() => (data?.tasks ?? []).filter((t) => t.status === 'open').sort(sortTasks), [data]);
  const filtered = member === 'all' ? open : open.filter((t) => t.member_id === member);
  const doneToday = (data?.log ?? []).filter((l) => localDate(new Date(l.done_at), boot.settings.timeZone) === today);
  const latestLogId = useMemo(() => {
    const m = new Map<string, TaskLog['id']>();
    for (const l of data?.log ?? []) if (l.task_id && !m.has(l.task_id)) m.set(l.task_id, l.id);
    return m;
  }, [data]);
  const canReopen = (l: TaskLog) => Boolean(l.task_id && latestLogId.get(l.task_id) === l.id && data?.tasks.some((t) => t.id === l.task_id));

  const onComplete = (t: Task) => {
    completeTask(t, today, by);
    const m = members.find((x) => x.id === t.member_id);
    toast(m ? `¡Bien, ${m.name}!${(t.stars ?? 0) > 0 ? ` +${t.stars} ⭐` : ' ✨'}` : '¡Listo! ✨', 'ok');
  };

  return (
    <ModuleScreen
      fab={{ label: 'Nueva tarea', onClick: () => setEdit({ member_id: member === 'all' ? null : member }) }}
      toolbar={
        <>
          <ScreenTitle>Tareas</ScreenTitle>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { id: 'pending', label: `Pendientes${open.length ? ` · ${open.length}` : ''}` },
              { id: 'done', label: 'Completadas' },
            ]}
          />
          {roomy && tab === 'pending' && (
            <div className="flex rounded-2xl bg-surface p-1 shadow-soft">
              {(
                [
                  { id: 'columns', Icon: Columns3, label: 'Por integrante' },
                  { id: 'list', Icon: List, label: 'Lista' },
                ] as const
              ).map(({ id, Icon, label }) => (
                <button
                  key={id}
                  onClick={() => setPrefs({ tasksLayout: id })}
                  title={label}
                  aria-label={label}
                  aria-pressed={layout === id}
                  className={`grid h-11 w-12 place-items-center rounded-xl short:h-9 ${layout === id ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
                >
                  <Icon size={22} />
                </button>
              ))}
            </div>
          )}
 <Button className="h-14 short:h-11" onClick={() => setVoiceOpen(true)}>
            <Mic size={22} /> Dictar
          </Button>
          <span className="hidden sm:block">
            <Button kind="primary" className="h-14 short:h-11" onClick={() => setEdit({ member_id: member === 'all' ? null : member })}>
              <Plus size={24} /> Tarea
            </Button>
          </span>
          {(layout === 'list' || tab === 'done') && (
            <div className="w-full">
              <MemberFilter members={members} value={member} onChange={setMember} />
            </div>
          )}
        </>
      }
    >
      {!data ? null : tab === 'done' ? (
        <DoneList log={member === 'all' ? data.log : data.log.filter((l) => l.member_id === member)} members={members} canReopen={canReopen} onReopen={(l) => reopenTask(l.task_id!, l.title)} tz={boot.settings.timeZone} />
      ) : open.length === 0 ? (
        <EmptyState icon="🎉" title="No hay tareas pendientes" text="Agregá tareas del hogar y asignalas a cada integrante." action={<Button kind="primary" onClick={() => setEdit({})}><Plus size={22} /> Nueva tarea</Button>} />
      ) : layout === 'columns' ? (
        <Columns tasks={open} members={members} today={today} doneToday={doneToday} canReopen={canReopen} onComplete={onComplete} onEdit={setEdit} onReopen={(l) => reopenTask(l.task_id!, l.title)} />
      ) : (
        <Grouped tasks={filtered} members={members} today={today} onComplete={onComplete} onEdit={setEdit} />
      )}
      {voiceOpen && <TasksVoiceSheet defaultMember={member === 'all' ? null : member} onClose={() => setVoiceOpen(false)} />}
      <TaskForm task={edit} onClose={() => setEdit(null)} members={members} today={today} />
    </ModuleScreen>
  );
}

function TaskCard({ t, member, today, onComplete, onEdit, showMember }: {
  t: Task;
  member?: Member;
  today: string;
  onComplete: (t: Task) => void;
  onEdit: (t: Task) => void;
  showMember: boolean;
}) {
  const [popping, setPopping] = useState(false);
  const due = dueLabel(t.due_date, today);
  const dim = taskGroup(t, today) === 'later';
  return (
    <div className={`${colorClass(member?.color ?? 'gray')} flex items-center gap-3 rounded-2xl bg-surface p-2.5 shadow-soft ${dim ? 'opacity-60' : ''}`}>
      <button
        onClick={() => {
          setPopping(true);
          setTimeout(() => onComplete(t), 180);
        }}
        className={`grid h-12 w-12 shrink-0 place-items-center rounded-full border-[3px] transition active:scale-90 ${popping ? 'anim-pop' : ''}`}
        style={{ borderColor: 'var(--m-strong)', background: popping ? 'var(--m-strong)' : 'var(--m-soft)' }}
        aria-label={`Completar ${t.title}`}
      >
        <Check size={26} strokeWidth={3} className={popping ? 'text-white' : 'opacity-0'} />
      </button>
      <button onClick={() => onEdit(t)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
        {t.icon && <span className="text-2xl" aria-hidden>{t.icon}</span>}
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-lg font-bold leading-snug">{t.title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-sm font-semibold text-ink-2">
            {showMember && member && (
              <span className="inline-flex items-center gap-1">
                <Avatar member={member} size={20} /> {member.name}
              </span>
            )}
            {t.due_date && <span className={due.tone === 'late' ? 'text-danger' : due.tone === 'today' ? 'text-accent' : ''}>{due.text}</span>}
            {t.repeat !== 'none' && (
              <span className="inline-flex items-center gap-1">
                <RepeatIcon size={14} aria-hidden /> {REPEAT_LABELS[t.repeat]}
              </span>
            )}
            {(t.stars ?? 0) > 0 && <span className="inline-flex items-center gap-0.5">⭐{t.stars}</span>}
            {t.priority === 2 && (
              <span className="inline-flex items-center gap-1 text-danger">
                <Flag size={14} aria-hidden /> Alta
              </span>
            )}
          </span>
        </span>
      </button>
    </div>
  );
}

function Grouped({ tasks, members, today, onComplete, onEdit }: { tasks: Task[]; members: Member[]; today: string; onComplete: (t: Task) => void; onEdit: (t: Task) => void }) {
  const byId = new Map(members.map((m) => [m.id, m]));
  const groups: TaskGroup[] = ['late', 'today', 'week', 'later', 'nodate'];
  if (!tasks.length) return <EmptyState icon="🙌" title="Nada pendiente" />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {groups.map((g) => {
        const list = tasks.filter((t) => taskGroup(t, today) === g);
        if (!list.length) return null;
        return (
          <section key={g}>
            <h2 className={`mb-2 px-1 text-lg font-extrabold ${g === 'late' ? 'text-danger' : 'text-ink-2'}`}>
              {GROUP_LABELS[g]} <span className="font-bold text-ink-3">· {list.length}</span>
            </h2>
            <div className="space-y-2">
              {list.map((t) => (
                <TaskCard key={t.id} t={t} member={t.member_id ? byId.get(t.member_id) : undefined} today={today} onComplete={onComplete} onEdit={onEdit} showMember />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Columns({ tasks, members, today, doneToday, canReopen, onComplete, onEdit, onReopen }: {
  tasks: Task[];
  members: Member[];
  today: string;
  doneToday: TaskLog[];
  canReopen: (l: TaskLog) => boolean;
  onComplete: (t: Task) => void;
  onEdit: (t: Partial<Task>) => void;
  onReopen: (l: TaskLog) => void;
}) {
  // En columnas se muestra lo atrasado, lo de hoy, lo de la semana y lo que no tiene fecha.
  const horizon = addDays(today, 7);
  const visible = tasks.filter((t) => !t.due_date || t.due_date < horizon);
  const later = tasks.length - visible.length;
  const cols: { m: Member | undefined; id: number | null }[] = members.map((m) => ({ m, id: m.id }));
  if (visible.some((t) => t.member_id === null) || doneToday.some((l) => l.member_id === null)) cols.push({ m: undefined, id: null });
  return (
    <div className="flex h-full min-h-[24rem] flex-col">
      <div className="grid min-h-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map(({ m, id }) => {
          const list = visible.filter((t) => t.member_id === id);
          const done = doneToday.filter((l) => l.member_id === id);
          return (
            <section key={id ?? 'none'} className={`${colorClass(m?.color ?? 'gray')} flex min-h-0 flex-col rounded-3xl p-2`} style={{ background: 'color-mix(in srgb, var(--m-soft) 55%, transparent)' }}>
              <button onClick={() => onEdit({ member_id: id })} className="mb-2 flex items-center gap-2 rounded-2xl px-1 py-1 text-left" title="Agregar tarea">
                {m ? <Avatar member={m} size={40} /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-surface text-xl">👥</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xl font-extrabold" style={{ color: 'var(--m-ink)' }}>{m?.name ?? 'Sin asignar'}</span>
                  <span className="block text-sm font-bold text-ink-2">{list.length ? `${list.length} pendiente${list.length > 1 ? 's' : ''}` : '¡Todo listo!'}</span>
                </span>
                <Plus size={22} className="text-ink-3" aria-hidden />
              </button>
              <div className="scroll-y min-h-0 flex-1 space-y-2">
                {list.map((t) => (
                  <TaskCard key={t.id} t={t} member={m} today={today} onComplete={onComplete} onEdit={onEdit} showMember={false} />
                ))}
                {done.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {done.map((l) => (
                      <button
                        key={l.id}
                        disabled={!canReopen(l)}
                        onClick={() => onReopen(l)}
                        className="flex w-full items-center gap-2 rounded-2xl px-2 py-1.5 text-left text-ink-3"
                        title={canReopen(l) ? 'Tocá para reabrir' : undefined}
                      >
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white" style={{ background: 'var(--m-strong)' }}>
                          <Check size={18} strokeWidth={3} />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-base font-semibold line-through">{l.icon ? `${l.icon} ` : ''}{l.title}</span>
                        {canReopen(l) && <Undo2 size={16} aria-hidden />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {later > 0 && <p className="pt-2 text-center text-ink-3">Y {later} tarea{later > 1 ? 's' : ''} más adelante (vista de lista).</p>}
    </div>
  );
}

function DoneList({ log, members, canReopen, onReopen, tz }: { log: TaskLog[]; members: Member[]; canReopen: (l: TaskLog) => boolean; onReopen: (l: TaskLog) => void; tz: string }) {
  const byId = new Map(members.map((m) => [m.id, m]));
  if (!log.length) return <EmptyState icon={<History size={56} className="mx-auto text-ink-3" />} title="Todavía no hay tareas completadas" />;
  const days = new Map<string, TaskLog[]>();
  for (const l of log) {
    const d = localDate(new Date(l.done_at), tz);
    days.set(d, [...(days.get(d) ?? []), l]);
  }
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {[...days].map(([day, list]) => (
        <section key={day}>
          <h2 className="mb-2 px-1 text-lg font-extrabold text-ink-2">{fmtLongDate(day)}</h2>
          <div className="space-y-2">
            {list.map((l) => {
              const m = l.member_id ? byId.get(l.member_id) : undefined;
              return (
                <div key={l.id} className={`${colorClass(m?.color ?? 'gray')} flex items-center gap-3 rounded-2xl bg-surface p-2.5 shadow-soft`}>
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-white" style={{ background: 'var(--m-strong)' }}>
                    <Check size={22} strokeWidth={3} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-lg font-bold">{l.icon ? `${l.icon} ` : ''}{l.title}</span>
                    <span className="block text-sm font-semibold text-ink-2">
                      {new Date(l.done_at).toLocaleTimeString('es-AR', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
                      {m ? ` · ${m.name}` : ''}
                      {l.done_by ? ` · marcada por ${l.done_by}` : ''}
                    </span>
                  </span>
                  {canReopen(l) && (
                    <Button kind="ghost" onClick={() => onReopen(l)}>
                      <Undo2 size={20} /> Reabrir
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function TaskForm({ task, onClose, members, today }: { task: Partial<Task> | null; onClose: () => void; members: Member[]; today: string }) {
  if (!task) return null;
  return <TaskFormInner key={task.id ?? 'new'} task={task} onClose={onClose} members={members} today={today} />;
}

function TaskFormInner({ task, onClose, members, today }: { task: Partial<Task>; onClose: () => void; members: Member[]; today: string }) {
  const isNew = !task.id;
  const [title, setTitle] = useState(task.title ?? '');
  const [icon, setIcon] = useState<string | null>(task.icon ?? null);
  const [memberId, setMemberId] = useState<number | null>(task.member_id ?? null);
  const [due, setDue] = useState<string | null>(task.due_date ?? (isNew ? today : null));
  const [repeat, setRepeat] = useState<Repeat>(task.repeat ?? 'none');
  const [priority, setPriority] = useState<0 | 1 | 2>(task.priority ?? 1);
  const [stars, setStars] = useState(task.stars ?? 0);
  const routinesOn = useStore((s) => s.boot?.settings.modules.routines);
  const [description, setDescription] = useState(task.description ?? '');
  const [confirmDel, setConfirmDel] = useState(false);
  const dueChoice = due === null ? 'none' : due === today ? 'today' : due === addDays(today, 1) ? 'tomorrow' : 'other';

  const save = () => {
    if (!title.trim()) return toast('Escribí un título', 'error');
    const id = task.id ?? uid();
    const effectiveDue = due ?? (repeat !== 'none' ? today : null);
    const body = { title: title.trim(), icon, memberId, dueDate: effectiveDue, repeat, priority, description, stars: memberId ? stars : 0 };
    const local: Task = {
      id, title: body.title, icon, member_id: memberId, due_date: effectiveDue, repeat, priority, description, stars: body.stars,
      status: (task.status as Task['status']) ?? 'open', completed_at: task.completed_at ?? null,
    };
    orgChange<TasksData>(KEY, 'PUT', `/api/tasks/${id}`, body, body.title, (d) => ({
      ...d,
      tasks: isNew ? [...d.tasks, local] : d.tasks.map((t) => (t.id === id ? local : t)),
    }));
    onClose();
  };
  const del = () => {
    orgChange<TasksData>(KEY, 'DELETE', `/api/tasks/${task.id}`, undefined, task.title ?? '', (d) => ({ ...d, tasks: d.tasks.filter((t) => t.id !== task.id) }));
    onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={isNew ? 'Nueva tarea' : 'Editar tarea'}
      wide
      footer={
        confirmDel ? (
          <>
            <span className="mr-auto text-lg font-bold">¿Eliminar esta tarea?</span>
            <Button kind="ghost" onClick={() => setConfirmDel(false)}>Cancelar</Button>
            <Button kind="danger" onClick={del}><Trash2 size={20} /> Eliminar</Button>
          </>
        ) : (
          <>
            {!isNew && (
              <Button kind="danger" className="mr-auto" onClick={() => setConfirmDel(true)}>
                <Trash2 size={20} /> Eliminar
              </Button>
            )}
            {!isNew && task.status === 'done' && (
              <Button onClick={() => { reopenTask(task.id!, task.title ?? ''); onClose(); }}>
                <Undo2 size={20} /> Reabrir
              </Button>
            )}
            <Button kind="ghost" onClick={onClose}>Cancelar</Button>
            <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        <Field label="Tarea">
          <input className={inputCls} value={title} maxLength={200} placeholder="Por ejemplo: sacar la basura" onChange={(e) => setTitle(e.target.value)} autoFocus={isNew} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </Field>
        <Field label="Responsable" group>
          <MemberChoice members={members} value={memberId} onChange={setMemberId} />
        </Field>
        <Field label="Fecha límite" group>
          <div className="flex flex-wrap items-center gap-2">
            <ChipChoice
              value={dueChoice}
              onChange={(v) => setDue(v === 'none' ? null : v === 'today' ? today : v === 'tomorrow' ? addDays(today, 1) : due)}
              options={[
                { id: 'today', label: 'Hoy' },
                { id: 'tomorrow', label: 'Mañana' },
                { id: 'none', label: 'Sin fecha' },
              ]}
            />
            <input type="date" className={`${inputCls} !w-auto`} value={due ?? ''} aria-label="Elegir fecha" onChange={(e) => setDue(e.target.value || null)} />
          </div>
        </Field>
        <Field label="Repetición" group>
          <ChipChoice value={repeat} onChange={setRepeat} options={(Object.keys(REPEAT_LABELS) as Repeat[]).map((r) => ({ id: r, label: REPEAT_LABELS[r] }))} />
        </Field>
        <Field label="Prioridad" group>
          <ChipChoice value={priority} onChange={setPriority} options={PRIORITY_LABELS.map((l, i) => ({ id: i as 0 | 1 | 2, label: l }))} />
        </Field>
        {routinesOn && memberId !== null && (
          <Field label="Estrellas al completarla" group hint="Se suman al responsable, como en las rutinas, y se pueden canjear por premios.">
            <ChipChoice value={stars} onChange={setStars} options={[0, 1, 2, 3, 5].map((n) => ({ id: n, label: n ? '⭐'.repeat(Math.min(n, 3)) + (n > 3 ? `×${n}` : '') : 'Ninguna' }))} />
          </Field>
        )}
        <Field label="Ícono" group>
          <EmojiGrid options={TASK_ICONS} value={icon} onChange={setIcon} />
        </Field>
        <Field label="Descripción">
          <textarea className={`${inputCls} min-h-24 py-3`} value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
