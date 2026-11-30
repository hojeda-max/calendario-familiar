// Audios de voz → texto con OpenAI (contra un servidor de OpenAI simulado: nunca se usa una clave real),
// y la ruta de respaldo de "Compartir" desde otra app.
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import pg from 'pg';

const DB_NAME = 'cal_audio_test';
const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, `/${DB_NAME}`);
const PORT = 8101;
const PORT_OFF = 8102;
const OAI_PORT = 8103;
const KEY = 'sk-proj-prueba-audio';
let server: ChildProcess;
let serverOff: ChildProcess;
let oai: Server;
const got: { path: string; auth: string; body: string }[] = [];
const logs: string[] = [];

type Jar = { cookie: string; base: string };
const admin: Jar = { cookie: '', base: `http://localhost:${PORT}` };
const anon: Jar = { cookie: '', base: `http://localhost:${PORT}` };
const adminOff: Jar = { cookie: '', base: `http://localhost:${PORT_OFF}` };

async function call(jar: Jar, method: string, path: string, body?: unknown, raw?: { data: Buffer; type: string }) {
  const r = await fetch(jar.base + path, {
    method,
    redirect: 'manual',
    headers: {
      cookie: jar.cookie, 'x-requested-with': 'calendario',
      ...(raw ? { 'content-type': raw.type } : body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: raw ? new Uint8Array(raw.data) : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && sc.startsWith('cf_session=')) jar.cookie = sc.split(';')[0];
  const text = await r.text();
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* no es JSON */
  }
  return { status: r.status, body: parsed, headers: r.headers };
}

function start(port: number, env: Record<string, string>) {
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: { ...process.env, PORT: String(port), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.stdout!.on('data', (d) => logs.push(String(d)));
  p.stderr!.on('data', (d) => logs.push(String(d)));
  return p;
}
async function waitUp(port: number) {
  for (let i = 0; i < 80; i++) {
    if (await fetch(`http://localhost:${port}/api/health`).then((r) => r.ok).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('el servidor no arrancó');
}

// Audios mínimos con la firma de cada formato (el servidor no los decodifica).
const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(400, 1)]);
const webm = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(400, 2)]);
const m4a = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(400, 3)]);

before(async () => {
  oai = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const auth = String(req.headers.authorization ?? '');
      got.push({ path: req.url!, auth, body: Buffer.concat(chunks).toString('latin1') });
      const json = (s: number, b: unknown) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b));
      if (auth !== `Bearer ${KEY}`) return json(401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error' } });
      if (req.method === 'GET' && req.url === '/v1/models/gpt-4o-mini-transcribe') return json(200, { id: 'gpt-4o-mini-transcribe', object: 'model' });
      if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
        return json(200, { text: ' Mañana Magnolia tiene pediatra a las cuatro y media de la tarde. ' });
      }
      json(404, { error: { message: 'not found' } });
    });
  }).listen(OAI_PORT);

  const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await a.query(`CREATE DATABASE ${DB_NAME}`);
  await a.end();

  server = start(PORT, { OPENAI_API_KEY: KEY, OPENAI_BASE_URL: `http://localhost:${OAI_PORT}/v1`, TRANSCRIBE_DAILY_LIMIT: '4' });
  await waitUp(PORT);
  serverOff = start(PORT_OFF, {});
  await waitUp(PORT_OFF);
  await call(admin, 'POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  await call(adminOff, 'POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
});

after(async () => {
  server?.kill();
  serverOff?.kill();
  oai?.close();
});

test('audios: la clave se verifica al arrancar y nunca aparece en registros ni respuestas', async () => {
  const boot = (await call(admin, 'GET', '/api/bootstrap')).body;
  assert.equal(boot.transcribe, true);
  assert.equal(boot.transcribeStatus, 'ok');
  assert.ok(logs.join('').includes('Audios: clave de OpenAI verificada'));
  assert.ok(!logs.join('').includes(KEY));
  assert.ok(!JSON.stringify(boot).includes(KEY));
});

test('audios: nota de voz de WhatsApp (ogg/opus), webm y m4a → texto', async () => {
  const r = await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: ogg, type: 'audio/ogg; codecs=opus' });
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'Mañana Magnolia tiene pediatra a las cuatro y media de la tarde.');
  const sent = got.filter((g) => g.path === '/v1/audio/transcriptions').at(-1)!;
  assert.match(sent.body, /filename="audio\.ogg"/, 'el .opus de WhatsApp se manda como .ogg');
  assert.match(sent.body, /gpt-4o-mini-transcribe/);
  assert.match(sent.body, /name="language"\r\n\r\nes/);

  // Algunos celulares mandan la nota de voz sin tipo: se reconoce por el contenido.
  assert.equal((await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: ogg, type: 'application/octet-stream' })).status, 200);
  assert.equal((await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: webm, type: 'audio/webm;codecs=opus' })).status, 200);
  assert.match(got.at(-1)!.body, /filename="audio\.webm"/);
  assert.equal((await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: m4a, type: 'audio/mp4' })).status, 200);
  assert.match(got.at(-1)!.body, /filename="audio\.m4a"/);
});

test('audios: formatos inválidos, sin sesión y tope diario', async () => {
  assert.equal((await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: Buffer.alloc(500, 7), type: 'audio/x-desconocido' })).status, 400);
  assert.equal((await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: Buffer.from('OggS'), type: 'audio/ogg' })).status, 400, 'vacío');
  assert.equal((await call(anon, 'POST', '/api/assistant/transcribe', undefined, { data: ogg, type: 'audio/ogg' })).status, 401);
  // Van 4 (tope de esta prueba): la siguiente se rechaza.
  const capped = await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: ogg, type: 'audio/ogg' });
  assert.equal(capped.status, 429);
  assert.match(capped.body.error, /límite diario/);
});

test('sin clave de OpenAI: 501 y la app sigue igual', async () => {
  const boot = (await call(adminOff, 'GET', '/api/bootstrap')).body;
  assert.equal(boot.transcribe, false);
  assert.equal(boot.transcribeStatus, 'none');
  const r = await call(adminOff, 'POST', '/api/assistant/transcribe', undefined, { data: ogg, type: 'audio/ogg' });
  assert.equal(r.status, 501);
  assert.match(r.body.error, /OPENAI_API_KEY/);
});

test('compartir sin service worker: se descarta el archivo y se abre el Asistente', async () => {
  const form = new FormData();
  form.append('text', 'hola');
  form.append('file', new Blob([new Uint8Array(ogg)], { type: 'audio/ogg' }), 'PTT-20261130.opus');
  const r = await fetch(`http://localhost:${PORT}/compartir`, { method: 'POST', body: form, redirect: 'manual' });
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/asistente?compartir=0');
});

test('clave de OpenAI inválida: se detecta sin registrar la clave', async () => {
  process.env.OPENAI_API_KEY = 'sk-clave-equivocada';
  process.env.OPENAI_BASE_URL = `http://localhost:${OAI_PORT}/v1`;
  process.env.DATABASE_URL = DB;
  const out: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => out.push(a.join(' '));
  try {
    const { checkTranscribeKey } = await import('../src/transcribe.ts');
    assert.equal(await checkTranscribeKey(), 'invalid');
  } finally {
    console.warn = warn;
  }
  assert.match(out.join(''), /falló \(401\)/);
  assert.ok(!out.join('').includes('clave-equivocada'));
  await import('../src/db.ts').then((m) => m.pool.end()).catch(() => {});
});
