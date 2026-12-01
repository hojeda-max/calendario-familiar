// Etapa 4 · Automatizaciones que corren en el servidor (gratis, sin servicios externos).
// - Lista del súper desde el menú: el día y la hora elegidos, agrega los ingredientes de las comidas
//   planificadas para la semana siguiente a la primera lista de compras (sin duplicar lo pendiente).
// - Cumpleaños: X días antes de un cumpleaños, crea la tarea "Regalo para …".
// Cada ejecución queda anotada en `meta`, así un reinicio del servidor no la repite.
import { bumpOrgVersion, q, tx } from './db.js';
import { getSettings } from './settings.js';
import { addDays, localDate } from './tz.js';
import { weekStart } from './routines.js';
import { shoppingNews, taskNews } from './notify.js';

const ASISTENTE = { userId: null, name: 'Asistente' };

const catalogKey = (name: string) =>
  name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

async function once(key: string, fn: () => Promise<boolean>) {
  const { rowCount } = await q('SELECT 1 FROM meta WHERE key = $1', [key]);
  if (rowCount) return false;
  const changed = await fn();
  await q(`INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`, [key, new Date().toISOString()]);
  return changed;
}

/** Agrega a la primera lista los ingredientes del menú de la semana que empieza en `start`. Devuelve cuántos agregó. */
export async function shoppingFromMenu(start: string) {
  return tx(async (c) => {
    const list = await c.query('SELECT id, name, icon FROM shopping_lists ORDER BY sort, created_at LIMIT 1');
    if (!list.rowCount) return 0;
    const listId = list.rows[0].id;
    const ing = await c.query<{ ingredients: string[] }>(
      `SELECT m.ingredients FROM meal_plan p JOIN saved_meals m ON m.id = p.meal_id WHERE p.day >= $1 AND p.day < $2`,
      [start, addDays(start, 7)],
    );
    const pending = await c.query<{ name: string }>('SELECT name FROM shopping_items WHERE list_id = $1 AND NOT checked', [listId]);
    const have = new Set(pending.rows.map((r) => catalogKey(r.name)));
    let added = 0;
    for (const name of ing.rows.flatMap((r) => r.ingredients)) {
      const key = catalogKey(name);
      if (!key || have.has(key)) continue;
      have.add(key);
      const cat = await c.query<{ category: string }>('SELECT category FROM shopping_catalog WHERE key = $1', [key]);
      const itemId = `auto-${start}-${added}-${Math.random().toString(36).slice(2, 8)}`;
      await c.query(`INSERT INTO shopping_items (id, list_id, name, category) VALUES ($1,$2,$3,$4)`, [itemId, listId, name, cat.rows[0]?.category ?? 'otros']);
      shoppingNews({ id: itemId, name, qty: '', listId, listName: list.rows[0].name, listIcon: list.rows[0].icon }, ASISTENTE);
      added++;
    }
    return added;
  });
}

/** Próxima fecha de un cumpleaños (anual) a partir de hoy. */
function nextYearly(date: string, today: string) {
  const y = Number(today.slice(0, 4));
  const md = date.slice(5);
  const fix = (yy: number) => (md === '02-29' && !(yy % 4 === 0 && (yy % 100 !== 0 || yy % 400 === 0)) ? `${yy}-02-28` : `${yy}-${md}`);
  const thisYear = fix(y);
  return thisYear >= today ? thisYear : fix(y + 1);
}

export async function birthdayTasks(today: string, daysBefore: number) {
  const { rows } = await q<{ id: string; title: string; date: string; member_id: number | null }>(
    `SELECT id, title, to_char(date,'YYYY-MM-DD') AS date, member_id FROM special_dates WHERE kind = 'birthday'`,
  );
  let created = 0;
  for (const b of rows) {
    const next = nextYearly(b.date, today);
    if (next > addDays(today, daysBefore)) continue;
    const did = await once(`auto:bday:${b.id}:${next.slice(0, 4)}`, async () => {
      const title = /^cumple/i.test(b.title) ? `Regalo: ${b.title}` : `Regalo para ${b.title}`;
      const due = next > today ? addDays(next, -1) : today;
      const taskId = `bday-${b.id}-${next.slice(0, 4)}`.slice(0, 64);
      const ins = await q(
        `INSERT INTO tasks (id, title, description, icon, member_id, due_date, priority) VALUES ($1,$2,$3,'🎁',NULL,$4,2) ON CONFLICT (id) DO NOTHING`,
        [taskId, title, 'Creada automáticamente por el asistente.', due],
      );
      if (ins.rowCount) await taskNews({ id: taskId, title, icon: '🎁', member_id: null, due_date: due }, ASISTENTE).catch(() => {});
      return true;
    });
    if (did) created++;
  }
  return created;
}

export async function runAutomations(now = new Date()) {
  const s = await getSettings();
  const a = s.automations;
  const today = localDate(now, s.timeZone);
  const hm = now.toLocaleTimeString('en-GB', { timeZone: s.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const isoDow = ((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1;
  let changed = false;
  if (a.shoppingFromMenu && isoDow === a.shoppingDay && hm >= a.shoppingTime) {
    const next = addDays(weekStart(today), 7);
    changed = (await once(`auto:shopping:${next}`, async () => (await shoppingFromMenu(next)) > 0)) || changed;
  }
  if (a.birthdayTasks && hm >= '08:00') changed = (await birthdayTasks(today, a.birthdayDays)) > 0 || changed;
  if (changed) await bumpOrgVersion();
  return changed;
}

let timer: NodeJS.Timeout | null = null;
export function startAutomations() {
  if (timer) return;
  const tick = () => runAutomations().catch((e) => console.warn('Automatizaciones:', e?.message ?? e));
  setTimeout(tick, 15_000);
  timer = setInterval(tick, 60_000);
  timer.unref();
}
