// Cliente mínimo de Google OAuth 2.0 y Google Calendar API, sobre fetch (sin SDK pesado).
import { config } from './config.js';
import { decrypt } from './crypto.js';
import { q } from './db.js';

export const LOGIN_SCOPES = ['openid', 'email', 'profile'];
export const CALENDAR_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

export const redirectUri = () => `${config.appUrl}/api/auth/google/callback`;

export function authUrl(opts: { scopes: string[]; state: string; codeChallenge: string; offline: boolean; loginHint?: string }) {
  const p = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: opts.scopes.join(' '),
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: 'S256',
    include_granted_scopes: 'true',
  });
  if (opts.offline) {
    // offline + consent garantiza que Google entregue un refresh token.
    p.set('access_type', 'offline');
    p.set('prompt', 'consent select_account');
  } else {
    p.set('prompt', 'select_account');
  }
  if (opts.loginHint) p.set('login_hint', opts.loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
  id_token?: string;
}

export async function exchangeCode(code: string, codeVerifier: string): Promise<TokenResponse> {
  const r = await fetch(config.googleTokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      code_verifier: codeVerifier,
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      redirect_uri: redirectUri(),
      grant_type: 'authorization_code',
    }),
  });
  const j: any = await r.json();
  if (!r.ok) throw new Error(`Google rechazó el código: ${j.error_description ?? j.error}`);
  return j;
}

// El id_token llega directamente del endpoint de tokens de Google por TLS,
// por lo que (según OpenID Connect Core 3.1.3.7) basta con validar emisor, audiencia y vencimiento.
export function readIdToken(idToken: string) {
  const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(payload.iss)) throw new Error('Emisor inválido');
  if (payload.aud !== config.googleClientId) throw new Error('Audiencia inválida');
  if (payload.exp * 1000 < Date.now()) throw new Error('Token vencido');
  return payload as { email: string; email_verified: boolean; name?: string; picture?: string; sub: string };
}

export class GoogleAuthError extends Error {}
export class GoogleApiError extends Error {
  constructor(public status: number, message: string, public reason?: string) {
    super(message);
  }
}

const accessCache = new Map<number, { token: string; exp: number }>();

export function forgetAccessToken(accountId: number) {
  accessCache.delete(accountId);
}

async function accessToken(accountId: number): Promise<string> {
  const c = accessCache.get(accountId);
  if (c && c.exp > Date.now() + 60_000) return c.token;
  const { rows } = await q('SELECT refresh_token_enc FROM google_accounts WHERE id = $1', [accountId]);
  if (!rows[0]) throw new GoogleAuthError('Cuenta no encontrada');
  const r = await fetch(config.googleTokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: config.googleClientId,
      client_secret: config.googleClientSecret,
      refresh_token: decrypt(rows[0].refresh_token_enc),
      grant_type: 'refresh_token',
    }),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (j.error === 'invalid_grant' || j.error === 'unauthorized_client') {
      // El acceso fue revocado o venció: hace falta volver a vincular la cuenta.
      await q(`UPDATE google_accounts SET status = 'reauth', last_error = $2 WHERE id = $1`, [accountId, j.error_description ?? j.error]);
      throw new GoogleAuthError('La cuenta de Google necesita volver a vincularse');
    }
    throw new GoogleApiError(r.status, `No se pudo renovar el acceso: ${j.error ?? r.status}`);
  }
  accessCache.set(accountId, { token: j.access_token, exp: Date.now() + j.expires_in * 1000 });
  await q(`UPDATE google_accounts SET status = 'ok', last_error = NULL WHERE id = $1 AND status <> 'ok'`, [accountId]);
  return j.access_token;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function gapi<T = any>(
  accountId: number,
  path: string,
  init: { method?: string; query?: Record<string, string | number | boolean | undefined>; body?: unknown; ifMatch?: string } = {},
): Promise<T> {
  const url = new URL(`${config.googleApiBase}${path}`);
  for (const [k, v] of Object.entries(init.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  let attempt = 0;
  let retriedAuth = false;
  for (;;) {
    const token = await accessToken(accountId);
    let r: Response;
    try {
      r = await fetch(url, {
        method: init.method ?? 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...(init.ifMatch ? { 'if-match': init.ifMatch } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      if (attempt++ < 3) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      throw new GoogleApiError(0, 'Sin conexión con Google');
    }
    if (r.status === 204) return undefined as T;
    if (r.ok) return (await r.json()) as T;
    const j: any = await r.json().catch(() => ({}));
    const reason = j.error?.errors?.[0]?.reason;
    if (r.status === 401 && !retriedAuth) {
      retriedAuth = true;
      forgetAccessToken(accountId);
      continue;
    }
    const rateLimited = r.status === 429 || (r.status === 403 && /rateLimit/i.test(reason ?? ''));
    if ((rateLimited || r.status >= 500) && attempt++ < 4) {
      await sleep(1000 * 2 ** attempt + Math.random() * 500);
      continue;
    }
    throw new GoogleApiError(r.status, j.error?.message ?? `Error ${r.status} de Google Calendar`, reason);
  }
}
