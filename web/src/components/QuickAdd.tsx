// Creación inteligente de eventos: se escribe o se dicta una frase ("Mañana Magnolia tiene pediatra a las
// 16:30"), o se elige una foto/captura de una invitación, y se prepara un borrador para confirmar.
// La frase se interpreta en el dispositivo (gratis, sin conexión); la IA es opcional para capturas,
// invitaciones y textos largos. Los audios de voz (por ejemplo, de WhatsApp) se pasan a texto en el servidor.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AudioLines, CalendarPlus, Camera, Check, Mic, MicOff, Pencil, Sparkles, Square, X } from 'lucide-react';
import { createEvent, toast, useStore } from '../lib/store';
import { useMinute } from '../lib/hooks';
import { useViewEvents } from '../lib/viewmodel';
import { fold, parseEvent, type EventDraft } from '../lib/nlp';
import { aiParse, calendarFor, conflictsFor, draftToInput, transcribeAudio, writableCal } from '../lib/assistant';
import { canDictate, canRecord, dictate, startRecording } from '../lib/speech';
import { colorClass } from '../lib/colors';
import { addDays, fmtLongDate, hhmm, localDate, minutesOfDay } from '../lib/time';
import type { Bootstrap, EventInput } from '../lib/types';
import { Avatar, Button, Sheet } from './ui';

const EXAMPLES = [
  'Mañana Magnolia tiene pediatra a las 16:30',
  'El viernes cena en lo de la abuela a las 21',
  'Julieta yoga todos los martes a las 19',
  'Vacaciones del 2 al 15 de enero',
];
const REC: Record<EventInput['recurrence'], string> = {
  none: '', daily: 'Todos los días', weekly: 'Cada semana', weekdays: 'Días hábiles', monthly: 'Cada mes', yearly: 'Cada año', keep: '',
};

export function QuickAdd({ open, onClose, onAdjust, initialText = '', initialFile }: {
  open: boolean;
  onClose: () => void;
  onAdjust: (draft: Partial<EventInput>) => void;
  initialText?: string;
  /** Audio o imagen compartidos desde otra app (por ejemplo, una nota de voz de WhatsApp). */
  initialFile?: File;
}) {
  if (!open) return null;
  return <QuickAddInner onClose={onClose} onAdjust={onAdjust} initialText={initialText} initialFile={initialFile} />;
}

const isAudio = (f: File) => f.type.startsWith('audio/') || /\.(opus|ogg|oga|m4a|mp3|wav|aac|webm|amr)$/i.test(f.name);

