import pg from 'pg';
import { config } from './config.js';

// Las columnas timestamptz llegan como Date; las date como texto 'YYYY-MM-DD'.
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
  ssl: /sslmode=require/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined,
});

export async function q<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

// Migraciones incrementales: cada entrada se aplica una sola vez, en orden.
const migrations: string[] = [
  /* 1 */ `
  CREATE TABLE settings (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), data jsonb NOT NULL);
  CREATE TABLE users (
    id serial PRIMARY KEY,
    email text UNIQUE NOT NULL,
    name text,
    picture text,
    role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_login_at timestamptz
  );
  CREATE TABLE sessions (
    id serial PRIMARY KEY,
    token_hash text UNIQUE NOT NULL,
    kind text NOT NULL CHECK (kind IN ('user','device')),
    user_id int REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL,
    user_agent text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
  );
  CREATE TABLE pairing_codes (
    code_hash text PRIMARY KEY,
    created_by int REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    used_at timestamptz
  );
  CREATE TABLE members (
    id serial PRIMARY KEY,
    name text NOT NULL,
    color text NOT NULL,
    avatar text,
    sort int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE google_accounts (
    id serial PRIMARY KEY,
    email text UNIQUE NOT NULL,
    refresh_token_enc text NOT NULL,
    scopes text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'ok',
    last_error text,
    linked_by int REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE calendars (
    id serial PRIMARY KEY,
    account_id int NOT NULL REFERENCES google_accounts(id) ON DELETE CASCADE,
    google_id text NOT NULL,
    summary text NOT NULL,
    google_color text,
    access_role text NOT NULL,
    time_zone text,
    is_primary boolean NOT NULL DEFAULT false,
    enabled boolean NOT NULL DEFAULT false,
    member_id int REFERENCES members(id) ON DELETE SET NULL,
    sync_token text,
    last_synced_at timestamptz,
    instances_refreshed_at timestamptz,
    last_error text,
    removed boolean NOT NULL DEFAULT false,
    UNIQUE (account_id, google_id)
  );
  CREATE TABLE events (
    id bigserial PRIMARY KEY,
    calendar_id int NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
    google_id text NOT NULL,
    ical_uid text,
    recurring_event_id text,
    is_master boolean NOT NULL DEFAULT false,
    summary text NOT NULL DEFAULT '',
    description text,
    location text,
    all_day boolean NOT NULL DEFAULT false,
    start_at timestamptz NOT NULL,
    end_at timestamptz NOT NULL,
    start_date date,
    end_date date,
    recurrence text[],
    original_start text,
    etag text,
    html_link text,
    editable boolean NOT NULL DEFAULT true,
    reminders jsonb,
    time_zone text,
    updated timestamptz,
    UNIQUE (calendar_id, google_id)
  );
  CREATE INDEX events_range ON events (start_at, end_at) WHERE NOT is_master;
  CREATE INDEX events_recurring ON events (calendar_id, recurring_event_id);
  CREATE TABLE meta (key text PRIMARY KEY, value text NOT NULL);
  INSERT INTO meta VALUES ('version', '1');
  `,
  // 2: color de cada evento y filtro "solo los eventos de este color" por calendario.
  `
  ALTER TABLE events ADD COLUMN color_id text;
  ALTER TABLE calendars ADD COLUMN only_color text;
  UPDATE calendars SET sync_token = NULL, instances_refreshed_at = NULL;
  `,
];

export async function migrate() {
  await q(`CREATE TABLE IF NOT EXISTS schema_migrations (n int PRIMARY KEY, applied_at timestamptz DEFAULT now())`);
  const { rows } = await q<{ n: number }>('SELECT n FROM schema_migrations');
  const done = new Set(rows.map((r) => r.n));
  for (let i = 0; i < migrations.length; i++) {
    if (done.has(i + 1)) continue;
    await tx(async (c) => {
      await c.query(migrations[i]);
      await c.query('INSERT INTO schema_migrations (n) VALUES ($1)', [i + 1]);
    });
  }
}

// Contador global que cambia cada vez que cambian los eventos o la configuración.
// Los dispositivos lo consultan para saber si deben volver a pedir datos.
let cachedVersion: number | null = null;
export async function bumpVersion() {
  const { rows } = await q<{ value: string }>(`UPDATE meta SET value = (value::bigint + 1)::text WHERE key = 'version' RETURNING value`);
  cachedVersion = Number(rows[0].value);
  return cachedVersion;
}
export async function getVersion() {
  if (cachedVersion === null) {
    const { rows } = await q<{ value: string }>(`SELECT value FROM meta WHERE key = 'version'`);
    cachedVersion = Number(rows[0].value);
  }
  return cachedVersion;
}
