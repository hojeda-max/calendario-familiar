// Etapa 4 · Inteligencia artificial opcional (Claude Haiku, aprobado por la familia el 30/11).
// Solo se usa si está la variable ANTHROPIC_API_KEY. Sin ella la app sigue funcionando con la
// interpretación local y gratuita del navegador. La clave nunca llega al frontend.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod/v4';
import { q } from './db.js';

export const AI_MODEL = 'claude-haiku-5-5';
/** Tope diario de consultas: protege el crédito si algo fallara en un bucle. */
export const AI_DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT ?? 200);

let client: Anthropic | null = null;
export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);
function getClient() {
  if (!client) client = new Anthropic({ maxRetries: 2, timeout: 45_000 });
  return client;
}

export class AiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function countCall(day: string) {
  const { rows } = await q<{ value: string }>(
    `INSERT INTO meta (key, value) VALUES ($1, '1') ON CONFLICT (key) DO UPDATE SET value = (meta.value::int + 1)::text RETURNING value`,
    [`ai_calls:${day}`],
  );
  if (Number(rows[0].value) > AI_DAILY_LIMIT) throw new AiError(429, 'Se alcanzó el límite diario de consultas a la IA. Mañana vuelve a estar disponible.');
}

const RECURRENCE = ['none', 'daily', 'weekly', 'weekdays', 'monthly', 'yearly'] as const;
const EventSchema = z.object({
  title: z.string().describe('Título corto del evento, sin la fecha, la hora ni el nombre del integrante'),
  date: z.string().describe('Fecha de inicio YYYY-MM-DD'),
  endDate: z.string().nullable().describe('Fecha de fin YYYY-MM-DD si dura varios días, si no null'),
  allDay: z.boolean(),
  startTime: z.string().nullable().describe('HH:MM en formato 24 h, null si es de todo el día'),
  endTime: z.string().nullable().describe('HH:MM en formato 24 h, null si no se sabe'),
  memberNames: z.array(z.string()).describe('Integrantes de la familia mencionados, tal como figuran en la lista'),
  location: z.string().nullable(),
  description: z.string().nullable().describe('Detalles útiles (dirección, qué llevar, contacto). null si no hay'),
  recurrence: z.enum(RECURRENCE),
  reminderMinutes: z.number().int().nullable().describe('Minutos de anticipación del recordatorio pedido, null si no se pidió'),
});
const ParseSchema = z.object({
  events: z.array(EventSchema).describe('Eventos encontrados (vacío si no hay ninguno)'),
  note: z.string().nullable().describe('Aclaración breve para la familia si algo fue ambiguo, en español rioplatense; null si no hace falta'),
});
export type AiParse = z.infer<typeof ParseSchema>;

const PARSE_SYSTEM = `Sos el asistente de un calendario familiar de un hogar en Argentina.
Tu trabajo es leer un texto (una frase dictada, un mensaje de WhatsApp, un correo con una invitación) o una imagen (captura de pantalla, foto de un folleto, de una nota del colegio o de una invitación) y devolver los eventos que haya que agendar.
Reglas:
- Usá la fecha de hoy y la zona horaria que te paso para resolver "mañana", "el viernes", "el 15", etc. "El viernes" es el próximo viernes (hoy incluido solo si se dice "hoy").
- Horario de 24 h. "4 de la tarde" = 16:00. Una hora suelta entre 1 y 7 sin aclaración suele ser de la tarde (16:00 para "a las 4").
- Si no hay hora, el evento es de todo el día. Si hay hora de inicio pero no de fin, dejá endTime en null.
- El título es breve y natural en español ("Pediatra", "Cumpleaños de Sofi", "Reunión de padres"), sin repetir fecha, hora ni el nombre del integrante.
- memberNames: solo nombres de la lista de integrantes que aparezcan o se deduzcan con claridad (por ejemplo "papá" o "mamá" si la lista indica quién es quién). Si es para todos, usá el integrante que represente a la familia si existe.
- No inventes datos. Si la imagen o el texto no tiene ningún evento, devolvé una lista vacía y explicá en note.`;

