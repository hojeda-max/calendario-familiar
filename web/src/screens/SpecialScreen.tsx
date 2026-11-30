import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useStore, toast } from '../lib/store';
import { orgChange, uid, useOrg } from '../lib/org';
import { useMinute } from '../lib/hooks';
import { colorClass } from '../lib/colors';
import type { Member, SpecialData, SpecialDate, SpecialKind } from '../lib/types';
import { countdownText, kindInfo, KINDS, nextOccurrence, upcoming, type Occurrence } from '../lib/special';
import { daysBetween, fmtDayMonth, fmtFullDate, localDate } from '../lib/time';
import { Avatar, Button, Field, inputCls, Sheet, Toggle } from '../components/ui';
import { ChipChoice, EmptyState, MemberChoice, ModuleScreen, ScreenTitle } from '../components/common';

export const SPECIAL_KEY = 'special';
export const SPECIAL_PATH = '/api/special';

export function occurrenceLabel(o: Occurrence) {
  const range = o.end !== o.start ? `${fmtDayMonth(o.start)} al ${fmtDayMonth(o.end)}` : fmtDayMonth(o.start);
  if (o.age !== null) return `${range} · ${o.item.kind === 'birthday' ? `cumple ${o.age}` : `${o.age} años`}`;
  return range;
}

