// Fotos (etapa 3): álbumes, subida desde el celular o la computadora, elegir cuáles van al marco y
// encender la presentación.
import { useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Eye, EyeOff, FolderInput, Pencil, Play, Plus, Trash2, Upload, X } from 'lucide-react';
import { toast, useStore } from '../lib/store';
import { deleteAlbum, deletePhoto, patchPhoto, photoUrl, saveAlbum, uploadPhoto, usePhotos, PHOTOS_KEY } from '../lib/photos';
import { patchOrg, uid } from '../lib/org';
import { startFrame } from '../lib/display';
import { OfflineError } from '../lib/api';
import type { Photo, PhotosData } from '../lib/types';
import { Button, Field, inputCls, Sheet } from '../components/ui';
import { EmptyState, ModuleScreen, ScreenTitle } from '../components/common';

type AlbumFilter = 'all' | 'none' | string;

export function PhotosScreen() {
  const role = useStore((s) => s.boot!.principal.role);
  const demo = useStore((s) => s.demo);
  const online = useStore((s) => s.online);
  const canEdit = role !== 'device';
  const data = usePhotos();
  const [album, setAlbum] = useState<AlbumFilter>('all');
  const [open, setOpen] = useState<number | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [albumEdit, setAlbumEdit] = useState<{ id: string; name: string; isNew: boolean } | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const albums = data?.albums ?? [];
  const photos = useMemo(() => {
    const all = data?.photos ?? [];
    if (album === 'all') return all;
    if (album === 'none') return all.filter((p) => !p.album_id);
    return all.filter((p) => p.album_id === album);
  }, [data, album]);
  const inFrame = (data?.photos ?? []).filter((p) => p.in_frame).length;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    if (demo) return toast('En el modo demostración no se pueden subir fotos');
    if (!online) return toast('Para subir fotos hace falta conexión a Internet', 'error');
    const list = Array.from(files).filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    const albumId = album !== 'all' && album !== 'none' ? album : null;
    setProgress({ done: 0, total: list.length, failed: 0 });
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      try {
        const p = await uploadPhoto(list[i], albumId);
        patchOrg<PhotosData>(PHOTOS_KEY, (d) => ({ ...d, photos: [p, ...d.photos] }));
      } catch (e) {
        failed++;
        if (e instanceof OfflineError) {
          toast('Se cortó la conexión. Las fotos que faltan no se subieron.', 'error');
          break;
        }
        if (failed === 1) toast(`No se pudo subir "${list[i].name}": ${(e as Error).message}`, 'error');
      }
      setProgress({ done: i + 1, total: list.length, failed });
    }
    setProgress(null);
    const ok = list.length - failed;
    if (ok) toast(ok === 1 ? 'Foto agregada' : `${ok} fotos agregadas`, 'ok');
    if (file.current) file.current.value = '';
  };

  const toggleSel = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const selPhotos = () => (data?.photos ?? []).filter((p) => selected.has(p.id));
  const endSelect = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const bulk = async (fn: (p: Photo) => Promise<boolean>) => {
    for (const p of selPhotos()) await fn(p);
    endSelect();
  };

  const curAlbum = albums.find((a) => a.id === album);
  const chip = (id: AlbumFilter, label: string, count: number) => (
    <button
      key={id}
      onClick={() => setAlbum(id)}
      className={`flex min-h-12 shrink-0 items-center gap-2 rounded-full px-4 text-lg font-bold ${album === id ? 'bg-accent text-accent-ink' : 'bg-surface text-ink-2 shadow-soft'}`}
    >
      {label}
      <span className="tabular text-sm opacity-70">{count}</span>
    </button>
  );

  return (
    <ModuleScreen
      fab={canEdit ? { label: 'Subir fotos', onClick: () => file.current?.click() } : undefined}
      toolbar={
        selecting ? (
          <>
            <Button kind="ghost" onClick={endSelect}><X size={22} /> Cancelar</Button>
            <span className="mr-auto px-2 text-xl font-extrabold">{selected.size} seleccionada{selected.size === 1 ? '' : 's'}</span>
            <Button disabled={!selected.size} onClick={() => bulk((p) => patchPhoto(p, { inFrame: true }))}><Eye size={20} /> <span className="hidden md:inline">Mostrar en el marco</span></Button>
            <Button disabled={!selected.size} onClick={() => bulk((p) => patchPhoto(p, { inFrame: false }))}><EyeOff size={20} /> <span className="hidden md:inline">No mostrar</span></Button>
            <Button disabled={!selected.size} onClick={() => setMoveOpen(true)}><FolderInput size={20} /> <span className="hidden md:inline">Mover</span></Button>
            <Button kind="danger" disabled={!selected.size} onClick={() => bulk(deletePhoto)}><Trash2 size={20} /> <span className="hidden md:inline">Borrar</span></Button>
          </>
        ) : (
          <>
            <ScreenTitle>Fotos</ScreenTitle>
            {(data?.photos.length ?? 0) > 0 && (
              <Button kind="primary" className="h-14 short:h-11" onClick={startFrame}>
                <Play size={22} /> <span className="hidden sm:inline">Ver presentación</span><span className="sm:hidden">Ver</span>
              </Button>
            )}
            {canEdit && (data?.photos.length ?? 0) > 0 && (
              <Button className="h-14 short:h-11" onClick={() => setSelecting(true)}>Seleccionar</Button>
            )}
            {canEdit && (
              <span className="hidden sm:block">
                <Button className="h-14 short:h-11" onClick={() => file.current?.click()}><Upload size={22} /> Subir fotos</Button>
              </span>
            )}
          </>
        )
      }
    >
      <input ref={file} type="file" accept="image/*" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
      {progress && (
        <div className="mb-3 rounded-2xl bg-surface p-4 shadow-soft">
          <div className="mb-2 text-lg font-bold">Subiendo {Math.min(progress.done + 1, progress.total)} de {progress.total}…</div>
          <div className="h-3 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
        </div>
      )}
      {!data ? null : data.photos.length === 0 ? (
        <EmptyState
          icon="🖼️"
          title="Todavía no hay fotos"
          text={canEdit ? 'Subí fotos desde el celular o la computadora. La tablet las muestra como marco digital cuando nadie la usa.' : 'Subí fotos desde tu celular o computadora (Fotos → Subir fotos). Acá se verán como marco digital.'}
          action={canEdit ? <Button kind="primary" onClick={() => file.current?.click()}><Upload size={22} /> Subir fotos</Button> : undefined}
        />
      ) : (
        <>
          <div className="no-scrollbar mb-3 flex items-center gap-2 overflow-x-auto pb-1">
            {chip('all', 'Todas', data.photos.length)}
            {albums.map((a) => chip(a.id, a.name, data.photos.filter((p) => p.album_id === a.id).length))}
            {albums.length > 0 && data.photos.some((p) => !p.album_id) && chip('none', 'Sin álbum', data.photos.filter((p) => !p.album_id).length)}
            {canEdit && curAlbum && (
              <button onClick={() => setAlbumEdit({ id: curAlbum.id, name: curAlbum.name, isNew: false })} className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-ink-2" aria-label="Editar álbum">
                <Pencil size={20} />
              </button>
            )}
            {canEdit && (
              <button onClick={() => setAlbumEdit({ id: uid(), name: '', isNew: true })} className="flex min-h-12 shrink-0 items-center gap-1 rounded-full border border-dashed border-line px-4 text-lg font-bold text-ink-2">
                <Plus size={20} /> Álbum
              </button>
            )}
          </div>
          <p className="mb-3 px-1 text-ink-2">
            {inFrame} de {data.photos.length} fotos se muestran en el marco.
            {canEdit && ' Las que tienen el ojo tachado no aparecen en la presentación.'}
          </p>
          {photos.length === 0 ? (
            <p className="px-1 text-lg text-ink-3">No hay fotos en este álbum. {canEdit && 'Elegilo y tocá "Subir fotos" para agregar, o seleccioná fotos y movelas acá.'}</p>
          ) : (
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(10rem, 30vw), 1fr))' }}>
              {photos.map((p, i) => {
                const sel = selected.has(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => (selecting ? toggleSel(p.id) : setOpen(i))}
                    className={`relative aspect-square overflow-hidden rounded-2xl bg-surface-2 shadow-soft ${sel ? 'ring-4 ring-accent' : ''}`}
                    aria-label={p.caption || 'Foto'}
                  >
                    <img src={photoUrl(p, 'thumb')} alt="" loading="lazy" decoding="async" className={`h-full w-full object-cover ${p.in_frame ? '' : 'opacity-45'}`} />
                    {!p.in_frame && (
                      <span className="absolute left-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white"><EyeOff size={18} /></span>
                    )}
                    {selecting && (
                      <span className={`absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full border-2 border-white ${sel ? 'bg-accent text-white' : 'bg-black/30'}`}>
                        {sel && <Check size={18} />}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
      {open != null && photos[open] && (
        <PhotoViewer
          photos={photos}
          index={open}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          canEdit={canEdit}
          albums={albums}
        />
      )}
      {albumEdit && (
        <Sheet
          open
          onClose={() => setAlbumEdit(null)}
          title={albumEdit.isNew ? 'Nuevo álbum' : 'Editar álbum'}
          footer={
            <>
              {!albumEdit.isNew && (
                <Button kind="danger" className="mr-auto" onClick={() => { deleteAlbum(albumEdit.id); setAlbum('all'); setAlbumEdit(null); }}>
                  <Trash2 size={20} /> Borrar álbum
                </Button>
              )}
              <Button
                kind="primary"
                disabled={!albumEdit.name.trim()}
                onClick={() => {
                  saveAlbum(albumEdit.id, albumEdit.name.trim());
                  if (albumEdit.isNew) setAlbum(albumEdit.id);
                  setAlbumEdit(null);
                }}
              >
                Guardar
              </Button>
            </>
          }
        >
          <Field label="Nombre del álbum" hint={albumEdit.isNew ? undefined : 'Al borrar el álbum, sus fotos no se borran: quedan "sin álbum".'}>
            <input className={inputCls} autoFocus maxLength={60} value={albumEdit.name} onChange={(e) => setAlbumEdit({ ...albumEdit, name: e.target.value })} placeholder="Vacaciones 2026" />
          </Field>
        </Sheet>
      )}
      <Sheet open={moveOpen} onClose={() => setMoveOpen(false)} title="Mover a…">
        <div className="space-y-2 pb-2">
          {[{ id: null as string | null, name: 'Sin álbum' }, ...albums].map((a) => (
            <button
              key={a.id ?? 'none'}
              onClick={() => {
                setMoveOpen(false);
                bulk((p) => patchPhoto(p, { albumId: a.id }));
              }}
              className="flex min-h-14 w-full items-center rounded-2xl bg-surface-2 px-4 text-left text-lg font-bold"
            >
              {a.name}
            </button>
          ))}
        </div>
      </Sheet>
    </ModuleScreen>
  );
}

function PhotoViewer({ photos, index, onIndex, onClose, canEdit, albums }: {
  photos: Photo[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  canEdit: boolean;
  albums: PhotosData['albums'];
}) {
  const p = photos[index];
  const [caption, setCaption] = useState(p.caption);
  const [confirm, setConfirm] = useState(false);
  const [lastId, setLastId] = useState(p.id);
  if (lastId !== p.id) {
    setLastId(p.id);
    setCaption(p.caption);
    setConfirm(false);
  }
  const saveCaption = () => caption.trim() !== p.caption && patchPhoto(p, { caption: caption.trim() });
  const go = (d: number) => {
    saveCaption();
    onIndex((index + d + photos.length) % photos.length);
  };
  return (
    <Sheet
      open
      wide
      onClose={() => {
        saveCaption();
        onClose();
      }}
      title={`${index + 1} de ${photos.length}`}
      footer={
        canEdit ? (
          confirm ? (
            <>
              <span className="mr-auto font-bold">¿Borrar esta foto? No se puede deshacer.</span>
              <Button kind="ghost" onClick={() => setConfirm(false)}>Cancelar</Button>
              <Button
                kind="danger"
                onClick={() => {
                  deletePhoto(p);
                  if (photos.length <= 1) onClose();
                  else onIndex(Math.min(index, photos.length - 2));
                }}
              >
                Sí, borrar
              </Button>
            </>
          ) : (
            <>
              <Button kind="danger" className="mr-auto" onClick={() => setConfirm(true)}><Trash2 size={20} /> Borrar</Button>
              <Button onClick={() => patchPhoto(p, { inFrame: !p.in_frame })}>
                {p.in_frame ? <><EyeOff size={20} /> No mostrar en el marco</> : <><Eye size={20} /> Mostrar en el marco</>}
              </Button>
            </>
          )
        ) : undefined
      }
    >
      <div className="relative -mx-2 mb-4 overflow-hidden rounded-2xl bg-black">
        <img src={photoUrl(p, 'full')} alt={p.caption} className="mx-auto max-h-[55dvh] w-auto object-contain" />
        {photos.length > 1 && (
          <>
            <button onClick={() => go(-1)} className="absolute left-2 top-1/2 grid h-14 w-14 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white" aria-label="Anterior"><ChevronLeft size={30} /></button>
            <button onClick={() => go(1)} className="absolute right-2 top-1/2 grid h-14 w-14 -translate-y-1/2 place-items-center rounded-full bg-black/45 text-white" aria-label="Siguiente"><ChevronRight size={30} /></button>
          </>
        )}
        {!p.in_frame && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-3 py-1 text-sm font-bold text-white">No se muestra en el marco</span>}
      </div>
      {canEdit ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Texto (opcional)" hint="Se ve abajo en el marco.">
            <input className={inputCls} maxLength={200} value={caption} onChange={(e) => setCaption(e.target.value)} onBlur={saveCaption} placeholder="Vacaciones en Bariloche" />
          </Field>
          <Field label="Álbum">
            <select className={inputCls} value={p.album_id ?? ''} onChange={(e) => patchPhoto(p, { albumId: e.target.value || null })}>
              <option value="">Sin álbum</option>
              {albums.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </Field>
        </div>
      ) : (
        p.caption && <p className="text-lg font-semibold">{p.caption}</p>
      )}
      {p.uploaded_by && <p className="mt-3 text-sm text-ink-3">Subida por {p.uploaded_by}</p>}
    </Sheet>
  );
}
