// Etapa 2 · Organización familiar: tareas, lista de compras, menú semanal y fechas especiales.
// Todo vive en nuestra base de datos (no en Google). Cada cambio incrementa `org_version`, que los
// dispositivos consultan en /api/status para refrescar solo cuando hace falta.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { bumpOrgVersion, q, tx } from './db.js';
import { requireAuth } from './auth.js';
import { getSettings } from './settings.js';
import { addDays, localDate } from './tz.js';
import { HttpError } from './errors.js';
import { award, unaward } from './routines.js';
import { actorOf, shoppingNews, taskNews } from './notify.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const emoji = z.string().trim().max(16).nullable().optional();

export const CATEGORIES = ['verduleria', 'carniceria', 'lacteos', 'panaderia', 'almacen', 'bebidas', 'congelados', 'limpieza', 'higiene', 'bebe', 'mascotas', 'otros'] as const;
export const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly'] as const;
type Repeat = (typeof REPEATS)[number];

const today = async () => localDate(new Date(), (await getSettings()).timeZone);
const who = (req: FastifyRequest) => req.principal?.name ?? null;

function addMonthsKeepDay(ds: string, n: number) {
  const [y, m, d] = ds.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}
const dow = (ds: string) => new Date(ds + 'T12:00:00Z').getUTCDay(); // 0 = domingo

function stepOnce(ds: string, r: Repeat) {
  switch (r) {
    case 'daily': return addDays(ds, 1);
    case 'weekdays': {
      let n = addDays(ds, 1);
      while (dow(n) === 0 || dow(n) === 6) n = addDays(n, 1);
      return n;
    }
    case 'weekly': return addDays(ds, 7);
    case 'biweekly': return addDays(ds, 14);
    case 'monthly': return addMonthsKeepDay(ds, 1);
    default: return ds;
  }
}

/** Próxima fecha de una tarea repetitiva después de completarla: siempre posterior a hoy. */
export function nextDue(due: string, r: Repeat, todayStr: string) {
  let n = stepOnce(due, r);
  for (let i = 0; i < 1000 && n <= todayStr; i++) n = stepOnce(n, r);
  return n;
}

const taskInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000).default(''),
  icon: emoji,
  memberId: z.number().int().nullable().optional(),
  dueDate: date.nullable().optional(),
  priority: z.number().int().min(0).max(2).default(1),
  repeat: z.enum(REPEATS).default('none'),
  // Etapa 4: estrellas que suma al responsable cuando la completa (0 = ninguna).
  stars: z.number().int().min(0).max(20).default(0),
});

const listInput = z.object({ name: z.string().trim().min(1).max(60), icon: emoji, sort: z.number().int().optional() });
const itemInput = z.object({
  listId: id,
  name: z.string().trim().min(1).max(120),
  qty: z.string().trim().max(40).default(''),
  category: z.enum(CATEGORIES).default('otros'),
  checked: z.boolean().default(false),
});
const SLOTS = ['desayuno', 'almuerzo', 'merienda', 'cena'] as const;
const mealInput = z.object({
  name: z.string().trim().min(1).max(120),
  emoji,
  slots: z.array(z.enum(SLOTS)).max(4).default([]),
  ingredients: z.array(z.string().trim().min(1).max(120)).max(60).default([]),
});
const KINDS = ['birthday', 'anniversary', 'trip', 'vacation', 'holiday', 'event', 'other'] as const;
const specialInput = z.object({
  title: z.string().trim().min(1).max(120),
  kind: z.enum(KINDS).default('other'),
  date,
  endDate: date.nullable().optional(),
  yearly: z.boolean().default(false),
  memberId: z.number().int().nullable().optional(),
  emoji,
  countdown: z.boolean().default(true),
});

const catalogKey = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

async function memberOk(memberId: number | null | undefined) {
  if (memberId == null) return null;
  const { rowCount } = await q('SELECT 1 FROM members WHERE id = $1', [memberId]);
  return rowCount ? memberId : null;
}

const TASK_COLS = `id, title, description, icon, member_id, to_char(due_date,'YYYY-MM-DD') AS due_date, priority, repeat, status, completed_at, updated_at, stars`;

