// Configuración del PIN opcional: en "Este dispositivo" y, para administradores, a distancia desde
// "Usuarios y dispositivos" (por ejemplo, para quitarlo si alguien se lo olvidó).
import { useState } from 'react';
import { Check, Lock, LockOpen } from 'lucide-react';
import { api } from '../lib/api';
import { LOCK_MINUTES, lockNow, removeLock, saveLock, useLock, type LockConfig } from '../lib/lock';
import { toast, useStore } from '../lib/store';
import { Button, Field, inputCls, Sheet, Toggle } from '../components/ui';

const minLabel = (n: number) => (n === 60 ? '1 hora' : n === 1 ? '1 minuto' : `${n} minutos`);
const validPin = (p: string) => /^\d{4,8}$/.test(p);

function PinInput({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <Field label={label}>
      <input
        className={`${inputCls} tabular tracking-[0.4em]`}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        maxLength={8}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 8))}
      />
    </Field>
  );
}

function LockOptions({ lockMin, showPhotos, onChange, photosModule }: {
  lockMin: number; showPhotos: boolean; onChange: (p: { lockMin?: number; showPhotos?: boolean }) => void; photosModule: boolean;
}) {
  return (
    <div className="space-y-4">
      <Field label="Bloquear después de" hint="Sin que nadie la toque. Al abrir la app siempre pide el PIN.">
        <select className={inputCls} value={lockMin} onChange={(e) => onChange({ lockMin: Number(e.target.value) })}>
          {LOCK_MINUTES.map((n) => <option key={n} value={n}>{minLabel(n)}</option>)}
        </select>
      </Field>
      {photosModule && (
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-lg font-bold">Mostrar fotos mientras está bloqueada</div>
            <div className="text-sm text-ink-3">Si no, solo se ve la hora y la fecha. Nunca se muestran eventos ni otros datos.</div>
          </div>
          <Toggle checked={showPhotos} onChange={(v) => onChange({ showPhotos: v })} label="Mostrar fotos mientras está bloqueada" />
        </div>
      )}
    </div>
  );
}

