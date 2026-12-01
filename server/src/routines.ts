// Etapa 4 · Rutinas infantiles, estrellas y recompensas.
// Las rutinas son listas de pasos con ícono (pensadas para usarse sin saber leer). Cada paso marcado suma
// estrellas; completar toda la rutina suma un bonus; el objetivo semanal suma otro. Las estrellas se canjean
// por recompensas. Todo queda en `star_log` con una referencia única: un reintento sin conexión no duplica y
// desmarcar un paso devuelve exactamente lo que había sumado.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';
import { bumpOrgVersion, q, tx } from './db.js';
import { requireAuth } from './auth.js';
import { getSettings } from './settings.js';
import { addDays, localDate } from './tz.js';
import { HttpError } from './errors.js';
import { actorOf, rewardNews, routineNews } from './notify.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{3,64}$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const emoji = z.string().trim().max(16).nullable().optional();
export const PERIODS = ['morning', 'afternoon', 'night', 'any'] as const;

const today = async () => localDate(new Date(), (await getSettings()).timeZone);
const who = (req: FastifyRequest) => req.principal?.name ?? null;
/** Lunes de la semana de `ds` (las semanas empiezan el lunes). */
export const weekStart = (ds: string) => addDays(ds, -((new Date(ds + 'T12:00:00Z').getUTCDay() + 6) % 7));

const stepInput = z.object({ id, title: z.string().trim().min(1).max(60), icon: emoji, stars: z.number().int().min(0).max(10).default(1) });
const routineInput = z.object({
  memberId: z.number().int(),
  title: z.string().trim().min(1).max(60),
  icon: emoji,
  period: z.enum(PERIODS).default('morning'),
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7).default([1, 2, 3, 4, 5, 6, 7]),
  bonus: z.number().int().min(0).max(20).default(1),
  active: z.boolean().default(true),
  sort: z.number().int().optional(),
  steps: z.array(stepInput).max(30).default([]),
});
const rewardInput = z.object({
  memberId: z.number().int().nullable().optional(),
  title: z.string().trim().min(1).max(80),
  icon: emoji,
  cost: z.number().int().min(1).max(10000),
  active: z.boolean().default(true),
  sort: z.number().int().optional(),
});

type Db = pg.PoolClient;
interface Award {
  memberId: number;
  delta: number;
  reason: string;
  icon?: string | null;
  source: 'step' | 'routine' | 'task' | 'goal' | 'manual' | 'reward';
  ref: string;
  day: string;
  by: string | null;
}

/** Suma (o resta) estrellas una sola vez por referencia. Devuelve true si se registró. */
export async function award(c: Db, a: Award) {
  const r = await c.query(
    `INSERT INTO star_log (member_id, delta, reason, icon, source, ref, day, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (ref) DO NOTHING`,
    [a.memberId, a.delta, a.reason, a.icon ?? null, a.source, a.ref, a.day, a.by],
  );
  if (a.delta > 0 && a.source !== 'goal') await checkWeeklyGoal(c, a.memberId, a.day);
  return (r.rowCount ?? 0) > 0;
}

/** Quita lo registrado con estas referencias (al desmarcar un paso o reabrir una tarea). */
export async function unaward(c: Db, refs: string[], memberId: number, day: string) {
  if (!refs.length) return;
  await c.query('DELETE FROM star_log WHERE ref = ANY($1)', [refs]);
  await checkWeeklyGoal(c, memberId, day);
}

/** Premio por llegar al objetivo semanal: se da una vez por semana y se quita si se deshace lo ganado. */
export async function checkWeeklyGoal(c: Db, memberId: number, day: string) {
  const s = await getSettings();
  const goal = s.stars.weeklyGoals[String(memberId)] ?? 0;
  const ws = weekStart(day);
  const ref = `goal:${memberId}:${ws}`;
  if (!goal || !s.stars.goalBonus) return;
  const { rows } = await c.query(
    `SELECT COALESCE(sum(delta),0)::int AS n FROM star_log WHERE member_id = $1 AND delta > 0 AND source <> 'goal' AND day >= $2 AND day < $3`,
    [memberId, ws, addDays(ws, 7)],
  );
  if (rows[0].n >= goal) {
    await c.query(
      `INSERT INTO star_log (member_id, delta, reason, icon, source, ref, day) VALUES ($1,$2,'¡Objetivo de la semana!','🏆','goal',$3,$4) ON CONFLICT (ref) DO NOTHING`,
      [memberId, s.stars.goalBonus, ref, day],
    );
  } else {
    await c.query('DELETE FROM star_log WHERE ref = $1', [ref]);
  }
}

