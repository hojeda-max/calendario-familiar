import { useState } from 'react';
import { CalendarHeart, KeyRound, Play } from 'lucide-react';
import { api } from '../lib/api';
import { startDemo, useStore } from '../lib/store';
import { Button, Field, inputCls } from '../components/ui';

export function Login() {
  const err = useStore((s) => s.loginError);
  const googleConfigured = useStore((s) => s.googleConfigured);
  const online = useStore((s) => s.online);
  const [pair, setPair] = useState(false);
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-[2rem] bg-surface p-8 text-center shadow-soft">
        <CalendarHeart size={64} className="mx-auto text-accent" strokeWidth={1.6} />
        <h1 className="mt-3 text-3xl font-extrabold">Calendario familiar</h1>
        <p className="mt-2 text-lg text-ink-2">La organización de la casa, en un solo lugar.</p>
        {err && <div className="mt-4 rounded-2xl bg-accent-soft p-3 text-left font-semibold text-danger">{err}</div>}
        {!online && <div className="mt-4 rounded-2xl bg-surface-2 p-3 font-semibold text-ink-2">Sin conexión a Internet.</div>}
        {pair ? (
          <PairForm onCancel={() => setPair(false)} />
        ) : (
          <div className="mt-6 flex flex-col gap-3">
            <a
              href="/api/auth/google/start?purpose=login"
              className={`inline-flex min-h-14 items-center justify-center gap-3 rounded-2xl bg-ink px-5 text-lg font-bold text-bg ${googleConfigured ? '' : 'pointer-events-none opacity-50'}`}
            >
              <GoogleG /> Ingresar con Google
            </a>
            {!googleConfigured && <p className="text-sm text-ink-3">El inicio de sesión con Google todavía no está configurado en el servidor.</p>}
            <Button onClick={() => setPair(true)}>
              <KeyRound size={20} /> Vincular este dispositivo con un código
            </Button>
            <Button kind="ghost" onClick={startDemo}>
              <Play size={20} /> Ver demostración
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function PairForm({ onCancel }: { onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('Tablet de la cocina');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/api/auth/pair', { method: 'POST', body: { code, name } });
      location.href = '/';
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <form
      className="mt-6 space-y-4 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p className="text-ink-2">Un administrador genera el código en Configuración → Usuarios y dispositivos.</p>
      <Field label="Código de 6 dígitos">
        <input
          className={`${inputCls} tabular text-center text-3xl font-extrabold tracking-[0.4em]`}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          autoFocus
        />
      </Field>
      <Field label="Nombre de este dispositivo">
        <input className={inputCls} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </Field>
      {err && <div className="font-bold text-danger">{err}</div>}
      <div className="flex gap-2">
        <Button kind="ghost" onClick={onCancel}>Volver</Button>
        <Button kind="primary" type="submit" className="flex-1" disabled={busy || code.length !== 6 || !name.trim()}>
          Vincular
        </Button>
      </div>
    </form>
  );
}

function GoogleG() {
  return (
    <svg width="22" height="22" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