export async function orgRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const changed = async <T>(r: T) => {
    await bumpOrgVersion();
    return r;
  };

  // ---------------- Tareas ----------------
  app.get('/api/tasks', auth, async () => {
    const [tasks, log] = await Promise.all([
      q(`SELECT ${TASK_COLS} FROM tasks ORDER BY status, due_date NULLS LAST, priority DESC, created_at`),
      q(`SELECT id, task_id, title, icon, member_id, to_char(due_date,'YYYY-MM-DD') AS due_date, done_at, done_by, stars FROM task_log ORDER BY done_at DESC LIMIT 200`),
    ]);
    return { tasks: tasks.rows, log: log.rows };
  });

  // Alta o edición (PUT idempotente con el id generado por el cliente).
  app.put('/api/tasks/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const t = taskInput.parse(req.body);
    const memberId = await memberOk(t.memberId);
    // Una tarea repetitiva necesita una fecha de referencia: si no tiene, arranca hoy.
    const due = t.dueDate ?? (t.repeat !== 'none' ? await today() : null);
    const prev = await q('SELECT member_id FROM tasks WHERE id = $1', [p.id]);
    const { rows } = await q(
      `INSERT INTO tasks (id, title, description, icon, member_id, due_date, priority, repeat, stars)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET title=$2, description=$3, icon=$4, member_id=$5, due_date=$6, priority=$7, repeat=$8, stars=$9, updated_at=now()
       RETURNING ${TASK_COLS}`,
      [p.id, t.title, t.description, t.icon ?? null, memberId, due, t.priority, t.repeat, t.stars],
    );
    // Aviso: tarea nueva, o tarea que ahora es de otra persona.
    if (!prev.rowCount || (memberId != null && prev.rows[0].member_id !== memberId)) await taskNews(rows[0], actorOf(req)).catch(() => {});
    return changed(rows[0]);
  });

  app.post('/api/tasks/:id/complete', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    // `due` es la fecha que veía el dispositivo: si un envío sin conexión se repite, no se completa dos veces.
    const b = z.object({ due: date.nullable().optional() }).parse(req.body ?? {});
    const td = await today();
    const r = await tx(async (c) => {
      const { rows } = await c.query(`SELECT ${TASK_COLS} FROM tasks WHERE id = $1 FOR UPDATE`, [p.id]);
      const t = rows[0];
      if (!t) throw new HttpError(404, 'La tarea ya no existe');
      if (t.status === 'done') return t; // reintento de un envío sin conexión: no se duplica
      if (t.repeat !== 'none' && b.due && t.due_date && b.due !== t.due_date) return t;
      const ins = await c.query(`INSERT INTO task_log (task_id, title, icon, member_id, due_date, done_by, stars) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [
        t.id, t.title, t.icon, t.member_id, t.due_date, who(req), t.member_id ? t.stars : 0,
      ]);
      if (t.member_id && t.stars > 0) {
        await award(c, { memberId: t.member_id, delta: t.stars, reason: t.title, icon: t.icon ?? '✅', source: 'task', ref: `task:${ins.rows[0].id}`, day: td, by: who(req) });
      }
      const upd =
        t.repeat !== 'none'
          ? await c.query(`UPDATE tasks SET due_date = $2, completed_at = now(), updated_at = now() WHERE id = $1 RETURNING ${TASK_COLS}`, [
              t.id, nextDue(t.due_date ?? td, t.repeat, td),
            ])
          : await c.query(`UPDATE tasks SET status = 'done', completed_at = now(), updated_at = now() WHERE id = $1 RETURNING ${TASK_COLS}`, [t.id]);
      return upd.rows[0];
    });
    return changed(r);
  });

  // Reabrir: deshace la última vez que se completó (en una repetitiva, vuelve a la fecha anterior).
  app.post('/api/tasks/:id/reopen', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const r = await tx(async (c) => {
      const { rows } = await c.query(`SELECT ${TASK_COLS} FROM tasks WHERE id = $1 FOR UPDATE`, [p.id]);
      const t = rows[0];
      if (!t) throw new HttpError(404, 'La tarea ya no existe');
      if (t.repeat === 'none' && t.status === 'open') return t;
      const last = await c.query(`DELETE FROM task_log WHERE id = (SELECT id FROM task_log WHERE task_id = $1 ORDER BY done_at DESC LIMIT 1) RETURNING id, member_id, to_char(due_date,'YYYY-MM-DD') AS due_date, to_char(done_at AT TIME ZONE $2,'YYYY-MM-DD') AS done_day`, [t.id, (await getSettings()).timeZone]);
      const prevDue = last.rows[0]?.due_date ?? t.due_date;
      const l = last.rows[0];
      if (l?.member_id) await unaward(c, [`task:${l.id}`], l.member_id, l.done_day);
      const upd = await c.query(
        `UPDATE tasks SET status = 'open', completed_at = NULL, due_date = CASE WHEN repeat <> 'none' THEN $2::date ELSE due_date END, updated_at = now()
          WHERE id = $1 RETURNING ${TASK_COLS}`,
        [t.id, prevDue],
      );
      return upd.rows[0];
    });
    return changed(r);
  });

  app.delete('/api/tasks/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    await q('DELETE FROM tasks WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });

  // ---------------- Compras ----------------
  app.get('/api/shopping', auth, async () => {
    const [lists, items, catalog] = await Promise.all([
      q('SELECT id, name, icon, sort FROM shopping_lists ORDER BY sort, created_at'),
      q('SELECT id, list_id, name, qty, category, checked, checked_at, created_at FROM shopping_items ORDER BY created_at'),
      q('SELECT key, name, category, uses FROM shopping_catalog ORDER BY uses DESC, last_used DESC LIMIT 150'),
    ]);
    return { lists: lists.rows, items: items.rows, catalog: catalog.rows };
  });

  app.put('/api/shopping/lists/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const b = listInput.parse(req.body);
    const { rows } = await q(
      `INSERT INTO shopping_lists (id, name, icon, sort) VALUES ($1,$2,$3, COALESCE($4, (SELECT COALESCE(max(sort),0)+1 FROM shopping_lists)))
       ON CONFLICT (id) DO UPDATE SET name=$2, icon=$3, sort=COALESCE($4, shopping_lists.sort) RETURNING id, name, icon, sort`,
      [p.id, b.name, b.icon ?? null, b.sort ?? null],
    );
    return changed(rows[0]);
  });
  app.delete('/api/shopping/lists/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const { rows } = await q('SELECT count(*)::int AS n FROM shopping_lists');
    if (rows[0].n <= 1) throw new HttpError(400, 'Tiene que quedar al menos una lista');
    await q('DELETE FROM shopping_lists WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });

  app.put('/api/shopping/items/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const b = itemInput.parse(req.body);
    const r = await tx(async (c) => {
      const list = await c.query('SELECT 1 FROM shopping_lists WHERE id = $1', [b.listId]);
      if (!list.rowCount) throw new HttpError(404, 'La lista ya no existe');
      const { rows } = await c.query(
        `INSERT INTO shopping_items (id, list_id, name, qty, category, checked, checked_at) VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $6 THEN now() END)
         ON CONFLICT (id) DO UPDATE SET list_id=$2, name=$3, qty=$4, category=$5,
           checked_at = CASE WHEN $6 AND NOT shopping_items.checked THEN now() WHEN $6 THEN shopping_items.checked_at END,
           checked=$6, updated_at=now()
         RETURNING id, list_id, name, qty, category, checked, checked_at, created_at, (xmax = 0) AS inserted`,
        [p.id, b.listId, b.name, b.qty, b.category, b.checked],
      );
      // Cada producto agregado alimenta la lista de "habituales" (y recuerda su categoría).
      const key = catalogKey(b.name);
      if (rows[0].inserted) {
        await c.query(
          `INSERT INTO shopping_catalog (key, name, category) VALUES ($1,$2,$3)
           ON CONFLICT (key) DO UPDATE SET uses = shopping_catalog.uses + 1, last_used = now(), name = $2, category = $3`,
          [key, b.name, b.category],
        );
      } else {
        await c.query(`UPDATE shopping_catalog SET category = $2 WHERE key = $1`, [key, b.category]);
      }
      const { inserted, ...item } = rows[0];
      return { item, inserted: Boolean(inserted) };
    });
    if (r.inserted && !b.checked) {
      const l = await q('SELECT name, icon FROM shopping_lists WHERE id = $1', [b.listId]);
      shoppingNews({ id: p.id, name: b.name, qty: b.qty, listId: b.listId, listName: l.rows[0]?.name ?? 'Compras', listIcon: l.rows[0]?.icon ?? null }, actorOf(req));
    }
    return changed(r.item);
  });
  app.delete('/api/shopping/items/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    await q('DELETE FROM shopping_items WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });
  app.post('/api/shopping/lists/:id/clear-checked', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const { rowCount } = await q('DELETE FROM shopping_items WHERE list_id = $1 AND checked', [p.id]);
    return changed({ ok: true, removed: rowCount });
  });
  app.delete('/api/shopping/catalog/:key', auth, async (req) => {
    const p = z.object({ key: z.string().min(1).max(200) }).parse(req.params);
    await q('DELETE FROM shopping_catalog WHERE key = $1', [p.key]);
    return changed({ ok: true });
  });

  // ---------------- Menú semanal ----------------
  app.get('/api/meals', auth, async (req) => {
    const b = z.object({ start: date, end: date }).parse(req.query);
    const [plan, saved] = await Promise.all([
      q(`SELECT to_char(day,'YYYY-MM-DD') AS day, slot, text, meal_id FROM meal_plan WHERE day >= $1 AND day < $2`, [b.start, b.end]),
      q('SELECT id, name, emoji, slots, ingredients, uses FROM saved_meals ORDER BY uses DESC, name'),
    ]);
    return { plan: plan.rows, saved: saved.rows };
  });

  app.put('/api/meals/plan', auth, async (req) => {
    const b = z
      .object({ day: date, slot: z.enum(SLOTS), text: z.string().trim().max(200), mealId: id.nullable().optional() })
      .parse(req.body);
    if (!b.text) {
      await q('DELETE FROM meal_plan WHERE day = $1 AND slot = $2', [b.day, b.slot]);
      return changed({ ok: true });
    }
    await tx(async (c) => {
      const prev = await c.query('SELECT meal_id FROM meal_plan WHERE day = $1 AND slot = $2', [b.day, b.slot]);
      await c.query(
        `INSERT INTO meal_plan (day, slot, text, meal_id) VALUES ($1,$2,$3,$4)
         ON CONFLICT (day, slot) DO UPDATE SET text=$3, meal_id=$4, updated_at=now()`,
        [b.day, b.slot, b.text, b.mealId ?? null],
      );
      if (b.mealId && prev.rows[0]?.meal_id !== b.mealId) await c.query('UPDATE saved_meals SET uses = uses + 1 WHERE id = $1', [b.mealId]);
    });
    return changed({ ok: true });
  });

  app.put('/api/meals/saved/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const b = mealInput.parse(req.body);
    const { rows } = await q(
      `INSERT INTO saved_meals (id, name, emoji, slots, ingredients) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id) DO UPDATE SET name=$2, emoji=$3, slots=$4, ingredients=$5 RETURNING id, name, emoji, slots, ingredients, uses`,
      [p.id, b.name, b.emoji ?? null, b.slots, b.ingredients],
    );
    return changed(rows[0]);
  });
  app.delete('/api/meals/saved/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    await q('DELETE FROM saved_meals WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });

  // ---------------- Fechas especiales y cuentas regresivas ----------------
  app.get('/api/special', auth, async () => {
    const td = await today();
    const [items, holidays] = await Promise.all([
      q(`SELECT id, title, kind, to_char(date,'YYYY-MM-DD') AS date, to_char(end_date,'YYYY-MM-DD') AS end_date, yearly, member_id, emoji, countdown
           FROM special_dates ORDER BY date`),
      // Feriados: de los calendarios de feriados de Google que estén habilitados.
      q(
        `SELECT DISTINCT ON (e.start_date) e.summary AS title, to_char(e.start_date,'YYYY-MM-DD') AS date
           FROM events e JOIN calendars c ON c.id = e.calendar_id
          WHERE c.enabled AND NOT c.removed AND c.google_id LIKE '%#holiday@group.v.calendar.google.com'
            AND e.all_day AND NOT e.is_master AND e.start_date >= $1 AND e.start_date < $2
          ORDER BY e.start_date, e.summary LIMIT 8`,
        [td, addDays(td, 200)],
      ),
    ]);
    return { items: items.rows, holidays: holidays.rows };
  });

  app.put('/api/special/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const b = specialInput.parse(req.body);
    if (b.endDate && b.endDate < b.date) throw new HttpError(400, 'La fecha de fin es anterior a la de inicio');
    const memberId = await memberOk(b.memberId);
    const { rows } = await q(
      `INSERT INTO special_dates (id, title, kind, date, end_date, yearly, member_id, emoji, countdown) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET title=$2, kind=$3, date=$4, end_date=$5, yearly=$6, member_id=$7, emoji=$8, countdown=$9
       RETURNING id, title, kind, to_char(date,'YYYY-MM-DD') AS date, to_char(end_date,'YYYY-MM-DD') AS end_date, yearly, member_id, emoji, countdown`,
      [p.id, b.title, b.kind, b.date, b.endDate ?? null, b.yearly, memberId, b.emoji ?? null, b.countdown],
    );
    return changed(rows[0]);
  });
  app.delete('/api/special/:id', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    await q('DELETE FROM special_dates WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });
}

/** Datos propios para el respaldo descargable. */
export async function exportOrg() {
  const [tasks, taskLog, lists, items, catalog, plan, meals, special] = await Promise.all([
    q('SELECT * FROM tasks'),
    q('SELECT * FROM task_log ORDER BY done_at DESC LIMIT 2000'),
    q('SELECT * FROM shopping_lists'),
    q('SELECT * FROM shopping_items'),
    q('SELECT * FROM shopping_catalog'),
    q(`SELECT * FROM meal_plan WHERE day >= now() - interval '120 days'`),
    q('SELECT * FROM saved_meals'),
    q('SELECT * FROM special_dates'),
  ]);
  return {
    tasks: tasks.rows, taskLog: taskLog.rows, shoppingLists: lists.rows, shoppingItems: items.rows, shoppingCatalog: catalog.rows,
    mealPlan: plan.rows, savedMeals: meals.rows, specialDates: special.rows,
  };
}