const ROUTINE_COLS = `id, member_id, title, icon, period, days, bonus, sort, active`;

export async function routineRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };
  const changed = async <T>(r: T) => {
    await bumpOrgVersion();
    return r;
  };
  const notDevice = (req: FastifyRequest) => {
    if (req.principal?.role === 'device') throw new HttpError(403, 'Esto se hace desde el celular o la computadora de un adulto');
  };

  app.get('/api/routines', auth, async () => {
    const td = await today();
    const ws = weekStart(td);
    const [routines, steps, checks, balances, log, rewards] = await Promise.all([
      q(`SELECT ${ROUTINE_COLS} FROM routines ORDER BY sort, created_at`),
      q('SELECT id, routine_id, title, icon, stars, sort FROM routine_steps ORDER BY routine_id, sort'),
      q(`SELECT step_id, routine_id, to_char(day,'YYYY-MM-DD') AS day, done_at, done_by FROM routine_checks WHERE day >= $1`, [addDays(td, -13)]),
      q(
        `SELECT member_id, COALESCE(sum(delta),0)::int AS balance,
                COALESCE(sum(delta) FILTER (WHERE delta > 0 AND source <> 'goal' AND day >= $1),0)::int AS week
           FROM star_log GROUP BY member_id`,
        [ws],
      ),
      q(`SELECT id, member_id, delta, reason, icon, source, to_char(day,'YYYY-MM-DD') AS day, created_at, created_by FROM star_log ORDER BY created_at DESC, id DESC LIMIT 150`),
      q('SELECT id, member_id, title, icon, cost, sort, active FROM rewards ORDER BY sort, cost, created_at'),
    ]);
    return { today: td, routines: routines.rows, steps: steps.rows, checks: checks.rows, stars: balances.rows, log: log.rows, rewards: rewards.rows };
  });

  // Alta o edición de una rutina con todos sus pasos (en el orden recibido).
  app.put('/api/routines/:id', auth, async (req) => {
    notDevice(req);
    const p = z.object({ id }).parse(req.params);
    const b = routineInput.parse(req.body);
    const r = await tx(async (c) => {
      const m = await c.query('SELECT 1 FROM members WHERE id = $1', [b.memberId]);
      if (!m.rowCount) throw new HttpError(400, 'El integrante ya no existe');
      const other = await c.query('SELECT 1 FROM routine_steps WHERE id = ANY($1) AND routine_id <> $2', [b.steps.map((s) => s.id), p.id]);
      if (other.rowCount) throw new HttpError(400, 'Un paso pertenece a otra rutina');
      const days = [...new Set(b.days)].sort();
      const { rows } = await c.query(
        `INSERT INTO routines (id, member_id, title, icon, period, days, bonus, active, sort)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, COALESCE($9, (SELECT COALESCE(max(sort),0)+1 FROM routines)))
         ON CONFLICT (id) DO UPDATE SET member_id=$2, title=$3, icon=$4, period=$5, days=$6, bonus=$7, active=$8, sort=COALESCE($9, routines.sort)
         RETURNING ${ROUTINE_COLS}`,
        [p.id, b.memberId, b.title, b.icon ?? null, b.period, days, b.bonus, b.active, b.sort ?? null],
      );
      await c.query('DELETE FROM routine_steps WHERE routine_id = $1 AND NOT (id = ANY($2))', [p.id, b.steps.map((s) => s.id)]);
      for (const [i, s] of b.steps.entries()) {
        await c.query(
          `INSERT INTO routine_steps (id, routine_id, title, icon, stars, sort) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (id) DO UPDATE SET title=$3, icon=$4, stars=$5, sort=$6`,
          [s.id, p.id, s.title, s.icon ?? null, s.stars, i],
        );
      }
      return rows[0];
    });
    return changed(r);
  });

  app.delete('/api/routines/:id', auth, async (req) => {
    notDevice(req);
    const p = z.object({ id }).parse(req.params);
    await q('DELETE FROM routines WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });

  // Marcar o desmarcar un paso de un día (hoy o hasta una semana atrás).
  app.post('/api/routines/check', auth, async (req) => {
    const b = z.object({ stepId: id, day: date, done: z.boolean() }).parse(req.body);
    const td = await today();
    if (b.day > td || b.day < addDays(td, -7)) throw new HttpError(400, 'Solo se pueden marcar pasos de esta semana');
    const r = await tx(async (c) => {
      const { rows } = await c.query(
        `SELECT s.id, s.title, s.icon, s.stars, r.id AS routine_id, r.title AS routine_title, r.icon AS routine_icon, r.member_id, r.bonus
           FROM routine_steps s JOIN routines r ON r.id = s.routine_id WHERE s.id = $1 FOR UPDATE OF r`,
        [b.stepId],
      );
      const s = rows[0];
      if (!s) throw new HttpError(404, 'Ese paso ya no existe');
      const stepRef = `step:${s.id}:${b.day}`;
      const routineRef = `routine:${s.routine_id}:${b.day}`;
      if (b.done) {
        const ins = await c.query(
          `INSERT INTO routine_checks (step_id, day, routine_id, done_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [s.id, b.day, s.routine_id, who(req)],
        );
        if (ins.rowCount && s.member_id && s.stars > 0) {
          await award(c, { memberId: s.member_id, delta: s.stars, reason: s.title, icon: s.icon, source: 'step', ref: stepRef, day: b.day, by: who(req) });
        }
        const left = await c.query(
          `SELECT count(*)::int AS n FROM routine_steps st WHERE st.routine_id = $1
             AND NOT EXISTS (SELECT 1 FROM routine_checks ch WHERE ch.step_id = st.id AND ch.day = $2)`,
          [s.routine_id, b.day],
        );
        const complete = left.rows[0].n === 0;
        if (complete && s.member_id && s.bonus > 0) {
          await award(c, { memberId: s.member_id, delta: s.bonus, reason: `Rutina completa: ${s.routine_title}`, icon: s.routine_icon ?? '🎉', source: 'routine', ref: routineRef, day: b.day, by: who(req) });
        }
        // Aviso a los adultos: solo cuando este paso fue el último que faltaba (no en reintentos).
        let news = null;
        if (complete && ins.rowCount) {
          const bal = s.member_id ? await c.query('SELECT COALESCE(sum(delta),0)::int AS n FROM star_log WHERE member_id = $1', [s.member_id]) : null;
          news = { routineId: s.routine_id, title: s.routine_title, icon: s.routine_icon, memberId: s.member_id, day: b.day, stars: bal?.rows[0].n ?? 0 };
        }
        return { ok: true, complete, news };
      }
      await c.query('DELETE FROM routine_checks WHERE step_id = $1 AND day = $2', [s.id, b.day]);
      if (s.member_id) await unaward(c, [stepRef, routineRef], s.member_id, b.day);
      return { ok: true, complete: false, news: null };
    });
    const { news, ...out } = r;
    if (news) await routineNews(news, actorOf(req)).catch(() => {});
    return changed(out);
  });

  // ---------------- Recompensas ----------------
  app.put('/api/rewards/:id', auth, async (req) => {
    notDevice(req);
    const p = z.object({ id }).parse(req.params);
    const b = rewardInput.parse(req.body);
    const { rows } = await q(
      `INSERT INTO rewards (id, member_id, title, icon, cost, active, sort)
       VALUES ($1,$2,$3,$4,$5,$6, COALESCE($7, (SELECT COALESCE(max(sort),0)+1 FROM rewards)))
       ON CONFLICT (id) DO UPDATE SET member_id=$2, title=$3, icon=$4, cost=$5, active=$6, sort=COALESCE($7, rewards.sort)
       RETURNING id, member_id, title, icon, cost, sort, active`,
      [p.id, b.memberId ?? null, b.title, b.icon ?? null, b.cost, b.active, b.sort ?? null],
    );
    return changed(rows[0]);
  });
  app.delete('/api/rewards/:id', auth, async (req) => {
    notDevice(req);
    const p = z.object({ id }).parse(req.params);
    await q('DELETE FROM rewards WHERE id = $1', [p.id]);
    return changed({ ok: true });
  });

  // Canjear: descuenta las estrellas si alcanzan. `ref` lo genera el dispositivo (reintentos sin duplicar).
  app.post('/api/rewards/:id/redeem', auth, async (req) => {
    const p = z.object({ id }).parse(req.params);
    const b = z.object({ memberId: z.number().int(), ref: id }).parse(req.body);
    const td = await today();
    const r = await tx(async (c) => {
      const { rows } = await c.query('SELECT id, member_id, title, icon, cost, active FROM rewards WHERE id = $1', [p.id]);
      const rw = rows[0];
      if (!rw || !rw.active) throw new HttpError(404, 'Esa recompensa ya no está disponible');
      if (rw.member_id != null && rw.member_id !== b.memberId) throw new HttpError(400, 'Esa recompensa es de otro integrante');
      // Bloquea al integrante para que dos canjes simultáneos no dejen el saldo negativo.
      const m = await c.query('SELECT id FROM members WHERE id = $1 FOR UPDATE', [b.memberId]);
      if (!m.rowCount) throw new HttpError(400, 'El integrante ya no existe');
      const dup = await c.query('SELECT 1 FROM star_log WHERE ref = $1', [`redeem:${b.ref}`]);
      if (dup.rowCount) return { ok: true };
      const bal = await c.query('SELECT COALESCE(sum(delta),0)::int AS n FROM star_log WHERE member_id = $1', [b.memberId]);
      if (bal.rows[0].n < rw.cost) throw new HttpError(400, `Faltan ${rw.cost - bal.rows[0].n} estrellas`);
      await award(c, { memberId: b.memberId, delta: -rw.cost, reason: rw.title, icon: rw.icon, source: 'reward', ref: `redeem:${b.ref}`, day: td, by: who(req) });
      return { ok: true, news: { ref: b.ref, title: rw.title, icon: rw.icon, cost: rw.cost, memberId: b.memberId, left: bal.rows[0].n - rw.cost } };
    });
    const { news, ...out } = r as { ok: boolean; news?: Parameters<typeof rewardNews>[0] };
    if (news) await rewardNews(news, actorOf(req)).catch(() => {});
    return changed(out);
  });

  // Estrellas a mano (premio extra o corrección), solo adultos.
  app.post('/api/stars', auth, async (req) => {
    notDevice(req);
    const b = z
      .object({ memberId: z.number().int(), delta: z.number().int().min(-1000).max(1000).refine((n) => n !== 0), reason: z.string().trim().min(1).max(80), ref: id })
      .parse(req.body);
    const td = await today();
    await tx(async (c) => {
      const m = await c.query('SELECT 1 FROM members WHERE id = $1', [b.memberId]);
      if (!m.rowCount) throw new HttpError(400, 'El integrante ya no existe');
      await award(c, { memberId: b.memberId, delta: b.delta, reason: b.reason, icon: b.delta > 0 ? '⭐' : '➖', source: 'manual', ref: `manual:${b.ref}`, day: td, by: who(req) });
    });
    return changed({ ok: true });
  });

  // Deshacer un movimiento (por ejemplo, un canje por error), solo adultos.
  app.delete('/api/stars/:id', auth, async (req) => {
    notDevice(req);
    const p = z.object({ id: z.coerce.number().int() }).parse(req.params);
    await tx(async (c) => {
      const { rows } = await c.query(`DELETE FROM star_log WHERE id = $1 RETURNING member_id, to_char(day,'YYYY-MM-DD') AS day, ref`, [p.id]);
      const r = rows[0];
      if (!r) return;
      // Si era un paso de rutina, también se desmarca (si no, volvería a sumarse al reintentar).
      const m = /^step:(.+):(\d{4}-\d{2}-\d{2})$/.exec(r.ref ?? '');
      if (m) await c.query('DELETE FROM routine_checks WHERE step_id = $1 AND day = $2', [m[1], m[2]]);
      await checkWeeklyGoal(c, r.member_id, r.day);
    });
    return changed({ ok: true });
  });
}

/** Datos para el respaldo descargable. */
export async function exportRoutines() {
  const [routines, steps, checks, log, rewards] = await Promise.all([
    q('SELECT * FROM routines'),
    q('SELECT * FROM routine_steps'),
    q(`SELECT * FROM routine_checks WHERE day >= now() - interval '120 days'`),
    q('SELECT * FROM star_log ORDER BY created_at DESC LIMIT 5000'),
    q('SELECT * FROM rewards'),
  ]);
  return { routines: routines.rows, routineSteps: steps.rows, routineChecks: checks.rows, starLog: log.rows, rewards: rewards.rows };
}
