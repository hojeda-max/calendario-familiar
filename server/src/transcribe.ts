// Audios de voz → texto con OpenAI (gpt-4o-mini-transcribe, ~0,003 USD/min; aprobado por la familia el 30/11).
// Solo se usa si está OPENAI_API_KEY. El audio no se guarda: se manda a OpenAI y se devuelve el texto.
// La clave nunca llega al navegador ni a los registros.
import type { FastifyInstance } from 'fastify';
import { requireAuth } from './auth.js';
import { HttpError } from './errors.js';
import { q } from './db.js';
import { getSettings } from './settings.js';
import { localDate } from './tz.js';

export const TRANSCRIBE_MODEL = 'gpt-4o-mini-transcribe';
const LIMIT = Number(process.env.TRANSCRIBE_DAILY_LIMIT ?? 100);
const MAX_BYTES = 20 * 1024 * 1024; // OpenAI acepta hasta 25 MB
const base = () => (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
const key = () => process.env.OPENAI_API_KEY ?? '';
export const transcribeConfigured = () => Boolean(key());
export let transcribeStatus: 'none' | 'unchecked' | 'ok' | 'invalid' | 'error' = transcribeConfigured() ? 'unchecked' : 'none';

/** Verificación gratuita de la clave al arrancar (datos del modelo). No registra la clave. */
export async function checkTranscribeKey() {
  if (!transcribeConfigured()) return (transcribeStatus = 'none');
  try {
    const r = await fetch(`${base()}/models/${TRANSCRIBE_MODEL}`, { headers: { authorization: `Bearer ${key()}` }, signal: AbortSignal.timeout(15_000) });
    transcribeStatus = r.ok ? 'ok' : r.status === 401 || r.status === 403 ? 'invalid' : 'error';
    if (r.ok) console.log(`Audios: clave de OpenAI verificada (${TRANSCRIBE_MODEL}).`);
    else console.warn(`Audios: la verificación de la clave de OpenAI falló (${r.status}).`);
  } catch {
    transcribeStatus = 'error';
    console.warn('Audios: la verificación de la clave de OpenAI falló (sin conexión).');
  }
  return transcribeStatus;
}

/** Nombre de archivo con una extensión que OpenAI reconozca, según el contenido real. */
function fileName(buf: Buffer, type: string) {
  const sig = buf.subarray(0, 12);
  if (sig.subarray(0, 4).toString('latin1') === 'OggS') return 'audio.ogg'; // notas de voz de WhatsApp (.opus)
  if (sig.subarray(0, 4).toString('hex') === '1a45dfa3') return 'audio.webm';
  if (sig.subarray(4, 8).toString('latin1') === 'ftyp') return 'audio.m4a';
  if (sig.subarray(0, 4).toString('latin1') === 'RIFF') return 'audio.wav';
  if (sig.subarray(0, 4).toString('latin1') === 'fLaC') return 'audio.flac';
  if (sig.subarray(0, 3).toString('latin1') === 'ID3' || (sig[0] === 0xff && (sig[1] & 0xe0) === 0xe0)) return 'audio.mp3';
  if (/ogg|opus/.test(type)) return 'audio.ogg';
  return null;
}

async function countCall(day: string) {
  const { rows } = await q<{ value: string }>(
    `INSERT INTO meta (key, value) VALUES ($1, '1') ON CONFLICT (key) DO UPDATE SET value = (meta.value::int + 1)::text RETURNING value`,
    [`transcribe_calls:${day}`],
  );
  if (Number(rows[0].value) > LIMIT) throw new HttpError(429, 'Se alcanzó el límite diario de audios. Mañana vuelve a estar disponible.');
}

export async function transcribeRoutes(app: FastifyInstance) {
  // El audio llega tal cual (sin multipart). Solo en este grupo de rutas.
  app.addContentTypeParser(
    /^(audio\/[\w.+-]+|application\/(octet-stream|ogg)|video\/(webm|mp4|ogg))/,
    { parseAs: 'buffer', bodyLimit: MAX_BYTES },
    (_req, body, done) => done(null, body),
  );

  app.post('/api/assistant/transcribe', { preHandler: requireAuth, bodyLimit: MAX_BYTES }, async (req) => {
    if (!transcribeConfigured()) throw new HttpError(501, 'Los audios no están activados (falta OPENAI_API_KEY en el servidor).');
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) throw new HttpError(400, 'El audio está vacío');
    const name = fileName(buf, String(req.headers['content-type'] ?? ''));
    if (!name) throw new HttpError(400, 'Ese formato de audio no se puede leer');
    const para = String((req.query as { para?: string })?.para ?? '');
    const s = await getSettings();
    await countCall(localDate(new Date(), s.timeZone));
    const members = await q<{ name: string }>('SELECT name FROM members ORDER BY sort, id');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(buf)]), name);
    form.append('model', TRANSCRIBE_MODEL);
    form.append('language', 'es');
    form.append('response_format', 'json');
    // Ayuda a escribir bien los nombres de la familia.
    const what = para === 'compras' ? 'con una lista de compras del súper' : para === 'tareas' ? 'con tareas del hogar' : 'para agendar algo';
    form.append('prompt', `Mensaje de voz de una familia en Argentina ${what}. Nombres: ${members.rows.map((m) => m.name).join(', ')}.`);
    let r: Response;
    try {
      r = await fetch(`${base()}/audio/transcriptions`, { method: 'POST', headers: { authorization: `Bearer ${key()}` }, body: form, signal: AbortSignal.timeout(90_000) });
    } catch {
      throw new HttpError(502, 'No se pudo conectar con el servicio de audios. Probá de nuevo en un rato.');
    }
    if (!r.ok) {
      console.warn(`Audios: OpenAI respondió ${r.status}.`);
      if (r.status === 401 || r.status === 403) throw new HttpError(502, 'La clave de OpenAI no es válida: un administrador puede revisarla en Railway.');
      if (r.status === 429) throw new HttpError(429, 'OpenAI no tiene crédito disponible o está ocupado. Probá más tarde.');
      if (r.status === 400) throw new HttpError(400, 'No se pudo leer ese audio (¿está dañado o es muy largo?).');
      throw new HttpError(502, 'El servicio de audios falló. Probá de nuevo en un rato.');
    }
    const j = (await r.json()) as { text?: string };
    return { text: (j.text ?? '').trim() };
  });
}

/** "Compartir" desde otra app sin el service worker activo todavía: se descarta y se abre el Asistente. */
export async function shareFallbackRoutes(app: FastifyInstance) {
  app.addContentTypeParser(/^(multipart\/form-data|application\/x-www-form-urlencoded)/, { bodyLimit: 30 * 1024 * 1024 }, (_req, payload, done) => {
    payload.resume();
    payload.on('end', () => done(null, null));
    payload.on('error', () => done(null, null));
  });
  app.post('/compartir', async (_req, reply) => reply.redirect('/asistente?compartir=0', 303));
}
