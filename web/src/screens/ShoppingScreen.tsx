import { useMemo, useRef, useState } from 'react';
import { Check, Eraser, Mic, Pencil, Plus, Star, Trash2, X } from 'lucide-react';
import { toast } from '../lib/store';
import { orgChange, uid, useOrg } from '../lib/org';
import { setPrefs, usePrefs } from '../lib/prefs';
import { useMedia } from '../lib/hooks';
import type { CatalogItem, ShoppingData, ShoppingItem, ShoppingList } from '../lib/types';
import { CATEGORIES, catalogKey, catInfo, guessCategory } from '../lib/shopping';
import { Button, Field, inputCls, Sheet } from '../components/ui';
import { EmojiGrid, EmptyState, ModuleScreen, ScreenTitle, useFastPoll } from '../components/common';
import { ShoppingVoiceSheet } from './ShoppingVoice';

const KEY = 'shopping';
const PATH = '/api/shopping';
const LIST_ICONS = ['🛒', '🥕', '🥩', '🧀', '🍷', '🧽', '💊', '🐾', '🏠', '🔧', '🎁', '🎉'];

/** Agrega un producto a una lista (también lo usa el menú semanal para los ingredientes). */
export function addShoppingItem(listId: string, name: string, qty: string, category: string) {
  const item: ShoppingItem = { id: uid(), list_id: listId, name, qty, category, checked: false, checked_at: null, created_at: new Date().toISOString() };
  return orgChange<ShoppingData>(KEY, 'PUT', `/api/shopping/items/${item.id}`, { listId, name, qty, category, checked: false }, name, (d) => {
    const key = catalogKey(name);
    const known = d.catalog.find((c) => c.key === key);
    return {
      ...d,
      items: [...d.items, item],
      catalog: known ? d.catalog.map((c) => (c.key === key ? { ...c, uses: c.uses + 1, category } : c)) : [...d.catalog, { key, name, category, uses: 1 }],
    };
  });
}

function setItem(it: ShoppingItem, patch: Partial<ShoppingItem>) {
  const next = { ...it, ...patch, checked_at: patch.checked ? new Date().toISOString() : patch.checked === false ? null : it.checked_at };
  return orgChange<ShoppingData>(
    KEY,
    'PUT',
    `/api/shopping/items/${it.id}`,
    { listId: next.list_id, name: next.name, qty: next.qty, category: next.category, checked: next.checked },
    next.name,
    (d) => ({ ...d, items: d.items.map((x) => (x.id === it.id ? next : x)) }),
  );
}

