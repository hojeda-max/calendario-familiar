// Etapa 3 · Marco de fotos: álbumes y fotos. Las imágenes se reducen en el navegador antes de subirlas
// (versión de pantalla de hasta 2048 px y miniatura de 480 px), así el servidor no procesa imágenes.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { bumpPhotoVersion, getPhotoVersion, q } from './db.js';
import { requireAuth } from './auth.js';
import { deleteObject, getObject, putObject } from './storage.js';
import { HttpError } from './errors.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/);
const VARIANTS = ['full', 'thumb'] as const;
const key = (photoId: string, v: string) => `photos/${photoId}/${v}`;
const MAX_BYTES = { full: 6 * 1024 * 1024, thumb: 600 * 1024 };

/** Subir, editar y borrar: personas (administradores e integrantes). La tablet del hogar solo muestra. */
async function requireEditor(req: FastifyRequest, reply: FastifyReply) {
  if (!req.principal) return reply.code(401).send({ error: 'Necesitás iniciar sesión' });
  if (req.principal.role === 'device') return reply.code(403).send({ error: 'Las fotos se administran desde el celular o la computadora' });
}

function sniff(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length > 8 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  return null;
}

const photoMeta = z.object({
  albumId: id.nullable().optional(),
  width: z.number().int().min(1).max(10000),
  height: z.number().int().min(1).max(10000),
  caption: z.string().trim().max(200).default(''),
  inFrame: z.boolean().default(true),
  takenAt: z.string().datetime({ offset: true }).nullable().optional(),
});
const photoPatch = z.object({
  albumId: id.nullable().optional(),
  caption: z.string().trim().max(200).optional(),
  inFrame: z.boolean().optional(),
});
const albumInput = z.object({ name: z.string().trim().min(1).max(60), sort: z.number().int().optional() });

export async function photoRoutes(app: FastifyInstance) {
  app.addContentTypeParser(['image/jpeg', 'image/webp', 'image/png'], { parseAs: 'buffer', bodyLimit: MAX_BYTES.full }, (_req, body, done) => done(null, body));

  app.get('/api/photos', { preHandler: requireAuth }, async () => {
    const [albums, photos] = await Promise.all([
      q('SELECT id, name, sort FROM photo_albums ORDER BY sort, created_at'),
      q(`SELECT id, album_id, width, height, caption, in_frame, taken_at, uploaded_by, created_at FROM photos ORDER BY created_at DESC LIMIT 5000`),
    ]);
    return { albums: albums.rows, photos: photos.rows, version: await getPhotoVersion() };
  });

  // Archivo de la foto (o su miniatura). Ids únicos: se puede guardar en caché para siempre (solo en el dispositivo).
  app.get('/api/photos/:id/:variant', { preHandler: requireAuth }, async (req, reply) => {
    const p = z.object({ id, variant: z.enum(VARIANTS) }).parse(req.params);
    const obj = await getObject(key(p.id, p.variant));
    if (!obj) return reply.code(404).send({ error: 'No encontrada' });
    reply.header('cache-control', 'private, max-age=31536000, immutable');
    reply.header('content-type', obj.contentType);
    return reply.send(obj.data);
  });

  app.put('/api/photos/:id/:variant', { preHandler: requireEditor, bodyLimit: MAX_BYTES.full }, async (req) => {
    const p = z.object({ id, variant: z.enum(VARIANTS) }).parse(req.params);
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || !body.length) throw new HttpError(400, 'Falta la imagen');
    const type = sniff(body);
    if (!type) throw new HttpError(400, 'El archivo no es una imagen JPEG, WebP o PNG');
    if (body.length > MAX_BYTES[p.variant]) throw new HttpError(413, 'La imagen es demasiado grande');
    const exists = await q('SELECT 1 FROM photos WHERE id = $1', [p.id]);
    if (exists.rowCount && p.variant === 'full') throw new HttpError(409, 'Esa foto ya existe');
    await putObject(key(p.id, p.variant), body, type);
    return { ok: true, bytes: body.length };
  });

  // Alta o edición de los datos de la foto (después de subir los archivos).
  app.put('/api/photos/:id', { preHandler: requireEditor }, async (req) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    const m = photoMeta.parse(req.body);
    const full = await getObject(key(pid, 'full'));
    if (!full) throw new HttpError(400, 'Primero hay que subir la imagen');
    await q(
      `INSERT INTO photos (id, album_id, width, height, bytes, caption, in_frame, taken_at, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET album_id = EXCLUDED.album_id, caption = EXCLUDED.caption, in_frame = EXCLUDED.in_frame`,
      [pid, m.albumId ?? null, m.width, m.height, full.data.length, m.caption, m.inFrame, m.takenAt ?? null, req.principal!.name],
    );
    await bumpPhotoVersion();
    return { ok: true };
  });

  app.patch('/api/photos/:id', { preHandler: requireEditor }, async (req) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    const b = photoPatch.parse(req.body);
    await q(
      `UPDATE photos SET album_id = CASE WHEN $2::boolean THEN $3 ELSE album_id END, caption = COALESCE($4, caption), in_frame = COALESCE($5, in_frame) WHERE id = $1`,
      [pid, b.albumId !== undefined, b.albumId ?? null, b.caption ?? null, b.inFrame ?? null],
    );
    await bumpPhotoVersion();
    return { ok: true };
  });

  app.delete('/api/photos/:id', { preHandler: requireEditor }, async (req) => {
    const { id: pid } = z.object({ id }).parse(req.params);
    await q('DELETE FROM photos WHERE id = $1', [pid]);
    await Promise.all(VARIANTS.map((v) => deleteObject(key(pid, v)).catch(() => {})));
    await bumpPhotoVersion();
    return { ok: true };
  });

  app.put('/api/photo-albums/:id', { preHandler: requireEditor }, async (req) => {
    const { id: aid } = z.object({ id }).parse(req.params);
    const a = albumInput.parse(req.body);
    await q(
      `INSERT INTO photo_albums (id, name, sort) VALUES ($1,$2, COALESCE($3, (SELECT COALESCE(max(sort),0)+1 FROM photo_albums)))
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, sort = COALESCE($3, photo_albums.sort)`,
      [aid, a.name, a.sort ?? null],
    );
    await bumpPhotoVersion();
    return { ok: true };
  });

  // Borrar un álbum no borra sus fotos: quedan "sin álbum".
  app.delete('/api/photo-albums/:id', { preHandler: requireEditor }, async (req) => {
    const { id: aid } = z.object({ id }).parse(req.params);
    await q('DELETE FROM photo_albums WHERE id = $1', [aid]);
    await bumpPhotoVersion();
    return { ok: true };
  });
}

export async function exportPhotos() {
  const [albums, photos] = await Promise.all([q('SELECT * FROM photo_albums ORDER BY sort'), q('SELECT * FROM photos ORDER BY created_at')]);
  return { photoAlbums: albums.rows, photos: photos.rows };
}
