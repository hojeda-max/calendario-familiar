import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { colorClass } from '../lib/colors';
import type { Member } from '../lib/types';
import { useStore } from '../lib/store';

export function Avatar({ member, size = 36, ring = false }: { member: Member | undefined; size?: number; ring?: boolean }) {
  const isImg = member?.avatar?.startsWith('data:image/');
  return (
    <span
      className={`${colorClass(member?.color)} inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-extrabold ${ring ? 'ring-2 ring-surface' : ''}`}
      style={{ width: size, height: size, background: 'var(--m-strong)', color: 'white', fontSize: size * 0.44 }}
      aria-hidden="true"
    >
      {isImg ? <img src={member!.avatar!} alt="" className="h-full w-full object-cover" /> : (member?.avatar || member?.name?.[0] || '?')}
    </span>
  );
}

export function Sheet({ open, onClose, title, children, footer, wide = false }: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  // Se dibuja directo en <body>: dentro de una zona con desplazamiento (pantallas de módulos) Safari en iPhone
  // recorta los elementos fijos y la hoja quedaba cortada y tapada por la barra de abajo.
  return createPortal(
    <div className="anim-fade fixed inset-0 z-50 flex items-end justify-center bg-black/35 sm:items-center sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className={`anim-sheet safe-bottom flex max-h-[94dvh] w-full flex-col rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl ${wide ? 'sm:max-w-3xl' : 'sm:max-w-xl'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-6 pb-2 pt-5">
          <div className="min-w-0 flex-1 text-2xl font-extrabold">{title}</div>
          <button onClick={onClose} className="grid h-12 w-12 place-items-center rounded-full bg-surface-2 text-ink-2 active:scale-95" aria-label="Cerrar">
            <X size={26} />
          </button>
        </div>
        <div className="scroll-y min-h-0 flex-1 px-6 pb-4">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Button({ children, onClick, kind = 'secondary', disabled, type = 'button', className = '', title }: {
  children: ReactNode;
  onClick?: () => void;
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  type?: 'button' | 'submit';
  className?: string;
  title?: string;
}) {
  const styles = {
    primary: 'bg-accent text-accent-ink',
    secondary: 'bg-surface-2 text-ink border border-line',
    danger: 'bg-transparent text-danger border border-line',
    ghost: 'bg-transparent text-ink-2',
  }[kind];
  return (
    <button
      type={type}
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-5 text-lg font-bold transition active:scale-[0.97] disabled:opacity-50 ${styles} ${className}`}
    >
      {children}
    </button>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-8 w-14 shrink-0 rounded-full transition ${checked ? 'bg-accent' : 'bg-line'}`}
    >
      <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? 'left-7' : 'left-1'}`} />
    </button>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={`anim-sheet max-w-xl rounded-2xl px-5 py-3 text-lg font-semibold shadow-xl ${
            t.kind === 'error' ? 'bg-danger text-white' : t.kind === 'ok' ? 'bg-[#2f7d4a] text-white' : 'bg-ink text-bg'
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}

let fieldId = 0;
/** Campo con etiqueta. Con `group`, agrupa varios controles (botones, fecha + hora) sin asociar la etiqueta a uno solo. */
export function Field({ label, children, hint, group = false }: { label: string; children: ReactNode; hint?: ReactNode; group?: boolean }) {
  if (group) {
    const id = `fld-${++fieldId}`;
    return (
      <div className="block" role="group" aria-labelledby={id}>
        <span id={id} className="mb-1.5 block text-base font-bold text-ink-2">{label}</span>
        {children}
        {hint && <span className="mt-1 block text-sm text-ink-3">{hint}</span>}
      </div>
    );
  }
  return (
    <label className="block">
      <span className="mb-1.5 block text-base font-bold text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-ink-3">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'w-full min-h-14 rounded-2xl border border-line bg-surface-2 px-4 text-xl text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';