/** Pide un PIN nuevo dos veces (y el actual, si hace falta). */
function PinSheet({ title, needCurrent, onSave, onClose, children }: {
  title: string;
  needCurrent: boolean;
  onSave: (pin: string, current: string) => Promise<void>;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const mismatch = again.length >= pin.length && again !== pin && again.length > 0;
  const ok = validPin(pin) && pin === again && (!needCurrent || current.length >= 4);
  const save = async () => {
    setBusy(true);
    try {
      await onSave(pin, current);
      onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={title} footer={<Button kind="primary" onClick={save} disabled={!ok || busy}><Check size={20} /> Guardar</Button>}>
      <div className="space-y-4">
        {needCurrent && <PinInput label="PIN actual" value={current} onChange={setCurrent} autoFocus />}
        <PinInput label="PIN nuevo (de 4 a 8 números)" value={pin} onChange={setPin} autoFocus={!needCurrent} />
        <PinInput label="Repetí el PIN nuevo" value={again} onChange={setAgain} />
        {mismatch && <p className="text-lg font-semibold text-danger">Los dos PIN no coinciden.</p>}
        {children}
      </div>
    </Sheet>
  );
}

function CurrentPinSheet({ title, onConfirm, onClose }: { title: string; onConfirm: (pin: string) => Promise<void>; onClose: () => void }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await onConfirm(pin);
      onClose();
    } catch (e) {
      toast((e as Error).message, 'error');
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={title} footer={<Button kind="danger" onClick={go} disabled={pin.length < 4 || busy}>Quitar PIN</Button>}>
      <PinInput label="PIN actual" value={pin} onChange={setPin} autoFocus />
    </Sheet>
  );
}

const Status = ({ c }: { c: Pick<LockConfig, 'enabled' | 'lockMin'> }) =>
  c.enabled ? (
    <div className="flex items-center gap-2 text-lg font-bold text-[#2f7d4a]"><Lock size={20} /> Activado · se bloquea tras {minLabel(c.lockMin)} sin uso</div>
  ) : (
    <div className="flex items-center gap-2 text-lg font-bold text-ink-3"><LockOpen size={20} /> Sin PIN</div>
  );

// ---------------- Este dispositivo ----------------
export function ThisDeviceLock() {
  const { config } = useLock();
  const demo = useStore((s) => s.demo);
  const photosModule = useStore((s) => s.boot?.settings.modules.photos ?? false);
  const [sheet, setSheet] = useState<null | 'set' | 'change' | 'remove'>(null);
  const [draft, setDraft] = useState({ lockMin: 5, showPhotos: false });
  const guard = () => {
    if (demo) toast('En el modo demostración no se puede poner PIN');
    return demo;
  };
  const changeOptions = async (p: { lockMin?: number; showPhotos?: boolean }) => {
    try {
      await saveLock({ lockMin: p.lockMin ?? config.lockMin, showPhotos: p.showPhotos ?? config.showPhotos });
      toast('Guardado', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div className="rounded-2xl border border-line bg-surface-2 p-4" data-testid="lock-settings">
      <h3 className="mb-1 text-xl font-extrabold">PIN de este dispositivo</h3>
      <p className="mb-3 text-ink-2">
        Si lo activás, la app pide un PIN al abrirse y después de un rato sin uso. Mientras está bloqueada solo se ve la hora. Es solo para este dispositivo: los demás no cambian.
      </p>
      <Status c={config} />
      {config.enabled ? (
        <div className="mt-4 space-y-4">
          <LockOptions lockMin={config.lockMin} showPhotos={config.showPhotos} onChange={changeOptions} photosModule={photosModule} />
          <div className="flex flex-wrap gap-2">
            <Button kind="primary" onClick={lockNow}><Lock size={20} /> Bloquear ahora</Button>
            <Button onClick={() => setSheet('change')}>Cambiar PIN</Button>
            <Button kind="danger" onClick={() => setSheet('remove')}>Quitar PIN</Button>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <Button kind="primary" onClick={() => !guard() && setSheet('set')}><Lock size={20} /> Poner PIN</Button>
        </div>
      )}
      {sheet === 'set' && (
        <PinSheet
          title="Poner PIN en este dispositivo"
          needCurrent={false}
          onClose={() => setSheet(null)}
          onSave={async (pin) => {
            await saveLock({ pin, ...draft });
            toast('PIN activado. Se pide al abrir la app y tras un rato sin uso.', 'ok');
          }}
        >
          <LockOptions {...draft} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} photosModule={photosModule} />
        </PinSheet>
      )}
      {sheet === 'change' && (
        <PinSheet
          title="Cambiar el PIN"
          needCurrent
          onClose={() => setSheet(null)}
          onSave={async (pin, currentPin) => {
            await saveLock({ pin, currentPin, lockMin: config.lockMin, showPhotos: config.showPhotos });
            toast('PIN cambiado', 'ok');
          }}
        />
      )}
      {sheet === 'remove' && (
        <CurrentPinSheet
          title="Quitar el PIN de este dispositivo"
          onClose={() => setSheet(null)}
          onConfirm={async (pin) => {
            await removeLock(pin);
            toast('Listo: este dispositivo ya no pide PIN', 'ok');
          }}
        />
      )}
    </div>
  );
}

// ---------------- A distancia (administradores) ----------------
export function RemoteLock({ deviceId, initial, onChanged }: { deviceId: number; initial: LockConfig | undefined; onChanged: () => void }) {
  const photosModule = useStore((s) => s.boot?.settings.modules.photos ?? false);
  const [c, setC] = useState<LockConfig>(initial ?? { enabled: false, lockMin: 5, showPhotos: false, length: null, rev: 0 });
  const [sheet, setSheet] = useState(false);
  const [draft, setDraft] = useState({ lockMin: c.lockMin, showPhotos: c.showPhotos });
  const put = async (body: { pin?: string; lockMin: number; showPhotos: boolean }) => {
    const r = await api<LockConfig>(`/api/devices/${deviceId}/lock`, { method: 'PUT', body });
    setC(r);
    onChanged();
  };
  const remove = async () => {
    try {
      await api(`/api/devices/${deviceId}/lock`, { method: 'DELETE' });
      setC({ ...c, enabled: false });
      toast('PIN quitado. El dispositivo se desbloquea en menos de un minuto.', 'ok');
      onChanged();
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  return (
    <div data-testid="remote-lock">
      <h3 className="mb-1 text-xl font-extrabold">PIN de bloqueo</h3>
      <p className="mb-3 text-ink-2">Con PIN, el dispositivo solo muestra la hora hasta que alguien lo ingresa. Desde acá podés ponerlo, cambiarlo o quitarlo sin saber el actual.</p>
      <Status c={c} />
      {c.enabled && (
        <div className="mt-4">
          <LockOptions
            lockMin={c.lockMin}
            showPhotos={c.showPhotos}
            photosModule={photosModule}
            onChange={async (p) => {
              try {
                await put({ lockMin: p.lockMin ?? c.lockMin, showPhotos: p.showPhotos ?? c.showPhotos });
                toast('Guardado. El dispositivo lo aplica en menos de un minuto.', 'ok');
              } catch (e) {
                toast((e as Error).message, 'error');
              }
            }}
          />
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => setSheet(true)}><Lock size={20} /> {c.enabled ? 'Cambiar PIN' : 'Poner PIN'}</Button>
        {c.enabled && <Button kind="danger" onClick={remove}>Quitar PIN</Button>}
      </div>
      {sheet && (
        <PinSheet
          title={c.enabled ? 'Cambiar el PIN' : 'Poner PIN'}
          needCurrent={false}
          onClose={() => setSheet(false)}
          onSave={async (pin) => {
            await put({ pin, ...(c.enabled ? { lockMin: c.lockMin, showPhotos: c.showPhotos } : draft) });
            toast(c.enabled ? 'PIN cambiado' : 'PIN puesto. El dispositivo se bloquea en menos de un minuto.', 'ok');
          }}
        >
          {!c.enabled && <LockOptions {...draft} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} photosModule={photosModule} />}
        </PinSheet>
      )}
    </div>
  );
}