function QuickAddInner({ onClose, onAdjust, initialText, initialFile }: { onClose: () => void; onAdjust: (d: Partial<EventInput>) => void; initialText: string; initialFile?: File }) {
  const boot = useStore((s) => s.boot)!;
  const online = useStore((s) => s.online);
  const demo = useStore((s) => s.demo);
  const now = useMinute();
  const tz = boot.settings.timeZone;
  const today = localDate(now, tz);
  const [text, setText] = useState(initialText);
  const [listening, setListening] = useState(false);
  const [ai, setAi] = useState<{ drafts: EventDraft[]; note: string | null; preview?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<Set<number>>(new Set());
  const stopRef = useRef<(() => void) | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null);
  const [recording, setRecording] = useState(false);
  const alive = useRef(true); // la hoja sigue abierta (el permiso del micrófono puede llegar después de cerrarla)
  const starting = useRef(false);
  const [hearing, setHearing] = useState(false); // pasando un audio a texto
  const aiOn = Boolean(boot.ai) && !demo;
  const audioOn = Boolean(boot.transcribe) && !demo;
  // Sin dictado del navegador (p. ej., Fully Kiosk), el micrófono graba y el servidor lo pasa a texto.
  const micMode: 'dictate' | 'record' | null = canDictate() ? 'dictate' : audioOn && canRecord() ? 'record' : null;
  const canWrite = boot.calendars.some(writableCal);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopRef.current?.();
      recRef.current?.cancel();
      recRef.current = null;
    };
  }, []);
  // Lo compartido desde otra app se procesa al abrir.
  useEffect(() => {
    if (!initialFile) return;
    if (isAudio(initialFile)) hearAudio(initialFile);
    else if (initialFile.type.startsWith('image/') && aiOn) runAi(initialFile);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const local = useMemo(
    () => (text.trim().length >= 3 ? parseEvent(text, { today, nowMin: minutesOfDay(now, tz), members: boot.members }) : null),
    [text, today, now, tz, boot.members],
  );
  const drafts = ai ? ai.drafts : local ? [local] : [];
  // Frases largas (correos, mensajes pegados) se entienden mejor con IA.
  const long = text.length > 140 || text.split('\n').length > 2;

  const mic = () => {
    if (micMode === 'record') return recordMic();
    if (listening) {
      stopRef.current?.();
      return;
    }
    setAi(null);
    setListening(true);
    stopRef.current = dictate(
      (t) => setText(t),
      (err) => {
        setListening(false);
        stopRef.current = null;
        if (err) toast(err, 'error');
      },
    );
  };

  const runAi = async (file?: File, withText = text) => {
    if (!online) return toast('La IA necesita conexión a Internet', 'error');
    setBusy(true);
    try {
      const r = await aiParse({ text: withText.trim() || undefined, file }, boot);
      setAi({ ...r, preview: file ? URL.createObjectURL(file) : undefined });
      setAdded(new Set());
      if (!r.drafts.length) toast(r.note ?? 'No se encontraron eventos', 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  /** Audio → texto (servidor) → borrador: con IA si está activada, si no con el intérprete local. */
  const hearAudio = async (audio: Blob) => {
    if (!online) return toast('Los audios necesitan conexión a Internet', 'error');
    setAi(null);
    setHearing(true);
    try {
      const said = await transcribeAudio(audio);
      setText(said);
      if (aiOn) await runAi(undefined, said);
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setHearing(false);
    }
  };

  const recordMic = async () => {
    if (recRef.current) {
      const r = recRef.current;
      recRef.current = null;
      setRecording(false);
      hearAudio(await r.stop());
      return;
    }
    if (starting.current) return;
    starting.current = true;
    try {
      const r = await startRecording((audio) => {
        recRef.current = null;
        if (!alive.current) return;
        setRecording(false);
        hearAudio(audio);
      });
      // Si se cerró mientras se pedía el permiso, se suelta el micrófono sin mandar nada.
      if (!alive.current) return r.cancel();
      recRef.current = r;
      setRecording(true);
    } catch (e) {
      if (alive.current) toast((e as Error).message, 'error');
    } finally {
      starting.current = false;
    }
  };

  const add = async (d: EventDraft, i: number) => {
    if (!d.title.trim()) return toast('Falta el título: escribilo en el borrador', 'error');
    const input = draftToInput(d, boot);
    if (!input.calendarId) return toast('No hay un calendario donde guardarlo', 'error');
    const ok = await createEvent(input);
    if (!ok) return;
    toast(`Agendado: ${d.title}`, 'ok');
    const next = new Set(added).add(i);
    setAdded(next);
    if (next.size >= drafts.length) onClose();
  };

  const updateDraft = (i: number, patch: Partial<EventDraft>) => {
    if (ai) setAi({ ...ai, drafts: ai.drafts.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
    else if (local) {
      // Para el borrador local, se pasa a "fijo" (deja de recalcularse con el texto).
      setAi({ drafts: [{ ...local, ...patch }], note: null });
    }
  };

  return (
    <Sheet open onClose={onClose} wide title={<span className="inline-flex items-center gap-2"><Sparkles className="text-accent" size={26} /> Agendar con una frase</span>}>
      {!canWrite ? (
        <p className="text-lg text-ink-2">Todavía no hay calendarios de Google con permiso de escritura. Un administrador puede elegirlos en Configuración → Calendarios.</p>
      ) : (
        <div className="space-y-4">
          <div className="relative">
            <textarea
              className="min-h-28 w-full resize-none rounded-2xl border border-line bg-surface-2 px-4 py-3 pr-16 text-2xl font-semibold text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
              placeholder={listening || recording ? 'Te escucho… (tocá ■ al terminar)' : hearing ? 'Pasando el audio a texto…' : 'Escribí o dictá, por ejemplo: "Mañana Magnolia tiene pediatra a las 16:30"'}
              value={text}
              autoFocus={!initialText}
              maxLength={20000}
              enterKeyHint="done"
              onChange={(e) => {
                setText(e.target.value);
                if (ai && !ai.preview) setAi(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && drafts.length === 1 && !long) {
                  e.preventDefault();
                  add(drafts[0], 0);
                }
              }}
            />
            {micMode && (
              <button
                onClick={mic}
                disabled={hearing}
                className={`absolute right-2 top-2 grid h-12 w-12 place-items-center rounded-full ${listening || recording ? 'animate-pulse bg-danger text-white' : 'bg-accent-soft text-accent'}`}
                aria-label={recording ? 'Terminar de grabar' : listening ? 'Dejar de escuchar' : 'Dictar'}
                title={recording ? 'Terminar de grabar' : listening ? 'Dejar de escuchar' : 'Dictar'}
              >
                {recording ? <Square size={22} fill="currentColor" /> : listening ? <MicOff size={24} /> : <Mic size={24} />}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {audioOn && (
              <>
                <Button onClick={() => audioRef.current?.click()} disabled={busy || hearing || recording}>
                  <AudioLines size={20} /> Desde un audio
                </Button>
                <input
                  ref={audioRef}
                  type="file"
                  accept="audio/*,.opus,.ogg,.oga,.m4a,.mp3,.wav,.aac,.webm"
                  className="hidden"
                  aria-label="Elegir un audio"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) hearAudio(f);
                  }}
                />
              </>
            )}
            {aiOn && (
              <>
                <Button onClick={() => fileRef.current?.click()} disabled={busy}>
                  <Camera size={20} /> Desde una foto o captura
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  aria-label="Elegir una foto o captura"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) runAi(f);
                  }}
                />
                {text.trim().length >= 3 && (
                  <Button kind={long ? 'primary' : 'secondary'} onClick={() => runAi()} disabled={busy}>
                    <Sparkles size={20} /> {busy ? 'Leyendo…' : 'Interpretar con IA'}
                  </Button>
                )}
              </>
            )}
            {hearing && <span className="text-lg font-semibold text-ink-2">Escuchando el audio… (unos segundos)</span>}
            {busy && <span className="text-lg font-semibold text-ink-2">La IA está leyendo… (unos segundos)</span>}
            {ai && (
              <Button kind="ghost" onClick={() => setAi(null)}>
                <X size={20} /> Descartar resultado
              </Button>
            )}
          </div>

          {!text && !ai && (
            <div>
              <div className="mb-2 text-base font-bold text-ink-3">Tocá un ejemplo para probar</div>
              <div className="flex flex-wrap gap-2">
                {EXAMPLES.map((x) => (
                  <button key={x} onClick={() => setText(x)} className="min-h-11 rounded-full bg-surface-2 px-4 text-left text-base font-semibold text-ink-2 active:scale-[0.98]">
                    “{x}”
                  </button>
                ))}
              </div>
              {!aiOn && (
                <p className="mt-3 text-sm text-ink-3">
                  La frase se interpreta en este dispositivo. {boot.aiStatus === 'invalid' ? 'La clave de la IA no es válida: un administrador puede revisarla en Railway.' : 'Con la IA activada también se pueden leer capturas e invitaciones.'}
                </p>
              )}
            </div>
          )}

          {ai?.preview && <img src={ai.preview} alt="Imagen enviada" className="max-h-40 rounded-2xl object-contain" />}
          {ai?.note && <p className="rounded-2xl bg-surface-2 px-4 py-3 text-lg text-ink-2">💬 {ai.note}</p>}

          {drafts.map((d, i) => (
            <DraftCard
              key={i}
              d={d}
              boot={boot}
              today={today}
              added={added.has(i)}
              onChange={(p) => updateDraft(i, p)}
              onAdd={() => add(d, i)}
              onAdjust={() => {
                onAdjust(draftToInput(d, boot));
              }}
            />
          ))}
          {!aiOn && long && <p className="text-base text-ink-3">Para textos largos (por ejemplo, un correo pegado), revisá el borrador: puede que haga falta ajustarlo.</p>}
        </div>
      )}
    </Sheet>
  );
}

function DraftCard({ d, boot, today, added, onChange, onAdd, onAdjust }: {
  d: EventDraft;
  boot: Bootstrap;
  today: string;
  added: boolean;
  onChange: (p: Partial<EventDraft>) => void;
  onAdd: () => void;
  onAdjust: () => void;
}) {
  const events = useViewEvents();
  const cal = calendarFor(boot, d.memberIds);
  const member = boot.members.find((m) => m.id === cal?.member_id);
  const writableMembers = boot.members.filter((m) => boot.calendars.some((c) => writableCal(c) && c.member_id === m.id));
  const conflicts = boot.settings.automations.overlapWarning ? conflictsFor(d, events, boot) : [];
  const rel = d.date === today ? 'Hoy' : d.date === addDays(today, 1) ? 'Mañana' : null;
  const when = d.allDay
    ? d.endDate !== d.date
      ? `Del ${fmtLongDate(d.date).toLowerCase()} al ${fmtLongDate(d.endDate).toLowerCase()}`
      : `${rel ? `${rel}, ` : ''}${rel ? fmtLongDate(d.date).toLowerCase() : fmtLongDate(d.date)} · todo el día`
    : `${rel ? `${rel}, ${fmtLongDate(d.date).toLowerCase()}` : fmtLongDate(d.date)} · ${d.startTime} a ${d.endTime}`;
  return (
    <div className={`${colorClass(member?.color ?? 'gray')} rounded-3xl border-2 p-4`} style={{ borderColor: 'var(--m-strong)', background: 'color-mix(in srgb, var(--m-soft) 60%, var(--surface))' }}>
      <div className="mb-1 text-sm font-bold uppercase tracking-wide text-ink-3">Borrador para confirmar</div>
      <input
        className="w-full rounded-xl bg-transparent px-1 text-3xl font-extrabold outline-none focus:bg-surface"
        value={d.title}
        placeholder="Título del evento"
        aria-label="Título"
        disabled={added}
        onChange={(e) => onChange({ title: e.target.value })}
      />
      <div className="mt-2 space-y-1 text-xl font-semibold">
        <div className={!d.found.date ? 'text-ink-2' : ''}>📅 {when}{!d.found.date && <span className="text-base text-ink-3"> (no se indicó la fecha)</span>}</div>
        {REC[d.recurrence] && <div>🔁 {REC[d.recurrence]}</div>}
        {d.location && <div>📍 {d.location}</div>}
        {typeof d.reminder === 'number' && <div>🔔 Aviso {d.reminder >= 60 && d.reminder % 60 === 0 ? `${d.reminder / 60} h` : `${d.reminder} min`} antes</div>}
        {d.description && <div className="line-clamp-2 text-base text-ink-2">📝 {d.description}</div>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="¿Para quién es?">
        {writableMembers.map((m) => {
          const on = member?.id === m.id;
          return (
            <button
              key={m.id}
              disabled={added}
              onClick={() => onChange({ memberIds: [m.id], found: { ...d.found, member: true } })}
              className={`${colorClass(m.color)} inline-flex min-h-11 items-center gap-2 rounded-full border-2 py-1 pl-1 pr-3 text-base font-bold transition ${on ? '' : 'opacity-50'}`}
              style={{ background: 'var(--m-soft)', color: 'var(--m-ink)', borderColor: on ? 'var(--m-strong)' : 'transparent' }}
              aria-pressed={on}
            >
              <Avatar member={m} size={30} /> {m.name}
            </button>
          );
        })}
      </div>
      {!d.found.member && <p className="mt-1 text-base text-ink-3">No se nombró a nadie: elegí para quién es.</p>}
      {d.notes.map((n) => (
        <p key={n} className="mt-2 text-base font-semibold text-ink-2">ℹ️ {n}</p>
      ))}
      {conflicts.length > 0 && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-surface px-3 py-2 text-lg font-semibold text-danger">
          <AlertTriangle size={22} className="mt-0.5 shrink-0" />
          <span>
            {conflicts.some((c) => fold(c.summary).trim() === fold(d.title).trim())
              ? `Parece que ya está agendado: “${d.title}” (${hhmm(conflicts.find((c) => fold(c.summary).trim() === fold(d.title).trim())!.startMin)}).`
              : <>Se superpone con {conflicts.slice(0, 2).map((c) => `“${c.summary}” (${hhmm(c.startMin)})`).join(' y ')}{conflicts.length > 2 ? ` y ${conflicts.length - 2} más` : ''}.</>}
          </span>
        </div>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {added ? (
          <span className="inline-flex min-h-12 items-center gap-2 text-lg font-bold text-[#2f7d4a]"><Check size={22} /> Agendado</span>
        ) : (
          <>
            <Button kind="ghost" onClick={onAdjust}><Pencil size={20} /> Ajustar detalles</Button>
            <Button kind="primary" onClick={onAdd} className="min-w-44"><CalendarPlus size={22} /> Agendar</Button>
          </>
        )}
      </div>
    </div>
  );
}
