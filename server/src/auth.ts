import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { config, googleConfigured } from './config.js';
import { encrypt, pairingCode, randomToken, sha256 } from './crypto.js';
import { q } from './db.js';
import { authUrl, CALENDAR_SCOPES, exchangeCode, forgetAccessToken, LOGIN_SCOPES, readIdToken } from './google.js';
import { discoverCalendars } from './sync.js';

export const SESSION_COOKIE = 'cf_session';
const SESSION_DAYS = 400; // máximo que aceptan los navegadores para una cookie
const STATE_COOKIE = 'cf_oauth';

export interface Principal {
  sessionId: number;
  kind: 'user' | 'device';
  role: 'admin' | 'member' | 'device';
  userId: number | null;
  name: string;
  email: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal?: Principal;
  }
}

const cookieOpts = (maxAgeSec: number) => ({
  path: '/',
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: config.isProd,
  maxAge: maxAgeSec,
});

// Caché breve para no consultar la base en cada pedido de la tablet.
const sessionCache = new Map<string, { p: Principal | null; at: number }>();
export function clearSessionCache() {
  sessionCache.clear();
}

async function loadPrincipal(token: string): Promise<Principal | null> {
  const h = sha256(token);
  const c = sessionCache.get(h);
  if (c && Date.now() - c.at < 60_000) return c.p;
  const { rows } = await q(
    `SELECT s.id, s.kind, s.name, s.user_id, s.last_seen_at, u.email, u.role, u.name AS user_name
       FROM sessions s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [h],
  );
  const r = rows[0];
  let p: Principal | null = null;
  if (r && (r.kind === 'device' || r.email)) {
    p = {
      sessionId: r.id,
      kind: r.kind,
      role: r.kind === 'device' ? 'device' : r.role,
      userId: r.user_id,
      name: r.kind === 'device' ? r.name : r.user_name ?? r.email,
      email: r.email ?? null,
    };
    // Sesión deslizante: se renueva el vencimiento como mucho una vez por hora.
    if (Date.now() - new Date(r.last_seen_at).getTime() > 3600_000) {
      await q(`UPDATE sessions SET last_seen_at = now(), expires_at = now() + interval '${SESSION_DAYS} days' WHERE id = $1`, [r.id]);
    }
  }
  sessionCache.set(h, { p, at: Date.now() });
  if (sessionCache.size > 500) sessionCache.clear();
  return p;
}

async function createSession(reply: FastifyReply, req: FastifyRequest, data: { kind: 'user' | 'device'; userId: number | null; name: string }) {
  const token = randomToken();
  await q(
    `INSERT INTO sessions (token_hash, kind, user_id, name, user_agent, expires_at)
     VALUES ($1,$2,$3,$4,$5, now() + interval '${SESSION_DAYS} days')`,
    [sha256(token), data.kind, data.userId, data.name, String(req.headers['user-agent'] ?? '').slice(0, 300)],
  );
  reply.setCookie(SESSION_COOKIE, token, cookieOpts(SESSION_DAYS * 86400));
}

export async function authHook(req: FastifyRequest, reply: FastifyReply) {
  const token = req.cookies[SESSION_COOKIE];
  if (token) req.principal = (await loadPrincipal(token)) ?? undefined;
  // Protección CSRF: toda escritura debe venir de nuestro frontend (encabezado personalizado + SameSite).
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/') && req.headers['x-requested-with'] !== 'calendario') {
    return reply.code(403).send({ error: 'Solicitud no permitida' });
  }
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  if (!req.principal) return reply.code(401).send({ error: 'Necesitás iniciar sesión' });
}
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!req.principal) return reply.code(401).send({ error: 'Necesitás iniciar sesión' });
  if (req.principal.role !== 'admin') return reply.code(403).send({ error: 'Solo un administrador puede hacer esto' });
}

// Límite simple de intentos para el código de vinculación.
const attempts = new Map<string, { n: number; at: number }>();
function tooManyAttempts(ip: string) {
  const a = attempts.get(ip);
  const now = Date.now();
  if (!a || now - a.at > 10 * 60_000) {
    attempts.set(ip, { n: 1, at: now });
    return false;
  }
  a.n++;
  return a.n > 10;
}

const pkce = () => {
  const verifier = randomToken(48);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
};

export async function authRoutes(app: FastifyInstance) {
  app.get('/api/auth/google/start', async (req, reply) => {
    if (!googleConfigured()) return reply.redirect('/?error=' + encodeURIComponent('Falta configurar las credenciales de Google en el servidor'));
    const { purpose = 'login', hint } = req.query as { purpose?: string; hint?: string };
    if (purpose === 'link' && req.principal?.role !== 'admin') return reply.redirect('/?error=' + encodeURIComponent('Solo un administrador puede vincular cuentas'));
    const state = randomToken(16);
    const { verifier, challenge } = pkce();
    reply.setCookie(STATE_COOKIE, JSON.stringify({ state, verifier, purpose }), { ...cookieOpts(600), path: '/api/auth' });
    const scopes = purpose === 'link' ? [...LOGIN_SCOPES, ...CALENDAR_SCOPES] : LOGIN_SCOPES;
    return reply.redirect(authUrl({ scopes, state, codeChallenge: challenge, offline: purpose === 'link', loginHint: hint }));
  });

  app.get('/api/auth/google/callback', async (req, reply) => {
    const { code, state, error } = req.query as Record<string, string>;
    const back = (path: string, msg?: string) => reply.redirect(msg ? `${path}${path.includes('?') ? '&' : '?'}error=${encodeURIComponent(msg)}` : path);
    let saved: { state: string; verifier: string; purpose: string };
    try {
      saved = JSON.parse(req.cookies[STATE_COOKIE] ?? '');
    } catch {
      return back('/', 'La sesión de inicio expiró. Probá de nuevo.');
    }
    reply.clearCookie(STATE_COOKIE, { path: '/api/auth' });
    const failPath = saved.purpose === 'link' ? '/configuracion/calendarios' : '/';
    if (error) return back(failPath, error === 'access_denied' ? 'Se canceló la autorización de Google' : `Google devolvió: ${error}`);
    if (!code || state !== saved.state) return back(failPath, 'No se pudo validar la respuesta de Google. Probá de nuevo.');

    let tokens;
    let idp;
    try {
      tokens = await exchangeCode(code, saved.verifier);
      idp = readIdToken(tokens.id_token ?? '');
    } catch (e: any) {
      return back(failPath, e.message);
    }
    const email = String(idp.email).toLowerCase();
    if (!idp.email_verified) return back(failPath, 'El correo de Google no está verificado');

    if (saved.purpose === 'link') {
      if (req.principal?.role !== 'admin') return back('/', 'Solo un administrador puede vincular cuentas');
      const granted = new Set(tokens.scope.split(' '));
      const missing = CALENDAR_SCOPES.filter((s) => !granted.has(s));
      if (missing.length) {
        return back(failPath, 'Faltan permisos: al autorizar, marcá todas las casillas de Google Calendar.');
      }
      if (!tokens.refresh_token) return back(failPath, 'Google no entregó un token de acceso permanente. Probá de nuevo.');
      const { rows } = await q(
        `INSERT INTO google_accounts (email, refresh_token_enc, scopes, status, linked_by)
         VALUES ($1,$2,$3,'ok',$4)
         ON CONFLICT (email) DO UPDATE SET refresh_token_enc = EXCLUDED.refresh_token_enc, scopes = EXCLUDED.scopes, status = 'ok', last_error = NULL
         RETURNING id`,
        [email, encrypt(tokens.refresh_token), tokens.scope, req.principal.userId],
      );
      forgetAccessToken(rows[0].id);
      try {
        await discoverCalendars(rows[0].id);
      } catch (e: any) {
        return back(failPath, `Cuenta vinculada, pero no se pudieron leer los calendarios: ${e.message}`);
      }
      return reply.redirect('/configuracion/calendarios?vinculada=' + encodeURIComponent(email));
    }

    // Inicio de sesión: solo correos autorizados.
    let { rows } = await q('SELECT id, role FROM users WHERE email = $1', [email]);
    if (!rows[0] && config.adminEmails.includes(email)) {
      ({ rows } = await q(`INSERT INTO users (email, role) VALUES ($1, 'admin') RETURNING id, role`, [email]));
    }
    if (!rows[0]) return back('/', `La cuenta ${email} no está autorizada. Pedile a un administrador que la agregue.`);
    await q('UPDATE users SET name = $2, picture = $3, last_login_at = now() WHERE id = $1', [rows[0].id, idp.name ?? null, idp.picture ?? null]);
    await createSession(reply, req, { kind: 'user', userId: rows[0].id, name: deviceLabel(req) });
    return reply.redirect('/');
  });

  // La tablet se vincula con un código de 6 dígitos que genera un administrador.
  app.post('/api/auth/pair', async (req, reply) => {
    if (tooManyAttempts(req.ip)) return reply.code(429).send({ error: 'Demasiados intentos. Esperá unos minutos.' });
    const body = z.object({ code: z.string().regex(/^\d{6}$/), name: z.string().trim().min(1).max(60) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Código inválido' });
    const { rows } = await q(
      `UPDATE pairing_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING created_by`,
      [sha256(body.data.code)],
    );
    if (!rows[0]) return reply.code(400).send({ error: 'El código no es válido o ya venció' });
    await createSession(reply, req, { kind: 'device', userId: null, name: body.data.name });
    return { ok: true };
  });

  app.post('/api/devices/pair-code', { preHandler: requireAdmin }, async (req) => {
    const code = pairingCode();
    await q(`DELETE FROM pairing_codes WHERE expires_at < now() OR used_at IS NOT NULL`);
    await q(`INSERT INTO pairing_codes (code_hash, created_by, expires_at) VALUES ($1,$2, now() + interval '15 minutes')`, [sha256(code), req.principal!.userId]);
    return { code, expiresInMin: 15 };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) {
      await q('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [sha256(token)]);
      clearSessionCache();
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  if (config.allowTestLogin) {
    // Solo en desarrollo: permite que las pruebas automáticas inicien sesión sin Google.
    app.post('/api/test/login', async (req, reply) => {
      const { email, role } = req.body as { email: string; role: 'admin' | 'member' };
      const { rows } = await q(
        `INSERT INTO users (email, role, name) VALUES ($1,$2,$1) ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role RETURNING id`,
        [email, role],
      );
      await createSession(reply, req, { kind: 'user', userId: rows[0].id, name: 'Prueba' });
      return { ok: true };
    });
  }
}

function deviceLabel(req: FastifyRequest) {
  const ua = String(req.headers['user-agent'] ?? '');
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Celular Android' : 'Tablet Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'PC Windows';
  return 'Navegador';
}