export function SpecialScreen() {
  const boot = useStore((s) => s.boot)!;
  const data = useOrg<SpecialData>(SPECIAL_KEY, SPECIAL_PATH);
  const now = useMinute();
  const today = localDate(now, boot.settings.timeZone);
  const [edit, setEdit] = useState<Partial<SpecialDate> | null>(null);
  const members = new Map(boot.members.map((m) => [m.id, m]));
  const items = data?.items ?? [];
  const next = upcoming(items, today);
  const past = items.map((i) => nextOccurrence(i, today)).filter((o) => o.past).sort((a, b) => b.start.localeCompare(a.start));
  const holidays = (data?.holidays ?? []).filter((h) => h.date >= today);

  return (
    <ModuleScreen
      fab={{ label: 'Nueva fecha', onClick: () => setEdit({}) }}
      toolbar={
        <>
          <ScreenTitle>Fechas especiales</ScreenTitle>
          <span className="hidden sm:block">
            <Button kind="primary" className="h-14 short:h-11" onClick={() => setEdit({})}>
              <Plus size={24} /> Fecha
            </Button>
          </span>
        </>
      }
    >
      {!data ? null : next.length === 0 && holidays.length === 0 && past.length === 0 ? (
        <EmptyState
          icon="🎈"
          title="Sin fechas especiales todavía"
          text="Agregá cumpleaños, aniversarios, viajes o vacaciones y mirá cuántos días faltan."
          action={<Button kind="primary" onClick={() => setEdit({})}><Plus size={22} /> Agregar fecha</Button>}
        />
      ) : (
        <div className="space-y-6">
          {next.length > 0 && (
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(15rem, 1fr))' }}>
              {next.map((o) => (
                <CountdownCard key={o.item.id} o={o} member={o.item.member_id ? members.get(o.item.member_id) : undefined} onClick={() => setEdit(o.item)} />
              ))}
            </div>
          )}
          {holidays.length > 0 && (
            <section>
              <h2 className="mb-2 px-1 text-xl font-extrabold text-ink-2">Próximos feriados</h2>
              <div className="overflow-hidden rounded-2xl bg-surface shadow-soft">
                {holidays.map((h, i) => {
                  const d = daysBetween(today, h.date);
                  return (
                    <div key={h.date + h.title} className={`flex min-h-14 items-center gap-3 px-4 ${i ? 'border-t border-line' : ''}`}>
                      <span className="text-2xl" aria-hidden>🎉</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-lg font-bold">{h.title}</span>
                        <span className="block text-sm text-ink-2">{fmtFullDate(h.date)}</span>
                      </span>
                      <span className="tabular shrink-0 text-lg font-extrabold text-accent">{countdownText({ days: d, ongoing: false, past: false })}</span>
                    </div>
                  );
                })}
              </div>
              <p className="mt-1 px-1 text-sm text-ink-3">Vienen del calendario de feriados de Google que esté habilitado en Configuración → Calendarios.</p>
            </section>
          )}
          {past.length > 0 && (
            <section>
              <h2 className="mb-2 px-1 text-xl font-extrabold text-ink-3">Ya pasaron</h2>
              <div className="flex flex-wrap gap-2">
                {past.map((o) => (
                  <button key={o.item.id} onClick={() => setEdit(o.item)} className="min-h-11 rounded-full bg-surface px-4 text-base font-bold text-ink-2 shadow-soft">
                    {o.item.emoji ?? kindInfo(o.item.kind).emoji} {o.item.title} · {fmtDayMonth(o.start)}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      <SpecialForm item={edit} onClose={() => setEdit(null)} members={boot.members} today={today} />
    </ModuleScreen>
  );
}

function CountdownCard({ o, member, onClick }: { o: Occurrence; member?: Member; onClick: () => void }) {
  const big = o.days === 0 || o.ongoing;
  return (
    <button onClick={onClick} className={`${colorClass(member?.color ?? 'gray')} relative flex min-h-40 flex-col rounded-3xl p-4 text-left shadow-soft transition active:scale-[0.98]`} style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}>
      <div className="flex items-start gap-2">
        <span className="text-4xl" aria-hidden>{o.item.emoji ?? kindInfo(o.item.kind).emoji}</span>
        <span className="ml-auto flex items-center gap-1">
          {member && <Avatar member={member} size={30} />}
          {!o.item.countdown && <span className="rounded-full bg-surface/70 px-2 py-0.5 text-xs font-bold text-ink-2">No en Inicio</span>}
        </span>
      </div>
      <div className="mt-2 line-clamp-2 text-xl font-extrabold leading-tight">{o.item.title}</div>
      <div className="text-base font-semibold opacity-80">{occurrenceLabel(o)}</div>
      <div className="mt-auto pt-2">
        {big ? (
          <span className="text-3xl font-black">{countdownText(o)}</span>
        ) : o.days === 1 ? (
          <span className="text-3xl font-black">Mañana</span>
        ) : (
          <span className="tabular">
            <span className="text-4xl font-black">{o.days}</span> <span className="text-lg font-bold">días</span>
          </span>
        )}
      </div>
    </button>
  );
}

export function SpecialForm({ item, onClose, members, today }: { item: Partial<SpecialDate> | null; onClose: () => void; members: Member[]; today: string }) {
  if (!item) return null;
  return <SpecialFormInner key={item.id ?? 'new'} item={item} onClose={onClose} members={members} today={today} />;
}

function SpecialFormInner({ item, onClose, members, today }: { item: Partial<SpecialDate>; onClose: () => void; members: Member[]; today: string }) {
  const isNew = !item.id;
  const [title, setTitle] = useState(item.title ?? '');
  const [kind, setKind] = useState<SpecialKind>(item.kind ?? 'birthday');
  const [date, setDate] = useState(item.date ?? today);
  const [hasEnd, setHasEnd] = useState(Boolean(item.end_date));
  const [endDate, setEndDate] = useState(item.end_date ?? item.date ?? today);
  const [yearly, setYearly] = useState(item.yearly ?? true);
  const [memberId, setMemberId] = useState<number | null>(item.member_id ?? null);
  const [emoji, setEmoji] = useState<string | null>(item.emoji ?? null);
  const [countdown, setCountdown] = useState(item.countdown ?? true);
  const [confirm, setConfirm] = useState(false);

  const pickKind = (k: SpecialKind) => {
    setKind(k);
    if (isNew) {
      setYearly(kindInfo(k).yearly);
      setHasEnd(k === 'trip' || k === 'vacation');
    }
  };
  const save = () => {
    if (!title.trim()) return toast('Escribí un título', 'error');
    if (hasEnd && endDate < date) return toast('La fecha de fin es anterior a la de inicio', 'error');
    const id = item.id ?? uid();
    const rec: SpecialDate = { id, title: title.trim(), kind, date, end_date: hasEnd ? endDate : null, yearly, member_id: memberId, emoji, countdown };
    orgChange<SpecialData>(
      SPECIAL_KEY,
      'PUT',
      `/api/special/${id}`,
      { title: rec.title, kind, date, endDate: rec.end_date, yearly, memberId, emoji, countdown },
      rec.title,
      (d) => ({ ...d, items: isNew ? [...d.items, rec] : d.items.map((x) => (x.id === id ? rec : x)) }),
    );
    toast(isNew ? 'Fecha agregada' : 'Fecha guardada', 'ok');
    onClose();
  };
  const del = () => {
    orgChange<SpecialData>(SPECIAL_KEY, 'DELETE', `/api/special/${item.id}`, undefined, item.title ?? '', (d) => ({ ...d, items: d.items.filter((x) => x.id !== item.id) }));
    onClose();
  };

  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title={isNew ? 'Nueva fecha especial' : 'Editar fecha'}
      footer={
        confirm ? (
          <>
            <span className="mr-auto text-lg font-bold">¿Eliminar esta fecha?</span>
            <Button kind="ghost" onClick={() => setConfirm(false)}>Cancelar</Button>
            <Button kind="danger" onClick={del}><Trash2 size={20} /> Eliminar</Button>
          </>
        ) : (
          <>
            {!isNew && <Button kind="danger" className="mr-auto" onClick={() => setConfirm(true)}><Trash2 size={20} /> Eliminar</Button>}
            <Button kind="ghost" onClick={onClose}>Cancelar</Button>
            <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        <Field label="Tipo" group>
          <ChipChoice value={kind} onChange={pickKind} options={KINDS.map((k) => ({ id: k.id, label: `${k.emoji} ${k.label}` }))} />
        </Field>
        <Field label="Título">
          <input className={inputCls} value={title} maxLength={120} placeholder={kind === 'birthday' ? 'Por ejemplo: Cumple de Magnolia' : 'Por ejemplo: Vacaciones en la costa'} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={kind === 'birthday' ? 'Fecha de nacimiento' : hasEnd ? 'Desde' : 'Fecha'} hint={kind === 'birthday' ? 'Con el año de nacimiento se muestra cuántos cumple.' : undefined}>
            <input
              type="date"
              className={inputCls}
              value={date}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                // Si el inicio pasa a ser posterior al fin, el fin se mueve con él (conserva la duración).
                if (endDate < v) setEndDate(v);
                setDate(v);
              }}
            />
          </Field>
          {hasEnd && (
            <Field label="Hasta">
              <input type="date" className={inputCls} value={endDate} min={date} onChange={(e) => e.target.value && setEndDate(e.target.value)} />
            </Field>
          )}
        </div>
        <div className="space-y-2 rounded-2xl bg-surface-2 p-3">
          <label className="flex items-center justify-between gap-3">
            <span className="text-lg font-bold">Dura varios días</span>
            <Toggle checked={hasEnd} onChange={setHasEnd} label="Dura varios días" />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="text-lg font-bold">Se repite todos los años</span>
            <Toggle checked={yearly} onChange={setYearly} label="Se repite todos los años" />
          </label>
          <label className="flex items-center justify-between gap-3">
            <span className="text-lg font-bold">Mostrar la cuenta regresiva en Inicio</span>
            <Toggle checked={countdown} onChange={setCountdown} label="Mostrar en Inicio" />
          </label>
        </div>
        <Field label="Integrante" group>
          <MemberChoice members={members} value={memberId} onChange={setMemberId} noneLabel="Nadie en particular" />
        </Field>
        <Field label="Ícono" hint="Opcional: si no elegís, se usa el del tipo." group>
          <div className="flex flex-wrap gap-1.5">
            {['🎂', '🎁', '💞', '💍', '✈️', '🏖️', '⛰️', '🎄', '🎉', '⭐', '🎓', '⚽', '🎭', '🏥', '👶', '🐶'].map((e) => (
              <button key={e} type="button" onClick={() => setEmoji(emoji === e ? null : e)} aria-pressed={emoji === e} className={`grid h-12 w-12 place-items-center rounded-xl text-2xl ${emoji === e ? 'bg-accent-soft ring-2 ring-accent' : 'bg-surface-2'}`}>
                {e}
              </button>
            ))}
          </div>
        </Field>
      </div>
    </Sheet>
  );
}
