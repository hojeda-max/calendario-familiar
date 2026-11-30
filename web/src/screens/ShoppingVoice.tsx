// Dictar una lista de compras: se habla (o se elige una nota de voz) y aparece un borrador con los productos,
// la cantidad y la categoría, para revisar antes de agregarlos. También puede crear una lista nueva
// ("Lista para el asado: carne, chorizos y carbón"). La interpretación corre gratis en el dispositivo;
// la IA es opcional para notas de voz largas o desordenadas.
import { useMemo, useState } from 'react';
import { Check, ListPlus, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { toast, useStore } from '../lib/store';
import { orgChange, uid } from '../lib/org';
import { setPrefs } from '../lib/prefs';
import { aiParseList } from '../lib/assistant';
import { fold } from '../lib/nlp';
import { parseShopping, type ItemDraft } from '../lib/listParse';
import { CATEGORIES, catalogKey, guessCategory } from '../lib/shopping';
import type { ShoppingData, ShoppingList } from '../lib/types';
import { Button, inputCls, Sheet } from '../components/ui';
import { AudioButton, MicButton, useVoice } from '../components/voice';
import { addShoppingItem } from './ShoppingScreen';

const EXAMPLES = ['Leche, dos kilos de papa, pan lactal y detergente', 'Lista para el asado: carne, chorizos, carbón y pan', 'Media docena de huevos, 3 latas de atún y yerba'];
const NEW = '__nueva__';

interface Row extends ItemDraft {
  on: boolean;
}

export function ShoppingVoiceSheet({ data, currentList, onClose }: { data: ShoppingData; currentList: ShoppingList; onClose: () => void }) {
  const boot = useStore((s) => s.boot)!;
  const online = useStore((s) => s.online);
  const demo = useStore((s) => s.demo);
  const aiOn = Boolean(boot.ai) && !demo;
  const [text, setText] = useState('');
  const [ai, setAi] = useState<{ listName: string | null; items: ItemDraft[]; note: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  // Ediciones hechas a mano sobre el borrador (se descartan si cambia lo dictado).
  const [edits, setEdits] = useState<{ base: unknown; rows: Row[] } | null>(null);
  const [target, setTarget] = useState<string | null>(null); // id de lista, NEW o null = automático
  const [newName, setNewName] = useState<string | null>(null);

  const runAi = async (withText = text) => {
    if (!withText.trim()) return;
    if (!online) return toast('La IA necesita conexión a Internet', 'error');
    setBusy(true);
    try {
      const r = await aiParseList('shopping', withText);
      const known = new Map(data.catalog.map((c) => [c.key, c.category]));
      setAi({
        listName: r.listName,
        note: r.note,
        items: r.items
          .filter((i) => i.name.trim())
          .map((i) => ({ name: i.name.trim(), qty: i.qty.trim(), category: CATEGORIES.some((c) => c.id === i.category) ? i.category : guessCategory(i.name, known) })),
      });
      if (!r.items.length) toast(r.note ?? 'No se encontraron productos', 'info');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const voice = useVoice({
    keepGoing: true,
    para: 'compras',
    onStart: () => setAi(null),
    onText: setText,
    // Una nota de voz suele venir con muletillas y correcciones: con IA se entiende mejor.
    onHeard: async (said) => {
      setText(said);
      if (aiOn) await runAi(said);
    },
  });

  const parsed = useMemo(() => (ai ? ai : { ...parseShopping(text, data.catalog), note: null }), [ai, text, data.catalog]);
  const baseRows = useMemo<Row[]>(() => parsed.items.map((i) => ({ ...i, on: true })), [parsed]);
  const rows = edits && edits.base === parsed ? edits.rows : baseRows;
  const setRows = (fn: (r: Row[]) => Row[]) => setEdits({ base: parsed, rows: fn(rows) });

  // Lista de destino: la que se nombró (existente o nueva) o la que está abierta.
  const named = parsed.listName?.trim() || null;
  const namedExisting = named ? data.lists.find((l) => fold(l.name).trim() === fold(named).trim()) : undefined;
  const autoTarget = namedExisting ? namedExisting.id : named ? NEW : currentList.id;
  const dest = target ?? autoTarget;
  const listName = newName ?? (namedExisting ? '' : named ?? '');
  const destList = data.lists.find((l) => l.id === dest);
  const pendingKeys = new Set(data.items.filter((i) => i.list_id === dest && !i.checked).map((i) => catalogKey(i.name)));
  const chosen = rows.filter((r) => r.on && r.name.trim());

  const save = () => {
    if (!chosen.length) return toast('No hay productos para agregar', 'error');
    let listId = dest;
    if (dest === NEW) {
      const name = listName.trim();
      if (!name) return toast('Poné un nombre a la lista nueva', 'error');
      listId = uid();
      const l: ShoppingList = { id: listId, name, icon: '🛒', sort: 999 };
      orgChange<ShoppingData>('shopping', 'PUT', `/api/shopping/lists/${listId}`, { name, icon: l.icon }, name, (d) => ({ ...d, lists: [...d.lists, l] }));
    }
    let skipped = 0;
    for (const r of chosen) {
      if (dest !== NEW && pendingKeys.has(catalogKey(r.name))) {
        skipped++;
        continue;
      }
      addShoppingItem(listId, r.name.trim(), r.qty.trim(), r.category);
    }
    const n = chosen.length - skipped;
    const where = dest === NEW ? listName.trim() : (destList?.name ?? '');
    toast(n ? `${n === 1 ? 'Se agregó 1 producto' : `Se agregaron ${n} productos`} a «${where}»${skipped ? ` (${skipped} ya estaba${skipped > 1 ? 'n' : ''})` : ''}` : 'Ya estaban todos en la lista', 'ok');
    setPrefs({ shoppingList: listId });
    onClose();
  };

  const listening = voice.listening || voice.recording;
  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title={<span className="inline-flex items-center gap-2"><ListPlus className="text-accent" size={26} /> Dictar una lista</span>}
      footer={
        <>
          <span className="hidden sm:block"><Button kind="ghost" onClick={onClose}>Cancelar</Button></span>
          <Button kind="primary" onClick={save} disabled={!chosen.length || voice.active || busy} className="min-w-48">
            <Check size={22} /> {chosen.length > 1 ? `Agregar ${chosen.length} productos` : chosen.length === 1 ? 'Agregar 1 producto' : 'Agregar'}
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
                ? 'Te escucho… decí los productos y tocá ■ al terminar'
                : voice.hearing
                  ? 'Pasando el audio a texto…'
                  : voice.micMode
                    ? 'Tocá el micrófono y decí, por ejemplo: «leche, dos kilos de papa, pan y detergente». También podés escribir.'
                    : 'Escribí los productos separados por comas o en renglones.'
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
          {busy && <span className="text-lg font-semibold text-ink-2">La IA está ordenando la lista…</span>}
        </div>

        {!text && !voice.active && (
          <div>
            <div className="mb-2 text-base font-bold text-ink-3">Por ejemplo</div>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((x) => (
                <button key={x} onClick={() => setText(x)} className="min-h-11 rounded-full bg-surface-2 px-4 text-left text-base font-semibold text-ink-2 active:scale-[0.98]">
                  “{x}”
                </button>
              ))}
            </div>
          </div>
        )}

        {parsed.note && <p className="rounded-2xl bg-surface-2 px-4 py-3 text-lg text-ink-2">💬 {parsed.note}</p>}

        {rows.length > 0 && (
          <>
            <div>
              <div className="mb-2 text-base font-bold text-ink-3">Agregar a</div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Lista de destino">
                {data.lists.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => setTarget(l.id)}
                    aria-pressed={dest === l.id}
                    className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-base font-bold ${dest === l.id ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-2'}`}
                  >
                    <span aria-hidden>{l.icon ?? '🛒'}</span> {l.name}
                  </button>
                ))}
                <button
                  onClick={() => setTarget(NEW)}
                  aria-pressed={dest === NEW}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-base font-bold ${dest === NEW ? 'bg-accent text-accent-ink' : 'bg-surface-2 text-ink-2'}`}
                >
                  <Plus size={18} /> Lista nueva
                </button>
              </div>
              {dest === NEW && (
                <input className={`${inputCls} mt-2`} value={listName} maxLength={60} placeholder="Nombre de la lista nueva (por ejemplo: Asado)" aria-label="Nombre de la lista nueva" onChange={(e) => setNewName(e.target.value)} />
              )}
            </div>

            <div className="rounded-3xl border-2 border-accent/40 p-3">
              <div className="mb-1 px-1 text-sm font-bold uppercase tracking-wide text-ink-3">Borrador para confirmar · {chosen.length} de {rows.length}</div>
              {rows.map((r, i) => {
                const dup = dest !== NEW && pendingKeys.has(catalogKey(r.name));
                return (
                  <div key={i} className={`flex flex-wrap items-center gap-2 py-1.5 ${i ? 'border-t border-line' : ''} ${r.on ? '' : 'opacity-50'}`}>
                    <button
                      onClick={() => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, on: !x.on } : x)))}
                      className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border-[3px] ${r.on ? 'border-accent bg-accent text-accent-ink' : 'border-line'}`}
                      aria-pressed={r.on}
                      aria-label={r.on ? `No agregar ${r.name}` : `Agregar ${r.name}`}
                    >
                      {r.on && <Check size={20} strokeWidth={3} />}
                    </button>
                    <input
                      className="min-w-0 flex-[3_1_9rem] rounded-xl bg-transparent px-2 py-2 text-xl font-bold outline-none focus:bg-surface-2"
                      value={r.name}
                      maxLength={120}
                      aria-label="Producto"
                      onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    />
                    <input
                      className="w-24 min-w-0 flex-[1_1_5rem] rounded-xl bg-surface-2 px-2 py-2 text-base font-bold outline-none"
                      value={r.qty}
                      maxLength={40}
                      placeholder="Cant."
                      aria-label={`Cantidad de ${r.name}`}
                      onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))}
                    />
                    <select
                      className="min-w-0 flex-[2_1_8rem] rounded-xl bg-surface-2 px-2 py-2 text-base font-semibold outline-none"
                      value={r.category}
                      aria-label={`Categoría de ${r.name}`}
                      onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>{c.emoji} {c.label}</option>
                      ))}
                    </select>
                    <button onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className="grid h-10 w-10 shrink-0 place-items-center text-ink-3" aria-label={`Quitar ${r.name}`}>
                      <Trash2 size={20} />
                    </button>
                    {dup && r.on && <span className="w-full pl-12 text-sm font-semibold text-ink-3">Ya está en la lista: no se va a repetir.</span>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
