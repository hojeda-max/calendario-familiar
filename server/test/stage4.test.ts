// Etapa 4: rutinas, estrellas, recompensas, tareas con estrellas, automatizaciones del servidor y asistente con IA
// (contra un servidor de Anthropic simulado: nunca se usa una clave real).
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import pg from 'pg';

const DB_NAME = 'cal_stage4_test';
const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, `/${DB_NAME}`);
const PORT = 8096;
const PORT_NOAI = 8097;
const AI_PORT = 8098;
const GOOD_KEY = 'sk-ant-api03-prueba';
let server: ChildProcess;
let serverNoAi: ChildProcess;
let ai: Server;
const aiRequests: { path: string; key: string; body: any }[] = [];
const logs: string[] = [];

type Jar = { cookie: string; base: string };
const admin: Jar = { cookie: '', base: `http://localhost:${PORT}` };
const member: Jar = { cookie: '', base: `http://localhost:${PORT}` };
const tablet: Jar = { cookie: '', base: `http://localhost:${PORT}` };
const adminNoAi: Jar = { cookie: '', base: `http://localhost:${PORT_NOAI}` };

async function call(jar: Jar, method: string, path: string, body?: unknown) {
  const r = await fetch(jar.base + path, {
    method,
    headers: { cookie: jar.cookie, 'x-requested-with': 'calendario', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && sc.startsWith('cf_session=')) jar.cookie = sc.split(';')[0];
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

function start(port: number, env: Record<string, string>) {
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: { ...process.env, PORT: String(port), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', ANTHROPIC_API_KEY: '', ...env },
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

// Respuesta que devuelve la IA simulada a /v1/messages, según lo que se le pida.
const parseReply = {
  events: [
    {
      title: 'Pediatra', date: '2026-12-01', endDate: null, allDay: false, startTime: '16:30', endTime: null, memberNames: ['Magnolia'],
      location: null, description: null, recurrence: 'none', reminderMinutes: null,
    },
  ],
  note: null,
};
const mealReply = { ideas: [{ name: 'Ensalada de quinoa', emoji: '🥗', slot: 'almuerzo', ingredients: ['quinoa', 'tomate'] }] };

before(async () => {
  ai = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const key = String(req.headers['x-api-key'] ?? '') || String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      aiRequests.push({ path: req.url!, key, body });
      const json = (status: number, b: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
      if (key !== GOOD_KEY) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      if (req.method === 'GET' && req.url!.startsWith('/v1/models/')) {
        return json(200, { type: 'model', id: req.url!.split('/').pop(), display_name: 'Haiku', created_at: '2026-01-01T00:00:00Z' });
      }
      if (req.method === 'POST' && req.url!.startsWith('/v1/messages')) {
        const sys = JSON.stringify(body.system ?? '');
        const out = /Sugerís comidas/.test(sys) ? mealReply : parseReply;
        return json(200, {
          id: 'msg_test', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null,
          content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 50, output_tokens: 40 },
        });
      }
      json(404, { type: 'error', error: { type: 'not_found_error', message: 'no' } });
    });
  }).listen(AI_PORT);

  const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await a.query(`CREATE DATABASE ${DB_NAME}`);
  await a.end();

  server = start(PORT, { ANTHROPIC_API_KEY: GOOD_KEY, ANTHROPIC_BASE_URL: `http://localhost:${AI_PORT}`, AI_DAILY_LIMIT: '5' });
  await waitUp(PORT);
  serverNoAi = start(PORT_NOAI, {});
  await waitUp(PORT_NOAI);

  await call(admin, 'POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  await call(member, 'POST', '/api/test/login', { email: 'juli@test.com', role: 'member' });
  await call(adminNoAi, 'POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  const code = (await call(admin, 'POST', '/api/devices/pair-code', {})).body.code;
  assert.equal((await call(tablet, 'POST', '/api/auth/pair', { code, name: 'Tablet cocina' })).status, 200);
});

after(async () => {
  await import('../src/db.ts').then((m) => m.pool.end()).catch(() => {});
  server?.kill();
  serverNoAi?.kill();
  ai?.close();
});

let magnolia: number;
let today: string;

test('rutinas: alta con pasos, marcar (sin duplicar), bonus al completarla y desmarcar', async () => {
  magnolia = (await call(admin, 'POST', '/api/members', { name: 'Magnolia', color: 'pink', avatar: '🦄' })).body.id;
  const put = await call(admin, 'PUT', '/api/routines/r-manana', {
    memberId: magnolia, title: 'Rutina de la mañana', icon: '☀️', period: 'morning', bonus: 2,
    steps: [
      { id: 'st-cama', title: 'Levantarse', icon: '🛏️', stars: 1 },
      { id: 'st-dientes', title: 'Lavarse los dientes', icon: '🪥', stars: 2 },
    ],
  });
  assert.equal(put.status, 200);
  let d = (await call(tablet, 'GET', '/api/routines')).body;
  today = d.today;
  assert.equal(d.routines.length, 1);
  assert.deepEqual(d.steps.map((s: any) => s.id), ['st-cama', 'st-dientes']);

  // La tablet marca un paso; un reintento no suma dos veces.
  assert.equal((await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-cama', day: today, done: true })).body.complete, false);
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-cama', day: today, done: true });
  d = (await call(tablet, 'GET', '/api/routines')).body;
  assert.equal(d.stars.find((s: any) => s.member_id === magnolia).balance, 1);

  // Completar la rutina suma el paso + el bonus.
  assert.equal((await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-dientes', day: today, done: true })).body.complete, true);
  d = (await call(tablet, 'GET', '/api/routines')).body;
  assert.equal(d.stars.find((s: any) => s.member_id === magnolia).balance, 1 + 2 + 2);
  assert.ok(d.log.some((l: any) => l.source === 'routine'));

  // Desmarcar quita el paso y el bonus.
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-dientes', day: today, done: false });
  d = (await call(tablet, 'GET', '/api/routines')).body;
  assert.equal(d.stars.find((s: any) => s.member_id === magnolia).balance, 1);
  assert.ok(!d.log.some((l: any) => l.source === 'routine'));

  // Fechas fuera de la semana o futuras: no.
  const far = new Date(Date.parse(today) - 10 * 864e5).toISOString().slice(0, 10);
  const fut = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10);
  assert.equal((await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-cama', day: far, done: true })).status, 400);
  assert.equal((await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-cama', day: fut, done: true })).status, 400);
  assert.equal((await call(tablet, 'POST', '/api/routines/check', { stepId: 'no-existe', day: today, done: true })).status, 404);

  // La tablet marca pasos pero no crea, edita ni borra rutinas.
  assert.equal((await call(tablet, 'PUT', '/api/routines/r-tablet', { memberId: magnolia, title: 'X', steps: [] })).status, 403);
  assert.equal((await call(tablet, 'DELETE', '/api/routines/r-manana')).status, 403);
  assert.equal((await call(member, 'PUT', '/api/routines/r-adulto', { memberId: magnolia, title: 'Tarde', period: 'afternoon', steps: [] })).status, 200);
  await call(member, 'DELETE', '/api/routines/r-adulto');

  // Editar reemplaza los pasos en el orden recibido.
  await call(admin, 'PUT', '/api/routines/r-manana', {
    memberId: magnolia, title: 'Mañana', period: 'morning', bonus: 2,
    steps: [{ id: 'st-dientes', title: 'Dientes', stars: 2 }, { id: 'st-cama', title: 'Levantarse', stars: 1 }, { id: 'st-ropa', title: 'Vestirse', stars: 1 }],
  });
  d = (await call(admin, 'GET', '/api/routines')).body;
  assert.deepEqual(d.steps.map((s: any) => s.id), ['st-dientes', 'st-cama', 'st-ropa']);
  assert.ok(d.checks.some((c: any) => c.step_id === 'st-cama'), 'lo ya marcado de un paso que sigue no se pierde');
});

test('objetivo semanal: premio al llegar y se quita si se deshace', async () => {
  const s = (await call(admin, 'GET', '/api/bootstrap')).body.settings;
  assert.equal((await call(admin, 'PUT', '/api/settings', { ...s, stars: { ...s.stars, weeklyGoals: { [magnolia]: 4 }, goalBonus: 5 } })).status, 200);
  // Lleva 1 en la semana. Marcar dientes (2) + ropa (1) = 4 → objetivo cumplido (y además rutina completa).
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-dientes', day: today, done: true });
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-ropa', day: today, done: true });
  let d = (await call(tablet, 'GET', '/api/routines')).body;
  const goal = d.log.filter((l: any) => l.source === 'goal');
  assert.equal(goal.length, 1);
  assert.equal(d.stars.find((x: any) => x.member_id === magnolia).balance, 1 + 2 + 1 + 2 + 5);
  assert.equal(d.stars.find((x: any) => x.member_id === magnolia).week, 6, 'el premio no cuenta para la semana');

  // Deshacer pasos hasta quedar por debajo del objetivo lo quita.
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'st-dientes', day: today, done: false });
  d = (await call(tablet, 'GET', '/api/routines')).body;
  assert.equal(d.log.filter((l: any) => l.source === 'goal').length, 0);
  assert.equal(d.stars.find((x: any) => x.member_id === magnolia).balance, 2);
  // Las pruebas siguientes van sin objetivo.
  await call(admin, 'PUT', '/api/settings', { ...s, stars: { ...s.stars, weeklyGoals: {} } });
});

test('tareas con estrellas: completar suma, reabrir resta, un reintento no duplica', async () => {
  const put = await call(admin, 'PUT', '/api/tasks/t-juguetes', { title: 'Ordenar los juguetes', memberId: magnolia, dueDate: today, repeat: 'daily', stars: 3 });
  assert.equal(put.status, 200);
  assert.equal(put.body.stars, 3);
  const before = (await call(admin, 'GET', '/api/routines')).body.stars.find((x: any) => x.member_id === magnolia).balance;
  await call(tablet, 'POST', '/api/tasks/t-juguetes/complete', { due: today });
  await call(tablet, 'POST', '/api/tasks/t-juguetes/complete', { due: today }); // reintento sin conexión
  let bal = (await call(admin, 'GET', '/api/routines')).body.stars.find((x: any) => x.member_id === magnolia).balance;
  assert.equal(bal, before + 3);
  const tasks = (await call(admin, 'GET', '/api/tasks')).body;
  assert.equal(tasks.log.find((l: any) => l.task_id === 't-juguetes').stars, 3);
  await call(admin, 'POST', '/api/tasks/t-juguetes/reopen', {});
  bal = (await call(admin, 'GET', '/api/routines')).body.stars.find((x: any) => x.member_id === magnolia).balance;
  assert.equal(bal, before);
  assert.equal((await call(admin, 'PUT', '/api/tasks/t-x', { title: 'X', stars: 99 })).status, 400);
});

test('recompensas: canje con saldo, sin saldo, reintento y deshacer', async () => {
  // Saldo actual: 2. Se dan 10 a mano (solo adultos).
  assert.equal((await call(tablet, 'POST', '/api/stars', { memberId: magnolia, delta: 10, reason: 'Ayudó en casa', ref: 'man-1' })).status, 403);
  assert.equal((await call(member, 'POST', '/api/stars', { memberId: magnolia, delta: 10, reason: 'Ayudó en casa', ref: 'man-1' })).status, 200);
  await call(member, 'POST', '/api/stars', { memberId: magnolia, delta: 10, reason: 'Ayudó en casa', ref: 'man-1' }); // mismo ref
  let d = (await call(admin, 'GET', '/api/routines')).body;
  assert.equal(d.stars.find((x: any) => x.member_id === magnolia).balance, 12);

  assert.equal((await call(tablet, 'PUT', '/api/rewards/w-helado', { memberId: magnolia, title: 'Helado', icon: '🍦', cost: 10 })).status, 403);
  assert.equal((await call(admin, 'PUT', '/api/rewards/w-helado', { memberId: magnolia, title: 'Helado', icon: '🍦', cost: 10 })).status, 200);
  assert.equal((await call(admin, 'PUT', '/api/rewards/w-plaza', { memberId: null, title: 'Plaza', cost: 50 })).status, 200);

  // Canje desde la tablet (sí puede), con reintento.
  assert.equal((await call(tablet, 'POST', '/api/rewards/w-helado/redeem', { memberId: magnolia, ref: 'canje-1' })).status, 200);
  assert.equal((await call(tablet, 'POST', '/api/rewards/w-helado/redeem', { memberId: magnolia, ref: 'canje-1' })).status, 200);
  d = (await call(admin, 'GET', '/api/routines')).body;
  assert.equal(d.stars.find((x: any) => x.member_id === magnolia).balance, 2);
  const sinSaldo = await call(tablet, 'POST', '/api/rewards/w-plaza/redeem', { memberId: magnolia, ref: 'canje-2' });
  assert.equal(sinSaldo.status, 400);
  assert.match(sinSaldo.body.error, /Faltan 48 estrellas/);

  // Deshacer el canje (solo adultos) devuelve las estrellas.
  const entry = d.log.find((l: any) => l.source === 'reward');
  assert.equal((await call(tablet, 'DELETE', `/api/stars/${entry.id}`)).status, 403);
  assert.equal((await call(admin, 'DELETE', `/api/stars/${entry.id}`)).status, 200);
  d = (await call(admin, 'GET', '/api/routines')).body;
  assert.equal(d.stars.find((x: any) => x.member_id === magnolia).balance, 12);

  // Deshacer un paso marcado también lo desmarca.
  const step = d.log.find((l: any) => l.source === 'step' && l.reason === 'Vestirse');
  await call(admin, 'DELETE', `/api/stars/${step.id}`);
  d = (await call(admin, 'GET', '/api/routines')).body;
  assert.ok(!d.checks.some((c: any) => c.step_id === 'st-ropa' && c.day === today));

  // El respaldo incluye todo.
  const exp = (await call(admin, 'GET', '/api/export')).body;
  assert.ok(exp.routines.length && exp.rewards.length && exp.starLog.length);

  // Borrar la rutina se lleva sus pasos.
  await call(admin, 'DELETE', '/api/routines/r-manana');
  d = (await call(admin, 'GET', '/api/routines')).body;
  assert.equal(d.routines.length + d.steps.length, 0);
});

test('configuración: valores nuevos con defaults y un dispositivo viejo no los borra', async () => {
  const s = (await call(admin, 'GET', '/api/bootstrap')).body.settings;
  assert.equal(s.automations.morningTime, '07:30');
  assert.equal(s.modules.assistant, true);
  const put = await call(admin, 'PUT', '/api/settings', { ...s, automations: { ...s.automations, summaryTime: '07:00', shoppingFromMenu: true } });
  assert.equal(put.status, 200);
  const { automations: _a, stars: _s, ...old } = put.body;
  const again = (await call(admin, 'PUT', '/api/settings', old)).body;
  assert.equal(again.automations.summaryTime, '07:00');
  assert.equal(again.stars.goalBonus, 5);
  assert.equal((await call(admin, 'PUT', '/api/settings', { ...s, automations: { ...s.automations, morningTime: '25:00' } })).status, 400);
});

test('automatizaciones del servidor: súper desde el menú y regalo de cumpleaños (una sola vez)', async () => {
  process.env.DATABASE_URL = DB;
  const auto = await import('../src/automations.ts');
  const { weekStart } = await import('../src/routines.ts');
  const next = new Date(Date.parse(weekStart(today)) + 7 * 864e5).toISOString().slice(0, 10);

  await call(admin, 'PUT', '/api/shopping/lists/super', { name: 'Súper', icon: '🛒' });
  await call(admin, 'PUT', '/api/shopping/items/i-pan', { listId: 'super', name: 'Pan' });
  await call(admin, 'PUT', '/api/meals/saved/m-milanesa', { name: 'Milanesas', ingredients: ['Carne', 'Pan', 'Huevos'] });
  await call(admin, 'PUT', '/api/meals/plan', { day: next, slot: 'cena', text: 'Milanesas', mealId: 'm-milanesa' });
  await call(admin, 'PUT', '/api/meals/plan', { day: next, slot: 'almuerzo', text: 'Milanesas', mealId: 'm-milanesa' });
  assert.equal(await auto.shoppingFromMenu(next), 2, 'Carne y Huevos; el pan ya estaba y no se repite');
  const items = (await call(admin, 'GET', '/api/shopping')).body.items.map((i: any) => i.name).sort();
  assert.deepEqual(items, ['Carne', 'Huevos', 'Pan']);

  const bday = new Date(Date.parse(today) + 3 * 864e5).toISOString().slice(5, 10);
  await call(admin, 'PUT', '/api/special/sp-abu', { title: 'Abuela', kind: 'birthday', date: `1958-${bday}`, yearly: true });
  await call(admin, 'PUT', '/api/special/sp-lejos', { title: 'Tío', kind: 'birthday', date: `1970-${new Date(Date.parse(today) + 40 * 864e5).toISOString().slice(5, 10)}`, yearly: true });
  assert.equal(await auto.birthdayTasks(today, 7), 1);
  assert.equal(await auto.birthdayTasks(today, 7), 0, 'no se repite');
  const t = (await call(admin, 'GET', '/api/tasks')).body.tasks.find((x: any) => x.title === 'Regalo para Abuela');
  assert.ok(t, 'se creó la tarea del regalo');
  assert.equal(t.icon, '🎁');
});

test('asistente con IA: interpreta texto e imagen, ideas de comidas, sin exponer la clave', async () => {
  const boot = (await call(admin, 'GET', '/api/bootstrap')).body;
  assert.equal(boot.ai, true);
  assert.equal(boot.aiStatus, 'ok', 'la clave se verificó al arrancar');
  assert.ok(logs.join('').includes('IA: clave verificada'));
  assert.ok(!logs.join('').includes(GOOD_KEY), 'la clave nunca aparece en los registros');
  assert.ok(!JSON.stringify(boot).includes(GOOD_KEY));

  const r = await call(tablet, 'POST', '/api/assistant/parse', { text: 'Mañana Magnolia tiene pediatra a las 16:30' });
  assert.equal(r.status, 200);
  assert.equal(r.body.source, 'ai');
  assert.equal(r.body.events[0].title, 'Pediatra');
  assert.equal(r.body.events[0].startTime, '16:30');
  const sent = aiRequests.filter((x) => x.path.startsWith('/v1/messages')).at(-1)!;
  assert.equal(sent.body.model, 'claude-haiku-5-5');
  assert.match(JSON.stringify(sent.body), /Magnolia/, 'se mandan los nombres de los integrantes');

  const img = await call(member, 'POST', '/api/assistant/parse', { image: { mediaType: 'image/jpeg', data: Buffer.from('jpeg').toString('base64') } });
  assert.equal(img.status, 200);
  const sentImg = aiRequests.filter((x) => x.path.startsWith('/v1/messages')).at(-1)!;
  assert.ok(JSON.stringify(sentImg.body.messages).includes('"type":"image"'));

  assert.equal((await call(member, 'POST', '/api/assistant/parse', { text: '  ' })).status, 400);
  assert.equal((await call(member, 'POST', '/api/assistant/parse', { image: { mediaType: 'image/bmp', data: 'AAAA' } })).status, 400);

  const meals = await call(member, 'POST', '/api/assistant/meal-ideas', { count: 3 });
  assert.equal(meals.status, 200);
  assert.equal(meals.body.ideas[0].name, 'Ensalada de quinoa');

  // Tope diario (en esta prueba, 5): ya van 3; la 6.ª se rechaza.
  await call(member, 'POST', '/api/assistant/parse', { text: 'hola' });
  await call(member, 'POST', '/api/assistant/parse', { text: 'hola' });
  const capped = await call(member, 'POST', '/api/assistant/parse', { text: 'hola' });
  assert.equal(capped.status, 429);
  assert.match(capped.body.error, /límite diario/);
});

test('asistente sin clave: la app sigue funcionando y la IA responde 501', async () => {
  const boot = (await call(adminNoAi, 'GET', '/api/bootstrap')).body;
  assert.equal(boot.ai, false);
  assert.equal(boot.aiStatus, 'none');
  const r = await call(adminNoAi, 'POST', '/api/assistant/parse', { text: 'Mañana pediatra' });
  assert.equal(r.status, 501);
  assert.match(r.body.error, /ANTHROPIC_API_KEY/);
});

test('clave inválida: se detecta sin registrar la clave', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-ant-usr-clave-equivocada';
  process.env.ANTHROPIC_BASE_URL = `http://localhost:${AI_PORT}`;
  const out: string[] = [];
  const warn = console.warn;
  console.warn = (...a: unknown[]) => out.push(a.join(' '));
  try {
    const { checkAiKey } = await import('../src/ai.ts');
    assert.equal(await checkAiKey(), 'invalid');
  } finally {
    console.warn = warn;
  }
  assert.match(out.join(''), /falló \(401\)/);
  assert.ok(!out.join('').includes('clave-equivocada'));
});
