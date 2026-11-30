// Piezas compartidas por los módulos de organización familiar.
import { useEffect, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import type { Member } from '../lib/types';
import { colorClass } from '../lib/colors';
import { fastPoll } from '../lib/store';
import { Avatar } from './ui';

/** Contenedor de pantalla de módulo: barra superior fija y contenido con desplazamiento. */
export function ModuleScreen({ toolbar, children, fab }: { toolbar: ReactNode; children: ReactNode; fab?: { label: string; onClick: () => void } }) {
  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-3 px-2 sm:px-0 short:gap-2">
      <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
      <div className="scroll-y min-h-0 flex-1 pb-28 sm:pb-2">{children}</div>
      {fab && (
        <button
          onClick={fab.onClick}
          className="fixed bottom-24 right-5 z-30 grid h-16 w-16 place-items-center rounded-full bg-accent text-accent-ink shadow-xl active:scale-95 sm:hidden"
          aria-label={fab.label}
        >
          <Plus size={32} />
        </button>
      )}
    </div>
  );
}

export function ScreenTitle({ children }: { children: ReactNode }) {
  return <h1 className="mr-auto px-2 text-2xl font-extrabold sm:text-3xl short:!text-xl">{children}</h1>;
}

/** Botones de opción grandes (segmentos), cómodos para el dedo. */
export function Segmented<T extends string>({ value, options, onChange, className = '' }: {
  value: T;
  options: { id: T; label: ReactNode }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={`no-scrollbar flex overflow-x-auto rounded-2xl bg-surface p-1 shadow-soft ${className}`} role="tablist">
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`h-11 flex-1 whitespace-nowrap rounded-xl px-4 text-base font-bold transition short:h-9 ${value === o.id ? 'bg-accent text-accent-ink' : 'text-ink-2'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Chips para elegir una opción (o ninguna) entre varias. */
export function ChipChoice<T extends string | number>({ value, options, onChange }: {
  value: T;
  options: { id: T; label: ReactNode }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={String(o.id)}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`min-h-12 rounded-2xl border px-4 text-lg font-bold transition active:scale-[0.97] ${value === o.id ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface-2 text-ink-2'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Elegir integrante (o "nadie"). */
export function MemberChoice({ members, value, onChange, noneLabel = 'Cualquiera' }: {
  members: Member[];
  value: number | null;
  onChange: (id: number | null) => void;
  noneLabel?: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
        className={`min-h-12 rounded-full border px-4 text-lg font-bold ${value === null ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-surface-2 text-ink-2'}`}
      >
        {noneLabel}
      </button>
      {members.map((m) => {
        const on = value === m.id;
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(m.id)}
            className={`${colorClass(m.color)} inline-flex min-h-12 items-center gap-2 rounded-full border-2 py-1 pl-1 pr-4 text-lg font-bold transition ${on ? '' : 'opacity-60'}`}
            style={{ background: 'var(--m-soft)', color: 'var(--m-ink)', borderColor: on ? 'var(--m-strong)' : 'transparent' }}
          >
            <Avatar member={m} size={34} /> {m.name}
          </button>
        );
      })}
    </div>
  );
}

/** Filtro por integrante en la barra superior. */
export function MemberFilter({ members, value, onChange }: { members: Member[]; value: number | 'all'; onChange: (v: number | 'all') => void }) {
  return (
    <div className="no-scrollbar flex max-w-full gap-1.5 overflow-x-auto">
      <button
        onClick={() => onChange('all')}
        className={`min-h-11 shrink-0 rounded-full px-4 text-base font-bold ${value === 'all' ? 'bg-ink text-bg' : 'bg-surface text-ink-2 shadow-soft'}`}
      >
        Todos
      </button>
      {members.map((m) => (
        <button
          key={m.id}
          onClick={() => onChange(value === m.id ? 'all' : m.id)}
          aria-pressed={value === m.id}
          className={`${colorClass(m.color)} inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3 text-base font-bold transition ${value !== 'all' && value !== m.id ? 'opacity-45' : ''}`}
          style={{ background: 'var(--m-soft)', color: 'var(--m-ink)' }}
        >
          <Avatar member={m} size={30} /> {m.name}
        </button>
      ))}
    </div>
  );
}

/** Grilla de emojis para elegir un ícono. */
export function EmojiGrid({ options, value, onChange }: { options: string[]; value: string | null; onChange: (v: string | null) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((e) => (
        <button
          key={e}
          type="button"
          onClick={() => onChange(value === e ? null : e)}
          aria-pressed={value === e}
          className={`grid h-12 w-12 place-items-center rounded-xl text-2xl transition ${value === e ? 'bg-accent-soft ring-2 ring-accent' : 'bg-surface-2'}`}
        >
          {e}
        </button>
      ))}
    </div>
  );
}

/** Consultas de cambios más frecuentes mientras esta pantalla está abierta (listas compartidas). */
export function useFastPoll() {
  useEffect(() => {
    fastPoll(true);
    return () => fastPoll(false);
  }, []);
}

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-12 text-center">
      <div className="text-6xl" aria-hidden>{icon}</div>
      <div className="mt-3 text-2xl font-extrabold">{title}</div>
      {text && <p className="mt-2 text-lg text-ink-2">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
