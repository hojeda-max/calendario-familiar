// Etapa 3 · Administración de dispositivos: perfil de pantalla de cada dispositivo (que también se puede
// cambiar a distancia desde otro), estado informado periódicamente y órdenes remotas simples.
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { q } from './db.js';
import { clearSessionCache, requireAdmin, requireAuth } from './auth.js';
import { HttpError } from './errors.js';
import { lockInfo } from './lock.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const displaySchema = z
  .object({
    mode: z.enum(['calendar', 'frameIdle', 'frame']),
    frameIdleMin: z.number().int().min(1).max(240),
    theme: z.enum(['auto', 'light', 'dark', 'system']),
    textScale: z.union([z.literal(1), z.literal(1.1), z.literal(1.2)]),
    view: z.enum(['week', 'month', 'day', 'agenda', 'members']),
    returnToTodayMin: z.number().int().min(0).max(240),
    night: z.enum(['dark', 'dim', 'clock', 'black']),
    nightDim: z.number().min(0).max(0.9),
    nightPhotos: z.boolean(),
    keepAwake: z.boolean(),
    autoFullscreen: z.boolean(),
    hideCursor: z.boolean(),
    kiosk: z.boolean(),
    brightnessDay: z.number().int().min(0).max(255).nullable(),
    brightnessNight: z.number().int().min(0).max(255).nullable(),
    // Horario propio de este dispositivo (null = el del hogar).
    dayStart: hhmm.nullable(),
    nightStart: hhmm.nullable(),
  })
  .partial();

const statusSchema = z
  .object({
    appVersion: z.string().max(60),
    screen: z.string().max(30),
    showing: z.enum(['calendar', 'frame', 'night', 'off', 'module']),
    path: z.string().max(60),
    standalone: z.boolean(),
    fully: z.boolean(),
    wakeLock: z.boolean(),
    battery: z.number().min(0).max(100).nullable(),
    plugged: z.boolean().nullable(),
    outbox: z.number().int().min(0).max(100000),
    online: z.boolean(),
    uptimeMin: z.number().int().min(0),
    photosCached: z.number().int().min(0).nullable(),
  })
  .partial();

const COMMANDS = ['reload', 'frame', 'calendar', 'identify', 'sync'] as const;

export async function deviceRoutes(app: FastifyInstance) {
  // ---- El propio dispositivo ----
  app.get('/api/devices/me', { preHandler: requireAuth }, async (req) => {
    const { rows } = await q('SELECT name, display, display_rev, command, pin_hash, lock, lock_rev FROM sessions WHERE id = $1', [req.principal!.sessionId]);
    return { name: rows[0]?.name, display: rows[0]?.display ?? null, rev: rows[0]?.display_rev ?? 0, command: rows[0]?.command ?? null, lock: lockInfo(rows[0]) };
  });

  app.put('/api/devices/me/display', { preHandler: requireAuth }, async (req) => {
    const d = displaySchema.parse(req.body);
    const { rows } = await q(
      `UPDATE sessions SET display = COALESCE(display, '{}'::jsonb) || $2::jsonb, display_rev = display_rev + 1 WHERE id = $1 RETURNING display, display_rev`,
      [req.principal!.sessionId, JSON.stringify(d)],
    );
    // Se devuelve el perfil combinado: puede incluir cambios hechos a distancia mientras tanto.
    return { rev: rows[0]?.display_rev ?? 0, display: rows[0]?.display ?? null };
  });

  app.post('/api/devices/me/heartbeat', { preHandler: requireAuth }, async (req) => {
    const b = z.object({ status: statusSchema, ackCommand: z.string().max(64).optional() }).parse(req.body);
    await q(
      `UPDATE sessions SET status = $2, status_at = now(), command = CASE WHEN $3::text IS NOT NULL AND command->>'id' = $3 THEN NULL ELSE command END WHERE id = $1`,
      [req.principal!.sessionId, b.status, b.ackCommand ?? null],
    );
    return { ok: true };
  });

  // ---- Administración (solo administradores) ----
  app.patch('/api/devices/:id', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(60).optional(), display: displaySchema.optional() }).parse(req.body);
    const { rowCount } = await q(
      `UPDATE sessions SET name = COALESCE($2, name),
              display = CASE WHEN $3::jsonb IS NULL THEN display ELSE COALESCE(display, '{}'::jsonb) || $3::jsonb END,
              display_rev = display_rev + CASE WHEN $3::jsonb IS NULL THEN 0 ELSE 1 END
        WHERE id = $1 AND revoked_at IS NULL`,
      [id, b.name ?? null, b.display ? JSON.stringify(b.display) : null],
    );
    if (!rowCount) throw new HttpError(404, 'Ese dispositivo ya no existe');
    if (b.name) clearSessionCache();
    return { ok: true };
  });

  app.post('/api/devices/:id/command', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const { type } = z.object({ type: z.enum(COMMANDS) }).parse(req.body);
    const command = { id: randomUUID(), type, at: new Date().toISOString(), by: req.principal!.name };
    const { rowCount } = await q(`UPDATE sessions SET command = $2 WHERE id = $1 AND revoked_at IS NULL`, [id, command]);
    if (!rowCount) throw new HttpError(404, 'Ese dispositivo ya no existe');
    return { ok: true, command };
  });
}

/** Datos que /api/status agrega para el dispositivo que pregunta. */
export async function deviceStatus(sessionId: number) {
  const { rows } = await q(`SELECT display_rev, lock_rev, command->>'id' AS command_id FROM sessions WHERE id = $1`, [sessionId]);
  return { displayRev: rows[0]?.display_rev ?? 0, lockRev: rows[0]?.lock_rev ?? 0, commandId: rows[0]?.command_id ?? null };
}