/** Interpreta texto y/o una imagen y devuelve eventos listos para confirmar. */
export async function aiParseEvents(input: {
  text?: string;
  image?: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string };
  today: string;
  weekday: string;
  now: string;
  timeZone: string;
  members: { name: string }[];
}): Promise<AiParse> {
  await countCall(input.today);
  const context =
    `Hoy es ${input.weekday} ${input.today}, son las ${input.now} (zona ${input.timeZone}).\n` +
    `Integrantes de la familia: ${input.members.map((m) => m.name).join(', ') || '(sin integrantes)'}.`;
  const content: Anthropic.ContentBlockParam[] = [];
  if (input.image) content.push({ type: 'image', source: { type: 'base64', media_type: input.image.mediaType, data: input.image.data } });
  content.push({ type: 'text', text: `${context}\n\n${input.text?.trim() ? `Texto:\n"""\n${input.text.trim()}\n"""` : 'Leé la imagen.'}` });
  try {
    const res = await getClient().messages.parse({
      model: AI_MODEL,
      max_tokens: 4000,
      system: PARSE_SYSTEM,
      output_config: { effort: 'low', format: zodOutputFormat(ParseSchema) },
      messages: [{ role: 'user', content }],
    });
    if (res.stop_reason === 'refusal') throw new AiError(422, 'La IA no pudo procesar ese contenido.');
    if (!res.parsed_output) throw new AiError(502, 'La IA respondió algo que no se pudo interpretar. Probá de nuevo.');
    return res.parsed_output;
  } catch (e) {
    throw toAiError(e);
  }
}

// ---------- Listas dictadas (compras y tareas) ----------
export const SHOPPING_CATEGORIES = ['verduleria', 'carniceria', 'lacteos', 'panaderia', 'almacen', 'bebidas', 'congelados', 'limpieza', 'higiene', 'bebe', 'mascotas', 'otros'] as const;
const ShoppingListSchema = z.object({
  listName: z.string().nullable().describe('Nombre de una lista NUEVA si se pidió crearla ("lista para el asado" → "Asado"); si se nombró una lista existente, su nombre exacto; si no, null'),
  items: z.array(
    z.object({
      name: z.string().describe('Producto, corto y con mayúscula inicial ("Pan lactal", "Tomates")'),
      qty: z.string().describe('Cantidad abreviada ("2 kg", "½ docena", "3 latas", "4"); cadena vacía si no se dijo'),
      category: z.enum(SHOPPING_CATEGORIES),
    }),
  ),
  note: z.string().nullable().describe('Aclaración breve en español rioplatense si algo fue ambiguo; null si no hace falta'),
});
const TaskListSchema = z.object({
  tasks: z.array(
    z.object({
      title: z.string().describe('Tarea breve con verbo en infinitivo y mayúscula inicial ("Pagar la luz"), sin la fecha ni el integrante'),
      memberName: z.string().nullable().describe('Integrante de la lista a quien se asigna, o null'),
      dueDate: z.string().nullable().describe('Fecha límite YYYY-MM-DD si se dijo, si no null'),
    }),
  ),
  note: z.string().nullable(),
});
export type AiShoppingList = z.infer<typeof ShoppingListSchema>;
export type AiTaskList = z.infer<typeof TaskListSchema>;

const LIST_SYSTEM = `Sos el asistente de una familia en Argentina. Te paso lo que alguien dictó o grabó en una nota de voz (puede tener muletillas, correcciones como "no, mejor tres" o comentarios sueltos) y devolvés una lista limpia para revisar antes de guardar.
Reglas:
- Un elemento por cosa. Respetá las correcciones ("dos, no, tres leches" → 3). Ignorá lo que no sea parte de la lista.
- No inventes elementos ni cantidades.
- Categorías del súper: verduleria (frutas y verduras), carniceria (carnes, pollo, pescado, fiambre no), lacteos (leche, quesos, huevos, fiambres), panaderia, almacen (secos, enlatados, condimentos, galletitas), bebidas, congelados, limpieza, higiene (y farmacia), bebe (y niños, útiles), mascotas, otros.`;

export async function aiParseList(input: { kind: 'shopping' | 'tasks'; text: string; today: string; weekday: string; members: { name: string }[]; lists: string[] }) {
  await countCall(input.today);
  const context =
    input.kind === 'shopping'
      ? `Es una lista de compras. Listas que ya existen: ${input.lists.join(', ') || '(ninguna)'}.`
      : `Es una lista de tareas del hogar. Hoy es ${input.weekday} ${input.today}. Integrantes: ${input.members.map((m) => m.name).join(', ') || '(sin integrantes)'}.`;
  try {
    const res = await getClient().messages.parse({
      model: AI_MODEL,
      max_tokens: 3000,
      system: LIST_SYSTEM,
      output_config: { effort: 'low', format: zodOutputFormat(input.kind === 'shopping' ? ShoppingListSchema : TaskListSchema) },
      messages: [{ role: 'user', content: `${context}

Texto:\n"""\n${input.text.trim()}\n"""` }],
    });
    if (res.stop_reason === 'refusal') throw new AiError(422, 'La IA no pudo procesar ese contenido.');
    if (!res.parsed_output) throw new AiError(502, 'La IA respondió algo que no se pudo interpretar. Probá de nuevo.');
    return res.parsed_output as AiShoppingList | AiTaskList;
  } catch (e) {
    throw toAiError(e);
  }
}

