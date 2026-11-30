// Listas dictadas: la IA (Anthropic simulado) ordena compras y tareas, y el audio se pasa a texto con la pista
// de que es una lista (OpenAI simulado). Nunca se usan claves reales.
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import pg from 'pg';

const DB_NAME = 'cal_lists_test';
const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, `/${DB_NAME}`);
const PORT = 8111;
const PORT_OFF = 8112;
const OAI_PORT = 8113;
const KEY = 'sk-proj-prueba-listas';
let server: ChildProcess;
let serverOff: ChildProcess;
let oai: Server;
let ant: Server;
const ANT_PORT = 8114;
const ANT_KEY = 'sk-ant-api03-listas';
const antGot: any[] = [];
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

const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(400, 1)]);
const shopping = {
  listName: 'Asado',
  items: [
    { name: 'Carne', qty: '2 kg', category: 'carniceria' },
    { name: 'Carbón', qty: '1 bolsa', category: 'otros' },
  ],
  note: null,
};
const tasks = { tasks: [{ title: 'Pagar la luz', memberName: 'Hernán', dueDate: '2026-12-04' }], note: null };

before(async () => {
  oai = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const auth = String(req.headers.authorization ?? '');
      got.push({ path: req.url!, auth, body: Buffer.concat(chunks).toString('utf8') });
      const json = (s: number, b: unknown) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b));
      if (auth !== `Bearer ${KEY}`) return json(401, { error: { message: 'bad key' } });
      if (req.method === 'GET') return json(200, { id: 'gpt-4o-mini-transcribe', object: 'model' });
      json(200, { text: 'Eh, para el asado: carne, dos kilos, no, mejor tres, y carbón.' });
    });
  }).listen(OAI_PORT);
  ant = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const key = String(req.headers['x-api-key'] ?? '') || String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      const json = (s: number, b: unknown) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b));
      if (key !== ANT_KEY) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid' } });
      if (req.method === 'GET') return json(200, { type: 'model', id: 'claude-haiku-5-5', display_name: 'Haiku', created_at: '2026-01-01T00:00:00Z' });
      antGot.push(body);
      const msg = JSON.stringify(body.messages);
      const out = /lista de compras/.test(msg) ? shopping : tasks;
      json(200, {
        id: 'msg_test', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null,
        content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 50, output_tokens: 40 },
      });
    });
  }).listen(ANT_PORT);

  const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await a.query(`CREATE DATABASE ${DB_NAME}`);
  await a.end();

  server = start(PORT, {
    OPENAI_API_KEY: KEY, OPENAI_BASE_URL: `http://localhost:${OAI_PORT}/v1`,
    ANTHROPIC_API_KEY: ANT_KEY, ANTHROPIC_BASE_URL: `http://localhost:${ANT_PORT}`,
  });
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
  ant?.close();
});

test('lista de compras dictada: la IA recibe las listas existentes y devuelve productos con categoría', async () => {
  await call(admin, 'PUT', '/api/shopping/lists/00000000-0000-4000-8000-000000000001', { name: 'Farmacia', icon: '💊' });
  const r = await call(admin, 'POST', '/api/assistant/parse-list', { kind: 'shopping', text: 'para el asado carne y carbón' });
  assert.equal(r.status, 200);
  assert.equal(r.body.listName, 'Asado');
  assert.deepEqual(r.body.items.map((i: any) => i.category), ['carniceria', 'otros']);
  const sent = JSON.stringify(antGot.at(-1));
  assert.match(sent, /Farmacia/, 'se mandan las listas que ya existen');
  assert.match(sent, /claude-haiku-5-5/);
  assert.match(sent, /verduleria/, 'las categorías van en el esquema');
});

test('tareas dictadas: la IA recibe los integrantes y la fecha de hoy', async () => {
  const r = await call(admin, 'POST', '/api/assistant/parse-list', { kind: 'tasks', text: 'Hernán pagar la luz el viernes' });
  assert.equal(r.status, 200);
  assert.equal(r.body.tasks[0].title, 'Pagar la luz');
  assert.match(JSON.stringify(antGot.at(-1).messages), /Hoy es/);
});

test('validación y sin clave: 400 con texto vacío o tipo desconocido, 501 sin IA', async () => {
  assert.equal((await call(admin, 'POST', '/api/assistant/parse-list', { kind: 'shopping', text: '   ' })).status, 400);
  assert.equal((await call(admin, 'POST', '/api/assistant/parse-list', { kind: 'menu', text: 'algo' })).status, 400);
  assert.equal((await call(anon, 'POST', '/api/assistant/parse-list', { kind: 'shopping', text: 'leche' })).status, 401);
  const off = await call(adminOff, 'POST', '/api/assistant/parse-list', { kind: 'shopping', text: 'leche' });
  assert.equal(off.status, 501);
});

test('audio de una lista: se pasa a texto con la pista de compras o tareas', async () => {
  const r = await call(admin, 'POST', '/api/assistant/transcribe?para=compras', undefined, { data: ogg, type: 'audio/ogg' });
  assert.equal(r.status, 200);
  assert.match(r.body.text, /asado/);
  assert.match(got.at(-1)!.body, /lista de compras/);
  await call(admin, 'POST', '/api/assistant/transcribe?para=tareas', undefined, { data: ogg, type: 'audio/ogg' });
  assert.match(got.at(-1)!.body, /tareas del hogar/);
  await call(admin, 'POST', '/api/assistant/transcribe', undefined, { data: ogg, type: 'audio/ogg' });
  assert.match(got.at(-1)!.body, /para agendar algo/);
  assert.ok(!logs.join('').includes(KEY) && !logs.join('').includes(ANT_KEY), 'las claves nunca aparecen en los registros');
});