export function ShoppingScreen() {
  useFastPoll();
  const data = useOrg<ShoppingData>(KEY, PATH);
  const prefs = usePrefs();
  const wide = useMedia('(min-width: 1024px)');
  const [editItem, setEditItem] = useState<ShoppingItem | null>(null);
  const [editList, setEditList] = useState<Partial<ShoppingList> | null>(null);
  const [habitualsOpen, setHabitualsOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const lists = data?.lists ?? [];
  const list = lists.find((l) => l.id === prefs.shoppingList) ?? lists[0];
  const items = (data?.items ?? []).filter((i) => i.list_id === list?.id);
  const pending = items.filter((i) => !i.checked);
  const checked = items.filter((i) => i.checked).sort((a, b) => (b.checked_at ?? '').localeCompare(a.checked_at ?? ''));
  const countByList = (id: string) => (data?.items ?? []).filter((i) => i.list_id === id && !i.checked).length;

  const groups = useMemo(() => {
    const m = new Map<string, ShoppingItem[]>();
    for (const it of pending) m.set(it.category, [...(m.get(it.category) ?? []), it]);
    return CATEGORIES.filter((c) => m.has(c.id)).map((c) => ({ cat: c, items: m.get(c.id)! }));
  }, [pending]);

  const clearChecked = () => {
    if (!list) return;
    orgChange<ShoppingData>(KEY, 'POST', `/api/shopping/lists/${list.id}/clear-checked`, {}, 'Borrar comprados', (d) => ({
      ...d,
      items: d.items.filter((i) => !(i.list_id === list.id && i.checked)),
    }));
  };

  const habituals = <Habituals catalog={data?.catalog ?? []} pending={pending} onAdd={(c) => list && addShoppingItem(list.id, c.name, '', c.category)} />;

  return (
    <ModuleScreen
      toolbar={
        <>
          <ScreenTitle>Compras</ScreenTitle>
          <div className="no-scrollbar order-last flex w-full gap-2 overflow-x-auto sm:order-none sm:w-auto sm:max-w-[60%]">
            {lists.map((l) => {
              const active = l.id === list?.id;
              const n = countByList(l.id);
              return (
                <button
                  key={l.id}
                  onClick={() => (active ? setEditList(l) : setPrefs({ shoppingList: l.id }))}
                  className={`inline-flex min-h-12 shrink-0 items-center gap-2 rounded-2xl px-4 text-lg font-bold transition short:min-h-10 ${active ? 'bg-accent text-accent-ink' : 'bg-surface text-ink-2 shadow-soft'}`}
                  title={active ? 'Tocá para renombrar o borrar la lista' : undefined}
                >
                  <span aria-hidden>{l.icon ?? '🛒'}</span> {l.name}
                  {n > 0 && <span className={`rounded-full px-2 text-sm ${active ? 'bg-white/25' : 'bg-surface-2'}`}>{n}</span>}
                  {active && <Pencil size={16} aria-hidden className="opacity-70" />}
                </button>
              );
            })}
            <button onClick={() => setEditList({})} className="grid min-h-12 w-12 shrink-0 place-items-center rounded-2xl bg-surface text-ink-2 shadow-soft short:min-h-10" aria-label="Nueva lista">
              <Plus size={24} />
            </button>
          </div>
          <Button kind="primary" className="h-12 short:h-10" onClick={() => setVoiceOpen(true)} disabled={!list}>
            <Mic size={20} /> Dictar lista
          </Button>
          {!wide && (
            <Button className="h-12 short:h-10" onClick={() => setHabitualsOpen(true)}>
              <Star size={20} /> Habituales
            </Button>
          )}
        </>
      }
    >
      {!data || !list ? null : (
        <div className="flex gap-4">
          <div className="min-w-0 flex-1 space-y-4">
            <AddBar catalog={data.catalog} pending={pending} onAdd={(name, qty, cat) => addShoppingItem(list.id, name, qty, cat)} />
            {pending.length === 0 && checked.length === 0 && (
              <EmptyState icon="🧺" title="La lista está vacía" text="Escribí un producto arriba, tocá uno de tus habituales o dictá la lista con «Dictar lista»." />
            )}
            {groups.map(({ cat, items }) => (
              <section key={cat.id}>
                <h2 className="mb-1.5 flex items-center gap-2 px-1 text-lg font-extrabold text-ink-2">
                  <span aria-hidden>{cat.emoji}</span> {cat.label}
                </h2>
                <div className="overflow-hidden rounded-2xl bg-surface shadow-soft">
                  {items.map((it, i) => (
                    <ItemRow key={it.id} it={it} first={i === 0} onEdit={() => setEditItem(it)} />
                  ))}
                </div>
              </section>
            ))}
            {checked.length > 0 && (
              <section>
                <div className="mb-1.5 flex items-center gap-2 px-1">
                  <h2 className="flex-1 text-lg font-extrabold text-ink-3">En el carrito · {checked.length}</h2>
                  <Button kind="ghost" onClick={clearChecked}>
                    <Eraser size={20} /> Borrar comprados
                  </Button>
                </div>
                <div className="overflow-hidden rounded-2xl bg-surface/60 shadow-soft">
                  {checked.map((it, i) => (
                    <ItemRow key={it.id} it={it} first={i === 0} onEdit={() => setEditItem(it)} />
                  ))}
                </div>
              </section>
            )}
          </div>
          {wide && (
            <aside className="w-80 shrink-0 self-start rounded-3xl bg-surface p-4 shadow-soft xl:w-96">
              <h2 className="mb-1 flex items-center gap-2 text-xl font-extrabold">
                <Star size={22} className="text-accent" /> Habituales
              </h2>
              <p className="mb-3 text-ink-2">Tocá para agregar a «{list.name}».</p>
              {habituals}
            </aside>
          )}
        </div>
      )}
      {!wide && (
        <Sheet open={habitualsOpen} onClose={() => setHabitualsOpen(false)} title="Habituales">
          <p className="mb-3 text-ink-2">Tocá para agregar a «{list?.name}».</p>
          {habituals}
        </Sheet>
      )}
      {voiceOpen && data && list && <ShoppingVoiceSheet data={data} currentList={list} onClose={() => setVoiceOpen(false)} />}
      {editItem && <ItemSheet it={editItem} lists={lists} onClose={() => setEditItem(null)} />}
      {editList && <ListSheet list={editList} canDelete={lists.length > 1} onClose={() => setEditList(null)} />}
    </ModuleScreen>
  );
}

function ItemRow({ it, first, onEdit }: { it: ShoppingItem; first: boolean; onEdit: () => void }) {
  return (
    <div className={`flex items-center ${first ? '' : 'border-t border-line'}`}>
      <button onClick={() => setItem(it, { checked: !it.checked })} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 px-3 text-left active:bg-surface-2" aria-pressed={it.checked}>
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border-[3px] transition ${it.checked ? 'border-[#3e9f5a] bg-[#3e9f5a] text-white' : 'border-line'}`}>
          {it.checked && <Check size={22} strokeWidth={3} />}
        </span>
        <span className={`min-w-0 flex-1 truncate text-xl font-bold ${it.checked ? 'text-ink-3 line-through' : ''}`}>{it.name}</span>
        {it.qty && <span className={`shrink-0 rounded-full px-3 py-0.5 text-base font-bold ${it.checked ? 'text-ink-3' : 'bg-accent-soft text-accent'}`}>{it.qty}</span>}
      </button>
      <button onClick={onEdit} className="grid h-16 w-14 shrink-0 place-items-center text-ink-3 active:bg-surface-2" aria-label={`Editar ${it.name}`}>
        <Pencil size={20} />
      </button>
    </div>
  );
}

function AddBar({ catalog, pending, onAdd }: { catalog: CatalogItem[]; pending: ShoppingItem[]; onAdd: (name: string, qty: string, cat: string) => void }) {
  const [name, setName] = useState('');
  const [qty, setQty] = useState('');
  const [cat, setCat] = useState<string | null>(null); // null = automática
  const input = useRef<HTMLInputElement>(null);
  const known = useMemo(() => new Map(catalog.map((c) => [c.key, c.category])), [catalog]);
  const auto = guessCategory(name, known);
  const category = cat ?? auto;
  const inList = new Set(pending.map((p) => catalogKey(p.name)));
  const k = catalogKey(name);
  const suggestions = k ? catalog.filter((c) => c.key !== k && c.key.includes(k) && !inList.has(c.key)).slice(0, 6) : [];

  const add = (n = name, c = category) => {
    const clean = n.trim();
    if (!clean) return;
    if (inList.has(catalogKey(clean))) toast(`«${clean}» ya está en la lista`);
    onAdd(clean.charAt(0).toUpperCase() + clean.slice(1), qty.trim(), c);
    setName('');
    setQty('');
    setCat(null);
    input.current?.focus();
  };

  return (
    <div className="rounded-3xl bg-surface p-3 shadow-soft">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input ref={input} className={`${inputCls} min-w-0 flex-[3_1_12rem]`} placeholder="Agregar producto…" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} enterKeyHint="done" aria-label="Producto" />
        <input className={`${inputCls} min-w-0 flex-[1_1_5rem]`} placeholder="Cant." value={qty} maxLength={40} onChange={(e) => setQty(e.target.value)} aria-label="Cantidad" />
        <select className={`${inputCls} min-w-0 flex-[2_1_10rem]`} value={category} onChange={(e) => setCat(e.target.value)} aria-label="Categoría">
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.emoji} {c.label}
            </option>
          ))}
        </select>
        <Button kind="primary" type="submit" className="h-14 flex-[1_0_auto]" disabled={!name.trim()}>
          <Plus size={24} /> Agregar
        </Button>
      </form>
      {suggestions.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s.key} onClick={() => add(s.name, s.category)} className="min-h-11 rounded-full border border-line bg-surface-2 px-4 text-base font-bold active:scale-95">
              {catInfo(s.category).emoji} {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Habituals({ catalog, pending, onAdd }: { catalog: CatalogItem[]; pending: ShoppingItem[]; onAdd: (c: CatalogItem) => void }) {
  const [editing, setEditing] = useState(false);
  const inList = new Set(pending.map((p) => catalogKey(p.name)));
  const shown = catalog.filter((c) => !inList.has(c.key)).slice(0, 60);
  if (!catalog.length) return <p className="text-ink-3">A medida que agreguen productos, los más comprados aparecen acá.</p>;
  const forget = (c: CatalogItem) =>
    orgChange<ShoppingData>(KEY, 'DELETE', `/api/shopping/catalog/${encodeURIComponent(c.key)}`, undefined, c.name, (d) => ({ ...d, catalog: d.catalog.filter((x) => x.key !== c.key) }));
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {shown.map((c) => (
          <span key={c.key} className="inline-flex items-center">
            <button
              onClick={() => (editing ? forget(c) : onAdd(c))}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-base font-bold transition active:scale-95 ${editing ? 'border-danger text-danger' : 'border-line bg-surface-2'}`}
            >
              {editing ? <X size={16} /> : <span aria-hidden>{catInfo(c.category).emoji}</span>} {c.name}
            </button>
          </span>
        ))}
        {shown.length === 0 && <p className="text-ink-3">Todos tus habituales ya están en la lista.</p>}
      </div>
      <button onClick={() => setEditing((v) => !v)} className="mt-3 min-h-10 text-sm font-bold text-ink-3 underline underline-offset-4">
        {editing ? 'Listo' : 'Quitar habituales'}
      </button>
    </div>
  );
}