const MealIdeasSchema = z.object({
  ideas: z.array(
    z.object({
      name: z.string(),
      emoji: z.string().describe('Un solo emoji de comida'),
      slot: z.enum(['almuerzo', 'cena']),
      ingredients: z.array(z.string()).describe('Ingredientes principales para la lista del súper, en minúscula'),
    }),
  ),
});
export type MealIdeas = z.infer<typeof MealIdeasSchema>;

/** Ideas de comidas nuevas, caseras y argentinas, teniendo en cuenta lo que la familia ya suele comer. */
export async function aiMealIdeas(input: { today: string; season: string; favorites: string[]; recent: string[]; count: number; hint?: string }) {
  await countCall(input.today);
  try {
    const res = await getClient().messages.parse({
      model: AI_MODEL,
      max_tokens: 3000,
      system:
        'Sugerís comidas caseras para una familia en Argentina con una nena chica. Ideas simples, variadas y realistas para un día de semana, con nombres como se dicen en Argentina. Respondé en español.',
      output_config: { effort: 'low', format: zodOutputFormat(MealIdeasSchema) },
      messages: [
        {
          role: 'user',
          content:
            `Estación: ${input.season}. Necesito ${input.count} ideas (mezclá almuerzos y cenas).\n` +
            `Comidas que la familia ya tiene guardadas: ${input.favorites.join(', ') || 'ninguna'}.\n` +
            `Comieron hace poco (no las repitas): ${input.recent.join(', ') || 'nada registrado'}.\n` +
            (input.hint ? `Pedido especial: ${input.hint}\n` : '') +
            'Proponé platos distintos de los guardados.',
        },
      ],
    });
    if (!res.parsed_output) throw new AiError(502, 'La IA respondió algo que no se pudo interpretar. Probá de nuevo.');
    return res.parsed_output;
  } catch (e) {
    throw toAiError(e);
  }
}

function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  if (e instanceof Anthropic.AuthenticationError) return new AiError(503, 'La clave de la IA no es válida. Revisá ANTHROPIC_API_KEY en Railway.');
  if (e instanceof Anthropic.PermissionDeniedError) return new AiError(503, 'La cuenta de la IA no tiene permiso o se quedó sin crédito.');
  if (e instanceof Anthropic.RateLimitError) return new AiError(429, 'La IA está ocupada. Probá en un minuto.');
  if (e instanceof Anthropic.BadRequestError) {
    const credit = /credit|billing/i.test(e.message);
    return new AiError(credit ? 503 : 400, credit ? 'La cuenta de la IA se quedó sin crédito.' : 'La IA no aceptó ese contenido (¿la imagen es muy grande?).');
  }
  if (e instanceof Anthropic.APIConnectionError) return new AiError(503, 'No se pudo conectar con la IA. Probá de nuevo.');
  if (e instanceof Anthropic.APIError) return new AiError(502, `La IA respondió con un error (${e.status ?? '?'}).`);
  return new AiError(500, 'Error inesperado al consultar la IA.');
}

/** Estado de la clave: se verifica al arrancar con una consulta gratuita (datos del modelo), sin registrar la clave. */
export let aiKeyStatus: 'none' | 'unchecked' | 'ok' | 'invalid' | 'error' = aiConfigured() ? 'unchecked' : 'none';
export async function checkAiKey() {
  if (!aiConfigured()) return (aiKeyStatus = 'none');
  try {
    await getClient().models.retrieve(AI_MODEL);
    aiKeyStatus = 'ok';
  } catch (e) {
    aiKeyStatus = e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError ? 'invalid' : 'error';
    const status = e instanceof Anthropic.APIError ? e.status : 'sin conexión';
    console.warn(`IA: la verificación de la clave falló (${status}).`);
  }
  if (aiKeyStatus === 'ok') console.log(`IA: clave verificada (${AI_MODEL}).`);
  return aiKeyStatus;
}
