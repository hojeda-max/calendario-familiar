import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { googleConfigured } from './config.js';
import { bumpVersion, getOrgVersion, getPhotoVersion, getVersion, q } from './db.js';
import { exportOrg } from './org.js';
import { exportRoutines } from './routines.js';
import { aiConfigured, aiKeyStatus } from './ai.js';
import { transcribeConfigured, transcribeStatus } from './transcribe.js';
import { clearSessionCache, requireAdmin, requireAuth } from './auth.js';
import { getSettings, saveSettings } from './settings.js';
import { discoverCalendars, lastSyncAll, syncAll, syncCalendar } from './sync.js';
import { getWeather } from './weather.js';
import { deviceStatus } from './devices.js';
import { lockInfo } from './lock.js';
import { exportPhotos } from './photos.js';
import { bucketConfigured, storageCheck } from './storage.js';

const COLORS = ['blue', 'pink', 'yellow', 'green', 'purple', 'orange', 'teal', 'red', 'gray'] as const;

const memberInput = z.object({
  name: z.string().trim().min(1).max(40),
  color: z.enum(COLORS),
  // Una letra/emoji o una imagen chica en data URL (se reduce en el navegador antes de enviarla).
  avatar: z.union([z.string().max(16), z.string().startsWith('data:image/').max(200_000)]).nullable().optional(),
  sort: z.number().int().optional(),
});

