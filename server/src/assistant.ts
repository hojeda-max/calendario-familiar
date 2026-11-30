// Etapa 4 · Asistente familiar: interpretación de frases, capturas e invitaciones con IA (opcional) e ideas
// de comidas. La interpretación básica de frases corre gratis en el navegador; esto es el complemento.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { q } from './db.js';
import { requireAuth } from './auth.js';
import { getSettings } from './settings.js';
import { localDate } from './tz.js';
import { HttpError } from './errors.js';
import { AiError, aiConfigured, aiMealIdeas, aiParseEvents, aiParseList } from './ai.js';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

async function guard<T>(fn: () => Promise<T>) {
  if (!aiConfigured()) throw new HttpError(501, 'La IA no está activada (falta ANTHROPIC_API_KEY en el servidor).');
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AiError) throw new HttpError(e.status, e.message);
    throw e;
  }
}

export async function assistantRoutes(app: FastifyInstance) {
  app.post(
    '/api/assistant/parse',
    { preHandler: requireAuth, bodyLimit: 4 * 1024 * 1024 },
    async (req) => {
      const b = z
        .object({
          text: z.string().max(20_000).optional(),
          image: z.object({ mediaType: z.enum(IMAGE_TYPES), data: z.string().max(3_800_000).regex(/^[A-Za-z0-9+/=]+$/) }).optional(),
        })
        .refine((x) => x.image || x.text?.trim(), 'Falta el texto o la imagen')
        .parse(req.body);
      const s = await getSettings();
      const now = new Date();
      const members = await q<{ name: string }>('SELECT name FROM members ORDER BY sort, id');
      const r = await guard(() =>
        aiParseEvents({
          text: b.text,
          image: b.image,
          today: localDate(now, s.timeZone),
          weekday: now.toLocaleDateString('es-AR', { timeZone: s.timeZone, weekday: 'long' }),
          now: now.toLocaleTimeString('es-AR', { timeZone: s.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
          timeZone: s.timeZone,
          members: members.rows,
        }),
      );
      return { source: 'ai', ...r };
    },
  );

  // Lista dictada o grabada (compras o tareas) → borrador. La versión gratuita corre en el navegador.
  app.post('/api/assistant/parse-list', { preHandler: requireAuth }, async (req) => {
    const b = z.object({ kind: z.enum(['shopping', 'tasks']), text: z.string().trim().min(1, 'Falta el texto').max(20_000) }).parse(req.body);
    const s = await getSettings();
    const now = new Date();
    const [members, lists] = await Promise.all([
      q<{ name: string }>('SELECT name FROM members ORDER BY sort, id'),
      q<{ name: string }>('SELECT name FROM shopping_lists ORDER BY sort, created_at'),
    ]);
    return guard(() =>
      aiParseList({
        kind: b.kind,
        text: b.text,
        today: localDate(now, s.timeZone),
        weekday: now.toLocaleDateString('es-AR', { timeZone: s.timeZone, weekday: 'long' }),
        members: members.rows,
        lists: lists.rows.map((l) => l.name),
      }),
    );
  });

  app.post('/api/assistant/meal-ideas', { preHandler: requireAuth }, async (req) => {
    const b = z.object({ count: z.number().int().min(1).max(10).default(6), hint: z.string().trim().max(200).optional() }).parse(req.body ?? {});
    const s = await getSettings();
    const today = localDate(new Date(), s.timeZone);
    const month = Number(today.slice(5, 7));
    // Hemisferio sur.
    const season = month === 12 || month <= 2 ? 'verano' : month <= 5 ? 'otoño' : month <= 8 ? 'invierno' : 'primavera';
    const [saved, recent] = await Promise.all([
      q<{ name: string }>('SELECT name FROM saved_meals ORDER BY uses DESC LIMIT 40'),
      q<{ text: string }>(`SELECT DISTINCT text FROM meal_plan WHERE day >= (now() - interval '14 days')::date LIMIT 40`),
    ]);
    return guard(() =>
      aiMealIdeas({ today, season, favorites: saved.rows.map((r) => r.name), recent: recent.rows.map((r) => r.text), count: b.count, hint: b.hint }),
    );
  });
}