function ItemSheet({ it, lists, onClose }: { it: ShoppingItem; lists: ShoppingList[]; onClose: () => void }) {
  const [name, setName] = useState(it.name);
  const [qty, setQty] = useState(it.qty);
  const [category, setCategory] = useState(it.category);
  const [listId, setListId] = useState(it.list_id);
  const save = () => {
    if (!name.trim()) return;
    setItem(it, { name: name.trim(), qty: qty.trim(), category, list_id: listId });
    onClose();
  };
  const del = () => {
    orgChange<ShoppingData>(KEY, 'DELETE', `/api/shopping/items/${it.id}`, undefined, it.name, (d) => ({ ...d, items: d.items.filter((x) => x.id !== it.id) }));
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title="Editar producto"
      footer={
        <>
          <Button kind="danger" className="mr-auto" onClick={del}><Trash2 size={20} /> Quitar</Button>
          <Button kind="ghost" onClick={onClose}>Cancelar</Button>
          <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Producto"><input className={inputCls} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Cantidad"><input className={inputCls} value={qty} maxLength={40} placeholder="Por ejemplo: 2, 1 kg, 1 paquete" onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label="Categoría">
          <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.label}</option>)}
          </select>
        </Field>
        {lists.length > 1 && (
          <Field label="Lista">
            <select className={inputCls} value={listId} onChange={(e) => setListId(e.target.value)}>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.icon ?? '🛒'} {l.name}</option>)}
            </select>
          </Field>
        )}
      </div>
    </Sheet>
  );
}