export async function apiRoutes(app: FastifyInstance) {
  app.get('/api/me', async (req) => {
    return { principal: req.principal ?? null, googleConfigured: googleConfigured() };
  });

  app.get('/api/bootstrap', { preHandler: requireAuth }, async (req) => {
    const [settings, members, calendars, accounts, version, orgVersion, device] = await Promise.all([
      getSettings(),
      q('SELECT id, name, color, avatar, sort FROM members ORDER BY sort, id'),
      q(`SELECT c.id, c.summary, c.google_color, c.access_role, c.is_primary, c.enabled, c.member_id, c.only_color, c.last_synced_at, c.last_error, a.email AS account_email
           FROM calendars c JOIN google_accounts a ON a.id = c.account_id
          WHERE NOT c.removed ORDER BY a.email, c.is_primary DESC, c.summary`),
      q(`SELECT id, email, status, last_error FROM google_accounts ORDER BY id`),
      getVersion(),
      getOrgVersion(),
      q('SELECT display, display_rev, pin_hash, lock, lock_rev FROM sessions WHERE id = $1', [req.principal!.sessionId]),
    ]);
    return {
      principal: req.principal,
      device: { display: device.rows[0]?.display ?? null, rev: device.rows[0]?.display_rev ?? 0, lock: lockInfo(device.rows[0]) },
      settings,
      members: members.rows,
      calendars: calendars.rows,
      accounts: accounts.rows,
      version,
      orgVersion,
      googleConfigured: googleConfigured(),
      ai: aiConfigured() && aiKeyStatus !== 'invalid',
      aiStatus: aiKeyStatus,
      transcribe: transcribeConfigured() && transcribeStatus !== 'invalid',
      transcribeStatus,
      photoStorage: bucketConfigured() ? 'bucket' : 'database',
    };
  });

  // Consulta liviana que los dispositivos hacen seguido para saber si hay cambios.
  app.get('/api/status', { preHandler: requireAuth }, async (req) => {
    const { rows } = await q(
      `SELECT max(c.last_synced_at) AS last_synced_at, count(*) FILTER (WHERE c.last_error IS NOT NULL) AS errors,
              (SELECT count(*) FROM google_accounts WHERE status <> 'ok') AS reauth
         FROM calendars c WHERE c.enabled AND NOT c.removed`,
    );
    return {
      version: await getVersion(),
      orgVersion: await getOrgVersion(),
      photoVersion: await getPhotoVersion(),
      ...(await deviceStatus(req.principal!.sessionId)),
      lastSyncedAt: rows[0].last_synced_at,
      calendarErrors: Number(rows[0].errors),
      accountsNeedingReauth: Number(rows[0].reauth),
      serverTime: new Date().toISOString(),
    };
  });

  app.post('/api/sync', { preHandler: requireAuth }, async () => {
    const r = await syncAll();
    return { ok: r.errors.length === 0, errors: r.errors, version: await getVersion() };
  });

  app.get('/api/weather', { preHandler: requireAuth }, async () => {
    const s = await getSettings();
    return getWeather(s.weather.latitude, s.weather.longitude, s.timeZone);
  });

  // Búsqueda de ciudades para el clima (Open-Meteo Geocoding), a través del servidor.
  app.get('/api/geocode', { preHandler: requireAdmin }, async (req) => {
    const { q: name } = z.object({ q: z.string().trim().min(2).max(80) }).parse(req.query);
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=es&name=${encodeURIComponent(name)}`, {
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    const j: any = r && r.ok ? await r.json() : {};
    return {
      results: (j.results ?? []).map((x: any) => ({
        name: [x.name, x.admin1, x.country].filter(Boolean).join(', '),
        latitude: x.latitude,
        longitude: x.longitude,
      })),
    };
  });

  // ---- Configuración (solo administradores) ----
  app.put('/api/settings', { preHandler: requireAdmin }, async (req) => {
    const s = await saveSettings(req.body);
    await bumpVersion();
    return s;
  });

  app.post('/api/members', { preHandler: requireAdmin }, async (req) => {
    const m = memberInput.parse(req.body);
    const { rows } = await q(
      `INSERT INTO members (name, color, avatar, sort) VALUES ($1,$2,$3, COALESCE($4, (SELECT COALESCE(max(sort),0)+1 FROM members))) RETURNING *`,
      [m.name, m.color, m.avatar ?? null, m.sort ?? null],
    );
    await bumpVersion();
    return rows[0];
  });
  app.put('/api/members/:id', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const m = memberInput.parse(req.body);
    const { rows } = await q(`UPDATE members SET name=$2, color=$3, avatar=$4, sort=COALESCE($5, sort) WHERE id=$1 RETURNING *`, [
      id, m.name, m.color, m.avatar ?? null, m.sort ?? null,
    ]);
    await bumpVersion();
    return rows[0];
  });
  app.delete('/api/members/:id', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    await q('DELETE FROM members WHERE id = $1', [id]);
    await bumpVersion();
    return { ok: true };
  });

  app.patch('/api/calendars/:id', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const b = z
      .object({ enabled: z.boolean().optional(), memberId: z.number().int().nullable().optional(), onlyColor: z.string().regex(/^\d{1,2}$/).nullable().optional() })
      .parse(req.body);
    const { rows } = await q(
      `UPDATE calendars SET enabled = COALESCE($2, enabled), member_id = CASE WHEN $3::boolean THEN $4 ELSE member_id END,
              only_color = CASE WHEN $5::boolean THEN $6 ELSE only_color END
        WHERE id = $1 RETURNING id, enabled, sync_token`,
      [id, b.enabled ?? null, b.memberId !== undefined, b.memberId ?? null, b.onlyColor !== undefined, b.onlyColor ?? null],
    );
    if (!rows[0]) return { ok: false };
    await bumpVersion();
    // Al habilitar un calendario se importan sus eventos de inmediato.
    let syncError: string | null = null;
    if (b.enabled) await syncCalendar(id).catch((e) => (syncError = e.message));
    return { ok: true, syncError };
  });

  app.post('/api/accounts/:id/refresh', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const n = await discoverCalendars(id);
    await bumpVersion();
    return { ok: true, calendars: n };
  });
  app.delete('/api/accounts/:id', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    const { rows } = await q('SELECT refresh_token_enc FROM google_accounts WHERE id = $1', [id]);
    if (rows[0]) {
      // Se revoca el permiso en Google y se borran los datos locales de esa cuenta.
      const { decrypt } = await import('./crypto.js');
      await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(decrypt(rows[0].refresh_token_enc)), { method: 'POST' }).catch(() => {});
      await q('DELETE FROM google_accounts WHERE id = $1', [id]);
      await bumpVersion();
    }
    return { ok: true };
  });

  app.get('/api/users', { preHandler: requireAdmin }, async () => {
    const { rows } = await q('SELECT id, email, name, role, last_login_at FROM users ORDER BY id');
    return { users: rows };
  });
  app.post('/api/users', { preHandler: requireAdmin }, async (req) => {
    const b = z.object({ email: z.string().trim().toLowerCase().email(), role: z.enum(['admin', 'member']) }).parse(req.body);
    const { rows } = await q(
      `INSERT INTO users (email, role) VALUES ($1,$2) ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role RETURNING id, email, role`,
      [b.email, b.role],
    );
    clearSessionCache();
    return rows[0];
  });
  app.delete('/api/users/:id', { preHandler: requireAdmin }, async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    if (id === req.principal!.userId) return reply.code(400).send({ error: 'No podés quitarte a vos mismo' });
    await q('DELETE FROM users WHERE id = $1', [id]);
    clearSessionCache();
    return { ok: true };
  });

  app.get('/api/devices', { preHandler: requireAdmin }, async (req) => {
    const { rows } = await q(
      `SELECT s.id, s.kind, s.name, s.user_agent, s.created_at, s.last_seen_at, u.email, s.display, s.status, s.status_at, s.command,
              s.pin_hash, s.lock, s.lock_rev
         FROM sessions s LEFT JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND s.expires_at > now() ORDER BY s.last_seen_at DESC`,
    );
    return { devices: rows.map(({ pin_hash, lock, lock_rev, ...d }) => ({ ...d, lock: lockInfo({ pin_hash, lock, lock_rev }), current: d.id === req.principal!.sessionId })) };
  });
  app.delete('/api/devices/:id', { preHandler: requireAdmin }, async (req) => {
    const { id } = z.object({ id: z.coerce.number() }).parse(req.params);
    await q('UPDATE sessions SET revoked_at = now() WHERE id = $1', [id]);
    clearSessionCache();
    return { ok: true };
  });

  // Respaldo de los datos propios: configuración, tareas, compras, menú y fechas (los eventos viven en Google Calendar).
  app.get('/api/export', { preHandler: requireAdmin }, async (_req, reply) => {
    const [settings, members, calendars, users, org, photos, routines] = await Promise.all([
      getSettings(),
      q('SELECT * FROM members ORDER BY id'),
      q('SELECT c.google_id, c.summary, c.enabled, c.member_id, a.email AS account FROM calendars c JOIN google_accounts a ON a.id = c.account_id'),
      q('SELECT email, role FROM users'),
      exportOrg(),
      exportPhotos(),
      exportRoutines(),
    ]);
    reply.header('content-disposition', `attachment; filename="calendario-familiar-respaldo-${new Date().toISOString().slice(0, 10)}.json"`);
    return { exportedAt: new Date().toISOString(), settings, members: members.rows, calendars: calendars.rows, users: users.rows, ...org, ...photos, ...routines };
  });

  app.get('/api/health', async () => ({ ok: true, lastSync: lastSyncAll?.at ?? null, photos: `${bucketConfigured() ? 'bucket' : 'db'}:${storageCheck}` }));
}
