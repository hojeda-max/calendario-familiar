// Dictar varias tareas de una vez: "Magnolia ordenar la pieza, Hernán pagar la luz el viernes y sacar la basura".
// Cada renglón reconoce al integrante y la fecha; se revisa el borrador antes de guardar.
import { useMemo, useState } from 'react';
import { Check, ListPlus, Sparkles, Trash2, X } from 'lucide-react';
import { toast, useStore } from '../lib/store';
import { orgChange, uid } from '../lib/org';
import { useMinute } from '../lib/hooks';
import { aiParseList } from '../lib/assistant';
import { fold } from '../lib/nlp';
import { parseTasks, type TaskDraft } from '../lib/listParse';
import { localDate, minutesOfDay } from '../lib/time';
import type { Task, TasksData } from '../lib/types';
import { Button, Sheet } from '../components/ui';
import { AudioButton, MicButton, useVoice } from '../components/voice';

const EXAMPLES = ['Magnolia ordenar la pieza, Hernán pagar la luz el viernes y sacar la basura', 'Mañana regar las plantas, llamar al plomero y comprar el regalo de Sofi'];

interface Row extends TaskDraft {
  on: boolean;
}

export function TasksVoiceSheet({ defaultMember, onClose }: { defaultMember: number | null; onClose: () => void }) {
  const boot = useStore((s) => s.boot)!;
  const online = useStore((s) => s.online);
  const demo = useStore((s) => s.demo);
  const aiOn = Boolean(boot.ai) && !demo;
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const today = localDate(now, tz);
  const members = boot.members;
  const [text, setText] = useState('');
  const [ai, setAi] = useState<{ tasks: TaskDraft[]; note: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<{ base: unknown; rows: Row[] } | null>(null);

  const runAi = async (withText = text) => {
    if (!withText.trim()) return;
    if (!online) return toast('La IA necesita conexión a Internet', 'error');
    setBusy(true);
    try {
      const r = await aiParseList('tasks', withText);
      setAi({
        note: r.note,
        tasks: r.tasks
          .filter((t) => t.title.trim())
          .map((t) => ({
            title: t.title.trim(),
            memberId: members.find((m) => t.memberName && fold(m.name) === fold(t.memberName))?.id ?? null,
            dueDate: t.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(t.dueDate) ? t.dueDate : null,
          })),
      });
      if (!r.tasks.length) toast(r.note ?? 'No se encontraron tareas', 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const voice = useVoice({
    keepGoing: true,
    para: 'tareas',
    onStart: () => setAi(null),
    onText: setText,
    onHeard: async (said) => {
      setText(said);
      if (aiOn) await runAi(said);
    },
  });

  const parsed = useMemo(
    () => ai ?? { tasks: text.trim().length >= 3 ? parseTasks(text, { today, nowMin: minutesOfDay(now, tz), members }) : [], note: null },
    // `now` cambia cada minuto: no hace falta volver a interpretar por eso.
    [ai, text, today, members], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const baseRows = useMemo<Row[]>(() => parsed.tasks.map((t) => ({ ...t, memberId: t.memberId ?? defaultMember, on: true })), [parsed, defaultMember]);
  const rows = edits && edits.base === parsed ? edits.rows : baseRows;
  const setRows = (fn: (r: Row[]) => Row[]) => setEdits({ base: parsed, rows: fn(rows) });
  const chosen = rows.filter((r) => r.on && r.title.trim());

  const save = () => {
    if (!chosen.length) return toast('No hay tareas para agregar', 'error');
    for (const r of chosen) {
      const id = uid();
      const body = { title: r.title.trim(), icon: null, memberId: r.memberId, dueDate: r.dueDate, repeat: 'none' as const, priority: 1 as const, description: '', stars: 0 };
      const local: Task = { id, title: body.title, icon: null, member_id: r.memberId, due_date: r.dueDate, repeat: 'none', priority: 1, description: '', stars: 0, status: 'open', completed_at: null };
      orgChange<TasksData>('tasks', 'PUT', `/api/tasks/${id}`, body, body.title, (d) => ({ ...d, tasks: [...d.tasks, local] }));
    }
    toast(chosen.length === 1 ? 'Se agregó 1 tarea' : `Se agregaron ${chosen.length} tareas`, 'ok');
    onClose();
  };

  const listening = voice.listening || voice.recording;
  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title={<span className="inline-flex items-center gap-2"><ListPlus className="text-accent" size={26} /> Dictar tareas</span>}
      footer={
        <>
          <span className="hidden sm:block"><Button kind="ghost" onClick={onClose}>Cancelar</Button></span>
          <Button kind="primary" onClick={save} disabled={!chosen.length || voice.active || busy} className="min-w-48">
            <Check size={22} /> {chosen.length > 1 ? `Agregar ${chosen.length} tareas` : chosen.length === 1 ? 'Agregar 1 tarea' : 'Agregar'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="relative">
          <textarea
            className="min-h-24 w-full resize-none sm:min-h-28 rounded-2xl border border-line bg-surface-2 px-4 py-3 pr-16 text-xl font-semibold text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
            placeholder={
              listening
                ? 'Te escucho… decí las tareas y tocá ■ al terminar'
                : voice.hearing
                  ? 'Pasando el audio a texto…'
                  : 'Tocá el micrófono o escribí, por ejemplo: «Magnolia ordenar la pieza, Hernán pagar la luz el viernes»'
            }
            value={text}
            maxLength={20000}
            aria-label="Lo dictado"
            onChange={(e) => {
              setText(e.target.value);
              if (ai) setAi(null);
            }}
          />
          <MicButton v={voice} className="absolute right-2 top-2" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AudioButton v={voice} disabled={busy} />
          {aiOn && text.trim().length >= 3 && !ai && (
            <Button kind={text.length > 200 ? 'primary' : 'secondary'} onClick={() => runAi()} disabled={busy || voice.active}>
              <Sparkles size={20} /> {busy ? 'Leyendo…' : 'Ordenar con IA'}
            </Button>
          )}
          {ai && (
            <Button kind="ghost" onClick={() => setAi(null)}>
              <X size={20} /> Descartar resultado de la IA
            </Button>
          )}
          {voice.hearing && <span className="text-lg font-semibold text-ink-2">Escuchando el audio… (unos segundos)</span>}
          {busy && <span className="text-lg font-semibold text-ink-2">La IA está ordenando las tareas…</span>}
        </div>

        {!text && !voice.active && (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((x) => (
              <button key={x} onClick={() => setText(x)} className="min-h-11 rounded-full bg-surface-2 px-4 text-left text-base font-semibold text-ink-2 active:scale-[0.98]">
                “{x}”
              </button>
            ))}
          </div>
        )}

        {parsed.note && <p className="rounded-2xl bg-surface-2 px-4 py-3 text-lg text-ink-2">💬 {parsed.note}</p>}

        {rows.length > 0 && (
          <div className="rounded-3xl border-2 border-accent/40 p-3">
            <div className="mb-1 px-1 text-sm font-bold uppercase tracking-wide text-ink-3">Borrador para confirmar · {chosen.length} de {rows.length}</div>
            {rows.map((r, i) => (
              <div key={i} className={`flex flex-wrap items-center gap-2 py-1.5 ${i ? 'border-t border-line' : ''} ${r.on ? '' : 'opacity-50'}`}>
                <button
                  onClick={() => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border-[3px] ${r.on ? 'border-accent bg-accent text-accent-ink' : 'border-line'}`}
                  aria-pressed={r.on}
                  aria-label={r.on ? `No agregar ${r.title}` : `Agregar ${r.title}`}
                >
                  {r.on && <Check size={20} strokeWidth={3} />}
                </button>
                <input
                  className="min-w-0 flex-[3_1_10rem] rounded-xl bg-transparent px-2 py-2 text-xl font-bold outline-none focus:bg-surface-2"
                  value={r.title}
                  maxLength={200}
                  aria-label="Tarea"
                  onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                />
                <select
                  className="min-w-0 flex-[1_1_7rem] rounded-xl bg-surface-2 px-2 py-2 text-base font-semibold outline-none"
                  value={r.memberId ?? ''}
                  aria-label={`Para quién es ${r.title}`}
                  onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, memberId: e.target.value ? Number(e.target.value) : null } : x)))}
                >
                  <option value="">Cualquiera</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
                <input
                  type="date"
                  className="min-w-0 flex-[1_1_8rem] rounded-xl bg-surface-2 px-2 py-2 text-base font-semibold outline-none"
                  value={r.dueDate ?? ''}
                  min={today}
                  aria-label={`Fecha de ${r.title}`}
                  onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, dueDate: e.target.value || null } : x)))}
                />
                <button onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="grid h-10 w-10 shrink-0 place-items-center text-ink-3" aria-label={`Quitar ${r.title}`}>
                  <Trash2 size={20} />
                </button>
              </div>
            ))}
            <p className="mt-1 px-1 text-sm text-ink-3">Sin fecha quedan en «Sin fecha». Para repetir o dar estrellas, editá la tarea después.</p>
          </div>
        )}
      </div>
    </Sheet>
  );
}