function ListSheet({ list, canDelete, onClose }: { list: Partial<ShoppingList>; canDelete: boolean; onClose: () => void }) {
  const isNew = !list.id;
  const [name, setName] = useState(list.name ?? '');
  const [icon, setIcon] = useState<string | null>(list.icon ?? '🛒');
  const [confirm, setConfirm] = useState(false);
  const save = () => {
    if (!name.trim()) return toast('Poné un nombre a la lista', 'error');
    const id = list.id ?? uid();
    const l: ShoppingList = { id, name: name.trim(), icon, sort: list.sort ?? 999 };
    orgChange<ShoppingData>(KEY, 'PUT', `/api/shopping/lists/${id}`, { name: l.name, icon }, l.name, (d) => ({
      ...d,
      lists: isNew ? [...d.lists, l] : d.lists.map((x) => (x.id === id ? l : x)),
    }));
    if (isNew) setPrefs({ shoppingList: id });
    onClose();
  };
  const del = () => {
    orgChange<ShoppingData>(KEY, 'DELETE', `/api/shopping/lists/${list.id}`, undefined, list.name ?? '', (d) => ({
      ...d,
      lists: d.lists.filter((x) => x.id !== list.id),
      items: d.items.filter((x) => x.list_id !== list.id),
    }));
    setPrefs({ shoppingList: null });
    onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={isNew ? 'Nueva lista' : 'Editar lista'}
      footer={
        confirm ? (
          <>
            <span className="mr-auto text-lg font-bold">¿Borrar la lista y sus productos?</span>
            <Button kind="ghost" onClick={() => setConfirm(false)}>Cancelar</Button>
            <Button kind="danger" onClick={del}><Trash2 size={20} /> Borrar</Button>
          </>
        ) : (
          <>
            {!isNew && canDelete && <Button kind="danger" className="mr-auto" onClick={() => setConfirm(true)}><Trash2 size={20} /> Borrar lista</Button>}
            <Button kind="ghost" onClick={onClose}>Cancelar</Button>
            <Button kind="primary" onClick={save}><Check size={20} /> Guardar</Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        <Field label="Nombre"><input className={inputCls} value={name} maxLength={60} placeholder="Por ejemplo: Verdulería, Farmacia" onChange={(e) => setName(e.target.value)} autoFocus={isNew} /></Field>
        <Field label="Ícono" group><EmojiGrid options={LIST_ICONS} value={icon} onChange={setIcon} /></Field>
      </div>
    </Sheet>
  );
}
