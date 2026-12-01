// PIN opcional de cada dispositivo: si está activado, la app se bloquea al abrirse y tras un rato sin uso,
// y solo se ve el reloj (y, si se elige, las fotos) hasta ingresar el PIN.
// El PIN se guarda solo como hash (scrypt) en la sesión del dispositivo. Un administrador puede ponerlo
// o quitarlo a distancia (por ejemplo, si alguien se lo olvidó).
import type { FastifyInstance } from 'fastify';
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import { q } from './db.js';
import { requireAdmin, requireAuth } from './auth.js';
import { HttpError } from './errors.js';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const LOCK_MINUTES = [1, 2, 5, 10, 15, 30, 60] as const;
const pinSchema = z.string().regex(/^\d{4,8}$/, 'El PIN tiene que tener entre 4 y 8 números');
const optionsSchema = z.object({
  lockMin: z.number().int().refine((n) => (LOCK_MINUTES as readonly number[]).includes(n), 'Tiempo inválido'),
  showPhotos: z.boolean(),
});
export type LockOptions = z.infer<typeof optionsSchema>;
export const DEFAULT_LOCK: LockOptions = { lockMin: 5, showPhotos: false };

async function hashPin(pin: string) {
  const salt = randomBytes(16);
  const h = await scrypt(pin, salt, 32);
  return `s1$${salt.toString('base64url')}$${h.toString('base64url')}`;
}
async function pinMatches(pin: string, stored: string) {
  const [v, salt, hash] = stored.split('$');
  if (v !== 's1') return false;
  const h = await scrypt(pin, Buffer.from(salt, 'base64url'), 32);
  const want = Buffer.from(hash, 'base64url');
  return h.length === want.length && timingSafeEqual(h, want);
}

/** Lo que el dispositivo necesita saber de su bloqueo (nunca el hash). */
export function lockInfo(row: { pin_hash?: string | null; lock?: (Partial<LockOptions> & { length?: number | null }) | null; lock_rev?: number } | undefined) {
  if (!row?.pin_hash) return { enabled: false, ...DEFAULT_LOCK, length: null, rev: row?.lock_rev ?? 0 };
  const l = row.lock ?? {};
  return { enabled: true, lockMin: l.lockMin ?? DEFAULT_LOCK.lockMin, showPhotos: l.showPhotos ?? DEFAULT_LOCK.showPhotos, length: l.length ?? null, rev: row.lock_rev ?? 0 };
}

// ---- Límite de intentos por dispositivo: 5 errores seguidos y hay que esperar (cada vez más). ----
const failures = new Map<number, { n: number; until: number }>();
const FREE_TRIES = 5;
function waitSeconds(sessionId: number) {
  const f = failures.get(sessionId);
  return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0;
}
function fail(sessionId: number) {
  const f = failures.get(sessionId) ?? { n: 0, until: 0 };
  f.n++;
  if (f.n >= FREE_TRIES) f.until = Date.now() + Math.min(30_000 * 2 ** (f.n - FREE_TRIES), 15 * 60_000);
  failures.set(sessionId, f);
  if (failures.size > 1000) failures.clear();
  return f;
}
const waitMsg = (s: number) => `Demasiados intentos. Esperá ${s < 90 ? `${s} segundos` : `${Math.ceil(s / 60)} minutos`} y probá de nuevo.`;

/** Comprueba el PIN de una sesión con el límite de intentos. Lanza un error con un mensaje para mostrar. */
async function checkPin(sessionId: number, pin: string | undefined) {
  const wait = waitSeconds(sessionId);
  if (wait) throw new HttpError(429, waitMsg(wait));
  const { rows } = await q<{ pin_hash: string | null }>('SELECT pin_hash FROM sessions WHERE id = $1', [sessionId]);
  const stored = rows[0]?.pin_hash;
  if (!stored) return; // sin PIN: no hay nada que comprobar
  if (pin && /^\d{4,8}$/.test(pin) && (await pinMatches(pin, stored))) {
    failures.delete(sessionId);
    return;
  }
  const f = fail(sessionId);
  const left = FREE_TRIES - f.n;
  throw new HttpError(400, f.until > Date.now() ? waitMsg(waitSeconds(sessionId)) : `PIN incorrecto${left > 0 && left < 3 ? `. Te quedan ${left} intentos.` : ''}`);
}

