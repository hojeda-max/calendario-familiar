// Fotos: lectura (con caché como el resto de los módulos), reducción en el navegador y subida.
import { ApiError, OfflineError } from './api';
import { orgChange, uid, useOrg } from './org';
import type { Photo, PhotosData } from './types';

export const PHOTOS_KEY = 'photos';
export const PHOTOS_PATH = '/api/photos';
export const usePhotos = (enabled = true) => useOrg<PhotosData>(PHOTOS_KEY, PHOTOS_PATH, enabled);

export const photoUrl = (p: Photo, v: 'full' | 'thumb') => p.demoSrc ?? `/api/photos/${p.id}/${v}`;

/** Reduce la imagen: lado mayor `max` px, JPEG. Respeta la orientación de la foto (EXIF). */
export async function shrink(file: Blob, max: number, quality: number): Promise<{ blob: Blob; width: number; height: number }> {
  let bmp: ImageBitmap | HTMLImageElement;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  } catch {
    // Safari viejo: se decodifica con un <img>.
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    bmp = img;
  }
  const w0 = bmp.width;
  const h0 = bmp.height;
  const k = Math.min(1, max / Math.max(w0, h0));
  const w = Math.round(w0 * k);
  const h = Math.round(h0 * k);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, w, h);
  if ('close' in bmp) bmp.close();
  else URL.revokeObjectURL(bmp.src);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', quality));
  c.width = c.height = 0; // libera memoria en tablets/iPhone
  if (!blob) throw new Error('No se pudo procesar la imagen');
  return { blob, width: w, height: h };
}

async function putBinary(path: string, blob: Blob) {
  let r: Response;
  try {
    r = await fetch(path, { method: 'PUT', credentials: 'same-origin', headers: { 'x-requested-with': 'calendario', 'content-type': 'image/jpeg' }, body: blob });
  } catch {
    throw new OfflineError();
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new ApiError(r.status, j.error ?? `Error ${r.status}`);
  }
}

/** Sube una foto: miniatura, versión de pantalla y datos. Devuelve la foto creada. */
export async function uploadPhoto(file: File, albumId: string | null): Promise<Photo> {
  const id = uid();
  const full = await shrink(file, 2048, 0.86);
  const thumb = await shrink(full.blob, 480, 0.8);
  await putBinary(`/api/photos/${id}/thumb`, thumb.blob);
  await putBinary(`/api/photos/${id}/full`, full.blob);
  const takenAt = file.lastModified ? new Date(file.lastModified).toISOString() : null;
  const meta = { albumId, width: full.width, height: full.height, caption: '', inFrame: true, takenAt };
  const r = await fetch(`/api/photos/${id}`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'x-requested-with': 'calendario', 'content-type': 'application/json' },
    body: JSON.stringify(meta),
  }).catch(() => {
    throw new OfflineError();
  });
  if (!r.ok) throw new ApiError(r.status, (await r.json().catch(() => ({}))).error ?? 'No se pudo guardar la foto');
  return {
    id, album_id: albumId, width: full.width, height: full.height, caption: '', in_frame: true, taken_at: takenAt, uploaded_by: null, created_at: new Date().toISOString(),
  };
}

export function patchPhoto(p: Photo, patch: { albumId?: string | null; caption?: string; inFrame?: boolean }) {
  return orgChange<PhotosData>(PHOTOS_KEY, 'PATCH', `/api/photos/${p.id}`, patch, 'Foto', (d) => ({
    ...d,
    photos: d.photos.map((x) =>
      x.id !== p.id ? x : {
        ...x,
        ...(patch.albumId !== undefined ? { album_id: patch.albumId } : {}),
        ...(patch.caption !== undefined ? { caption: patch.caption } : {}),
        ...(patch.inFrame !== undefined ? { in_frame: patch.inFrame } : {}),
      },
    ),
  }));
}
export function deletePhoto(p: Photo) {
  return orgChange<PhotosData>(PHOTOS_KEY, 'DELETE', `/api/photos/${p.id}`, undefined, 'Borrar foto', (d) => ({ ...d, photos: d.photos.filter((x) => x.id !== p.id) }));
}
export function saveAlbum(id: string, name: string) {
  return orgChange<PhotosData>(PHOTOS_KEY, 'PUT', `/api/photo-albums/${id}`, { name }, `Álbum ${name}`, (d) => ({
    ...d,
    albums: d.albums.some((a) => a.id === id) ? d.albums.map((a) => (a.id === id ? { ...a, name } : a)) : [...d.albums, { id, name, sort: d.albums.length + 1 }],
  }));
}
export function deleteAlbum(id: string) {
  return orgChange<PhotosData>(PHOTOS_KEY, 'DELETE', `/api/photo-albums/${id}`, undefined, 'Borrar álbum', (d) => ({
    ...d,
    albums: d.albums.filter((a) => a.id !== id),
    photos: d.photos.map((p) => (p.album_id === id ? { ...p, album_id: null } : p)),
  }));
}
