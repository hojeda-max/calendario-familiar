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
  // 3: etapa 2 (tareas, compras, menú semanal y fechas especiales). Los ids los genera el cliente
  // (UUID) para poder crear elementos sin conexión y reenviarlos sin duplicar.
  `
  CREATE TABLE tasks (
    id text PRIMARY KEY,
    title text NOT NULL,
    description text NOT NULL DEFAULT '',
    icon text,
    member_id int REFERENCES members(id) ON DELETE SET NULL,
    due_date date,
    priority smallint NOT NULL DEFAULT 1,
    repeat text NOT NULL DEFAULT 'none',
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
    completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE task_log (
    id bigserial PRIMARY KEY,
    task_id text REFERENCES tasks(id) ON DELETE SET NULL,
    title text NOT NULL,
    icon text,
    member_id int REFERENCES members(id) ON DELETE SET NULL,
    due_date date,
    done_at timestamptz NOT NULL DEFAULT now(),
    done_by text
  );
  CREATE INDEX task_log_recent ON task_log (done_at DESC);
  CREATE TABLE shopping_lists (
    id text PRIMARY KEY,
    name text NOT NULL,
    icon text,
    sort int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE shopping_items (
    id text PRIMARY KEY,
    list_id text NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
    name text NOT NULL,
    qty text NOT NULL DEFAULT '',
    category text NOT NULL DEFAULT 'otros',
    checked boolean NOT NULL DEFAULT false,
    checked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX shopping_items_list ON shopping_items (list_id);
  -- Productos habituales: se aprenden solos al agregar productos.
  CREATE TABLE shopping_catalog (
    key text PRIMARY KEY,
    name text NOT NULL,
    category text NOT NULL,
    uses int NOT NULL DEFAULT 1,
    last_used timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE meal_plan (
    day date NOT NULL,
    slot text NOT NULL CHECK (slot IN ('desayuno','almuerzo','merienda','cena')),
    text text NOT NULL,
    meal_id text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (day, slot)
  );
  CREATE TABLE saved_meals (
    id text PRIMARY KEY,
    name text NOT NULL,
    emoji text,
    slots text[] NOT NULL DEFAULT '{}',
    ingredients text[] NOT NULL DEFAULT '{}',
    uses int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE special_dates (
    id text PRIMARY KEY,
    title text NOT NULL,
    kind text NOT NULL DEFAULT 'other',
    date date NOT NULL,
    end_date date,
    yearly boolean NOT NULL DEFAULT false,
    member_id int REFERENCES members(id) ON DELETE SET NULL,
    emoji text,
    countdown boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  INSERT INTO shopping_lists (id, name, icon, sort) VALUES ('super', 'Supermercado', '🛒', 1);
  INSERT INTO meta VALUES ('org_version', '1');
  `,
  // 4: etapa 3 (marco de fotos y administración de dispositivos).
  `
  CREATE TABLE photo_albums (
    id text PRIMARY KEY,
    name text NOT NULL,
    sort int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE photos (
    id text PRIMARY KEY,
    album_id text REFERENCES photo_albums(id) ON DELETE SET NULL,
    width int NOT NULL,
    height int NOT NULL,
    bytes int NOT NULL DEFAULT 0,
    caption text NOT NULL DEFAULT '',
    in_frame boolean NOT NULL DEFAULT true,
    taken_at timestamptz,
    uploaded_by text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX photos_recent ON photos (created_at DESC);
  -- Solo se usa si no hay un bucket configurado (desarrollo y pruebas).
  CREATE TABLE photo_blobs (key text PRIMARY KEY, data bytea NOT NULL, content_type text NOT NULL);
  -- Perfil de pantalla de cada dispositivo (editable a distancia), su último estado y una orden pendiente.
  ALTER TABLE sessions ADD COLUMN display jsonb;
  ALTER TABLE sessions ADD COLUMN display_rev int NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN status jsonb;
  ALTER TABLE sessions ADD COLUMN status_at timestamptz;
  ALTER TABLE sessions ADD COLUMN command jsonb;
  INSERT INTO meta VALUES ('photo_version', '1');
  `,
  // 5: etapa 4 (rutinas, estrellas, recompensas y automatizaciones).
  `
  CREATE TABLE routines (
    id text PRIMARY KEY,
    member_id int REFERENCES members(id) ON DELETE CASCADE,
    title text NOT NULL,
    icon text,
    period text NOT NULL DEFAULT 'morning' CHECK (period IN ('morning','afternoon','night','any')),
    days smallint[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
    bonus smallint NOT NULL DEFAULT 1,
    sort int NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE routine_steps (
    id text PRIMARY KEY,
    routine_id text NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
    title text NOT NULL,
    icon text,
    stars smallint NOT NULL DEFAULT 1,
    sort int NOT NULL DEFAULT 0
  );
  CREATE INDEX routine_steps_routine ON routine_steps (routine_id, sort);
  CREATE TABLE routine_checks (
    step_id text NOT NULL REFERENCES routine_steps(id) ON DELETE CASCADE,
    day date NOT NULL,
    routine_id text NOT NULL,
    done_at timestamptz NOT NULL DEFAULT now(),
    done_by text,
    PRIMARY KEY (step_id, day)
  );
  CREATE INDEX routine_checks_day ON routine_checks (day);
  -- Movimientos de estrellas: ganadas (pasos, rutinas, tareas, objetivo semanal, a mano) y canjeadas.
  -- "ref" identifica el origen para no duplicar (reintentos sin conexión) y poder deshacer.
  CREATE TABLE star_log (
    id bigserial PRIMARY KEY,
    member_id int NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    delta int NOT NULL,
    reason text NOT NULL,
    icon text,
    source text NOT NULL,
    ref text UNIQUE,
    day date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    created_by text
  );
  CREATE INDEX star_log_member ON star_log (member_id, created_at DESC);
  CREATE TABLE rewards (
    id text PRIMARY KEY,
    member_id int REFERENCES members(id) ON DELETE CASCADE,
    title text NOT NULL,
    icon text,
    cost int NOT NULL CHECK (cost > 0),
    sort int NOT NULL DEFAULT 0,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE tasks ADD COLUMN stars smallint NOT NULL DEFAULT 0;
  ALTER TABLE task_log ADD COLUMN stars smallint NOT NULL DEFAULT 0;
  `,
  // 6: notificaciones al celular (Web Push). Una suscripción por dispositivo (sesión) y preferencias por persona.
  `
  CREATE TABLE push_subscriptions (
    endpoint text PRIMARY KEY,
    session_id int NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    p256dh text NOT NULL,
    auth text NOT NULL,
    device text,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_ok_at timestamptz,
    failures int NOT NULL DEFAULT 0,
    last_error text
  );
  CREATE INDEX push_subscriptions_user ON push_subscriptions (user_id);
  ALTER TABLE users ADD COLUMN notify jsonb;
  ALTER TABLE users ADD COLUMN member_id int REFERENCES members(id) ON DELETE SET NULL;
  -- Avisos programados ya enviados (recordatorios, cumpleaños), para no repetirlos.
  CREATE TABLE notify_sent (key text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());
  `,
  // 7: PIN opcional de cada dispositivo (pantalla de bloqueo).
  `
  ALTER TABLE sessions ADD COLUMN pin_hash text;
  ALTER TABLE sessions ADD COLUMN lock jsonb;
  ALTER TABLE sessions ADD COLUMN lock_rev int NOT NULL DEFAULT 0;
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
// Contador aparte para tareas, compras, menú y fechas: un cambio en la lista de compras no obliga
// a los dispositivos a volver a pedir los eventos del calendario.
let cachedOrgVersion: number | null = null;
export async function bumpOrgVersion() {
  const { rows } = await q<{ value: string }>(`UPDATE meta SET value = (value::bigint + 1)::text WHERE key = 'org_version' RETURNING value`);
  cachedOrgVersion = Number(rows[0].value);
  return cachedOrgVersion;
}
let cachedPhotoVersion: number | null = null;
export async function bumpPhotoVersion() {
  const { rows } = await q<{ value: string }>(`UPDATE meta SET value = (value::bigint + 1)::text WHERE key = 'photo_version' RETURNING value`);
  cachedPhotoVersion = Number(rows[0].value);
  return cachedPhotoVersion;
}
export async function getPhotoVersion() {
  if (cachedPhotoVersion === null) {
    const { rows } = await q<{ value: string }>(`SELECT value FROM meta WHERE key = 'photo_version'`);
    cachedPhotoVersion = Number(rows[0]?.value ?? 0);
  }
  return cachedPhotoVersion;
}
export async function getOrgVersion() {
  if (cachedOrgVersion === null) {
    const { rows } = await q<{ value: string }>(`SELECT value FROM meta WHERE key = 'org_version'`);
    cachedOrgVersion = Number(rows[0]?.value ?? 0);
  }
  return cachedOrgVersion;
}
export async function getVersion() {
  if (cachedVersion === null) {
    const { rows } = await q<{ value: string }>(`SELECT value FROM meta WHERE key = 'version'`);
    cachedVersion = Number(rows[0].value);
  }
  return cachedVersion;
}