async function setLock(sessionId: number, b: { pin?: string; options: LockOptions }) {
  const { rowCount } = await q(
    // Se guarda también cuántos números tiene, para que la pantalla de bloqueo entre sola al completarlo.
    `UPDATE sessions SET pin_hash = COALESCE($2, pin_hash), lock_rev = lock_rev + 1,
            lock = $3::jsonb || jsonb_build_object('length', COALESCE($4::int, (lock->>'length')::int))
      WHERE id = $1 AND revoked_at IS NULL`,
    [sessionId, b.pin ? await hashPin(b.pin) : null, JSON.stringify(b.options), b.pin?.length ?? null],
  );
  if (!rowCount) throw new HttpError(404, 'Ese dispositivo ya no existe');
}
async function removeLock(sessionId: number) {
  const { rowCount } = await q(`UPDATE sessions SET pin_hash = NULL, lock = NULL, lock_rev = lock_rev + 1 WHERE id = $1 AND revoked_at IS NULL`, [sessionId]);
  if (!rowCount) throw new HttpError(404, 'Ese dispositivo ya no existe');
  failures.delete(sessionId);
}
const current = async (sessionId: number) =>
  lockInfo((await q('SELECT pin_hash, lock, lock_rev FROM sessions WHERE id = $1', [sessionId])).rows[0]);

export async function lockRoutes(app: FastifyInstance) {
  // ---- El propio dispositivo ----
  app.get('/api/devices/me/lock', { preHandler: requireAuth }, async (req) => current(req.principal!.sessionId));

  app.post('/api/devices/me/unlock', { preHandler: requireAuth }, async (req) => {
    const { pin } = z.object({ pin: z.string().max(20) }).parse(req.body);
    await checkPin(req.principal!.sessionId, pin);
    return { ok: true };
  });

  // Activar el PIN, cambiarlo o cambiar las opciones. Para cambiar un PIN existente hay que dar el actual.
  app.put('/api/devices/me/lock', { preHandler: requireAuth }, async (req) => {
    const b = optionsSchema.extend({ pin: pinSchema.optional(), currentPin: z.string().max(20).optional() }).parse(req.body);
    const id = req.principal!.sessionId;
    const now = await current(id);
    if (!now.enabled && !b.pin) throw new HttpError(400, 'Elegí un PIN');
    if (now.enabled && b.pin) await checkPin(id, b.currentPin);
    await setLock(id, { pin: b.pin, options: { lockMin: b.lockMin, showPhotos: b.showPhotos } });
    return current(id);
  });

  app.post('/api/devices/me/lock/remove', { preHandler: requireAuth }, async (req) => {
    const { currentPin } = z.object({ currentPin: z.string().max(20) }).parse(req.body);
    const id = req.principal!.sessionId;
    await checkPin(id, currentPin);
    await removeLock(id);
    return current(id);
  });

  // ---- Administración: poner o quitar el PIN de otro dispositivo, sin conocer el actual ----
  app.put('/api/devices/:id/lock', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const b = optionsSchema.extend({ pin: pinSchema.optional() }).parse(req.body);
    const now = await current(id);
    if (!now.enabled && !b.pin) throw new HttpError(400, 'Elegí un PIN');
    await setLock(id, { pin: b.pin, options: { lockMin: b.lockMin, showPhotos: b.showPhotos } });
    failures.delete(id);
    return current(id);
  });

  app.delete('/api/devices/:id/lock', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    await removeLock(id);
    return { ok: true };
  });
}
