// Notificaciones al celular (Web Push), de punta a punta: un servicio de avisos simulado recibe los pedidos
// firmados y cifrados como lo harían Apple o Google, y la prueba los descifra con las claves del "celular".
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import pg from 'pg';
// @ts-expect-error: sin tipos
import ece from 'http_ece';
import { MockGoogle } from './mock-google.js';

const DB_NAME = 'cal_notify_test';
const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, `/${DB_NAME}`);
const PORT = 8121;
const MOCK = 9501;
const PUSH = 9502;
const TZ = 'America/Argentina/Buenos_Aires';
const google = new MockGoogle();
let server: ChildProcess;
let pushSrv: Server;
const logs: string[] = [];

type Jar = { cookie: string };
const admin: Jar = { cookie: '' }; // Hernán (admin@test.com)
const juli: Jar = { cookie: '' }; // Julieta (juli@test.com)
const tablet: Jar = { cookie: '' };

async function call(jar: Jar, method: string, path: string, body?: unknown, ua?: string) {
  const r = await fetch(`http://localhost:${PORT}${path}`, {
    method,
    headers: { cookie: jar.cookie, 'x-requested-with': 'calendario', ...(ua ? { 'user-agent': ua } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && sc.startsWith('cf_session=')) jar.cookie = sc.split(';')[0];
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

// ---- "Celulares" simulados: cada uno tiene sus claves y una dirección en el servicio de avisos ----
interface Phone { name: string; ecdh: ReturnType<typeof createECDH>; auth: Buffer; inbox: any[]; headers: any[]; gone?: boolean; failOnce?: boolean }
const phones = new Map<string, Phone>();
function phone(name: string): Phone {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const p = { name, ecdh, auth: randomBytes(16), inbox: [], headers: [] };
  phones.set(name, p);
  return p;
}
const subOf = (p: Phone) => ({
  endpoint: `http://localhost:${PUSH}/push/${p.name}`,
  keys: { p256dh: p.ecdh.getPublicKey('base64url'), auth: p.auth.toString('base64url') },
});
const run = (now?: Date) => call(admin, 'POST', '/api/test/notify/run', now ? { now: now.toISOString() } : {});
const take = (p: Phone) => p.inbox.splice(0);

const hernanPhone = phone('hernan');
const juliPhone = phone('juli');
const juliIpad = phone('juli-ipad');

function local(d: Date) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

before(async () => {
  pushSrv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const name = req.url!.split('/').pop()!;
      const p = phones.get(name);
      if (!p || p.gone) return res.writeHead(410).end();
      if (p.failOnce) {
        p.failOnce = false;
        return res.writeHead(503).end();
      }
      // Lo mismo que exige Apple: firma VAPID con "sub" y cuerpo cifrado aes128gcm.
      assert.match(String(req.headers.authorization), /^vapid t=.+, k=.+/);
      assert.equal(req.headers['content-encoding'], 'aes128gcm');
      const plain = ece.decrypt(Buffer.concat(chunks), { version: 'aes128gcm', privateKey: p.ecdh, authSecret: p.auth });
      p.inbox.push(JSON.parse(plain.toString('utf8')));
      p.headers.push(req.headers);
      res.writeHead(201).end();
    });
  }).listen(PUSH);

  const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await a.query(`CREATE DATABASE ${DB_NAME}`);
  await a.end();

  google.addCalendar('hernan@gmail.com', 'Hernán', 'owner', true);
  google.put('hernan@gmail.com', { id: 'viejo', summary: 'Evento que ya existía', start: { dateTime: new Date(Date.now() + 864e5).toISOString() }, end: { dateTime: new Date(Date.now() + 864e5 + 3600e3).toISOString() } });
  await google.start(MOCK);

  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: {
      ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test',
      GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret',
      GOOGLE_API_BASE: `http://localhost:${MOCK}/calendar/v3`, GOOGLE_TOKEN_URL: `http://localhost:${MOCK}/token`,
      ANTHROPIC_API_KEY: '', NOTIFY_BATCH_MS: '600000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout!.on('data', (d) => logs.push(String(d)));
  server.stderr!.on('data', (d) => logs.push(String(d)));
  for (let i = 0; i < 80; i++) {
    if (await fetch(`http://localhost:${PORT}/api/health`).then((r) => r.ok).catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await call(admin, 'POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  await call(juli, 'POST', '/api/test/login', { email: 'juli@test.com', role: 'member' });
  const code = (await call(admin, 'POST', '/api/devices/pair-code', {})).body.code;
  assert.equal((await call(tablet, 'POST', '/api/auth/pair', { code, name: 'Tablet cocina' })).status, 200);

  const { encrypt } = await import('../src/crypto.js');
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  await c.query(`INSERT INTO google_accounts (email, refresh_token_enc, scopes) VALUES ('hernan@gmail.com', $1, 'x')`, [encrypt('rt-1')]);
  await c.end();
});

after(async () => {
  server?.kill();
  pushSrv?.close();
  await google.stop();
});

test('el servidor genera sus claves solo y avisa que está listo', async () => {
  const info = (await call(admin, 'GET', '/api/notifications')).body;
  assert.equal(info.available, true);
  assert.match(info.publicKey, /^[A-Za-z0-9_-]{80,}$/);
  assert.ok(logs.join('').includes('Notificaciones: listas'), logs.join(''));
});

test('la tablet del hogar no puede recibir avisos', async () => {
  assert.equal((await call(tablet, 'GET', '/api/notifications')).body.available, false);
  assert.equal((await call(tablet, 'POST', '/api/notifications/subscribe', subOf(phone('tablet')))).status, 403);
});

test('cada persona activa los avisos en sus dispositivos y recibe el de prueba', async () => {
  assert.equal((await call(admin, 'POST', '/api/notifications/test')).status, 400); // todavía no activó
  assert.equal((await call(admin, 'POST', '/api/notifications/subscribe', subOf(hernanPhone), 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).status, 200);
  assert.equal((await call(juli, 'POST', '/api/notifications/subscribe', subOf(juliPhone))).status, 200);
  const r = await call(admin, 'POST', '/api/notifications/test');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(take(hernanPhone)[0].title, '🔔 ¡Listo!');
  assert.equal(hernanPhone.headers[0].urgency, 'high');
  assert.equal(take(juliPhone).length, 0);
  // Julieta dice quién es (para las tareas).
  const info = (await call(juli, 'GET', '/api/notifications')).body;
  assert.equal(info.endpoints.length, 1);
  assert.equal(info.prefs.reminder, 30);
  assert.equal(info.prefs.quiet, true);
  // Sin "no molestar" para que la prueba no dependa de la hora en que corre.
  assert.equal(info.prefs.morning, true);
  assert.equal(info.prefs.shoppingPending, true);
  // Sin "no molestar" ni resúmenes diarios para que la prueba no dependa de la hora en que corre
  // (los resúmenes tienen su propia prueba).
  const prefs = { ...info.prefs, quiet: false, morning: false, shoppingPending: false };
  assert.equal((await call(juli, 'PUT', '/api/notifications/prefs', { prefs, memberId: 2 })).status, 200);
  assert.equal((await call(admin, 'PUT', '/api/notifications/prefs', { prefs, memberId: 1 })).status, 200);
});

test('compras: varias cosas seguidas llegan en un solo aviso, y no a quien las agregó', async () => {
  for (const [i, name] of ['Leche', 'Pan', 'Yerba', 'Tomates', 'Queso', 'Café'].entries()) {
    await call(admin, 'PUT', `/api/shopping/items/item-${i}`, { listId: 'super', name, qty: i === 0 ? '2' : '' });
  }
  // Editar o tildar algo que ya estaba no es una novedad.
  await call(admin, 'PUT', '/api/shopping/items/item-1', { listId: 'super', name: 'Pan', checked: true });
  await run();
  const got = take(juliPhone);
  assert.equal(got.length, 1);
  assert.equal(got[0].title, '🛒 Supermercado: cosas nuevas');
  assert.equal(got[0].body, '2 Leche\nPan\nYerba\nTomates\ny 2 más · admin');
  assert.equal(got[0].url, '/compras');
  assert.equal(take(hernanPhone).length, 0);
});

test('tareas: avisa a quien se la asignan (y las de todos a todos)', async () => {
  await call(admin, 'PUT', '/api/tasks/t-hernan', { title: 'Pagar luz', memberId: 1 });
  await run();
  assert.equal(take(juliPhone).length, 0);
  await call(admin, 'PUT', '/api/tasks/t-juli', { title: 'Llevar el auto al service', memberId: 2, dueDate: '2026-12-10' });
  await run();
  const got = take(juliPhone);
  assert.equal(got.length, 1);
  assert.equal(got[0].title, '✅ Tarea para Julieta');
  assert.match(got[0].body, /^Llevar el auto al service · para el .*10.* · admin$/);
  // Editar sin cambiar de responsable no avisa de nuevo.
  await call(admin, 'PUT', '/api/tasks/t-juli', { title: 'Llevar el auto al service (lunes)', memberId: 2 });
  await call(juli, 'PUT', '/api/tasks/t-todos', { title: 'Ordenar el garage' });
  await run();
  assert.equal(take(juliPhone).length, 0);
  assert.equal(take(hernanPhone)[0].title, '✅ Tarea nueva');
});

let calId: number;
test('calendario: la primera sincronización no avisa; un evento nuevo desde la app sí (una sola vez)', async () => {
  await call(admin, 'POST', '/api/accounts/1/refresh');
  calId = (await call(admin, 'GET', '/api/bootstrap')).body.calendars[0].id;
  assert.equal((await call(admin, 'PATCH', `/api/calendars/${calId}`, { enabled: true, memberId: 1 })).body.syncError, null);
  await run();
  assert.equal(take(juliPhone).length + take(hernanPhone).length, 0);

  const start = local(new Date(Date.now() + 3 * 3600e3));
  const end = local(new Date(Date.now() + 4 * 3600e3));
  const r = await call(admin, 'POST', '/api/events', { calendarId: calId, summary: 'Pediatra', allDay: false, startDate: start.date, endDate: end.date, startTime: start.time, endTime: end.time });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await call(admin, 'POST', '/api/sync'); // el eco desde Google no es otra novedad
  await run();
  const got = take(juliPhone);
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.equal(got[0].title, '📅 Nuevo evento');
  assert.match(got[0].body, new RegExp(`^Pediatra · .*${start.time} · admin$`));
  assert.equal(take(hernanPhone).length, 0);
});

test('calendario: los cambios hechos en Google Calendar también avisan, a todos', async () => {
  google.put('hernan@gmail.com', { id: 'viejo', summary: 'Evento que ya existía (cambiado)' });
  google.put('hernan@gmail.com', { id: 'nuevo-g', summary: 'Cumple de Tomi', start: { date: '2026-12-20' }, end: { date: '2026-12-21' } });
  await call(admin, 'POST', '/api/sync');
  await run();
  for (const p of [juliPhone, hernanPhone]) {
    const got = take(p);
    assert.equal(got.length, 1);
    assert.equal(got[0].title, '📅 Cambios en el calendario');
    assert.match(got[0].body, /Evento que ya existía \(cambiado\)/);
    assert.match(got[0].body, /Cumple de Tomi · dom.? 20 dic/);
    assert.match(got[0].body, /· Google Calendar$/);
  }
  // Un cambio sin importancia (solo el etag) no avisa.
  google.put('hernan@gmail.com', { id: 'viejo' });
  await call(admin, 'POST', '/api/sync');
  await run();
  assert.equal(take(juliPhone).length, 0);

  google.cancel('hernan@gmail.com', 'nuevo-g');
  await call(admin, 'POST', '/api/sync');
  await run();
  const del = take(juliPhone);
  assert.equal(del[0].title, '🗑️ Evento borrado');
  assert.equal(take(hernanPhone)[0].title, '🗑️ Evento borrado');
});

test('calendario: borrar desde la app avisa a los demás', async () => {
  const evs = (await call(admin, 'GET', `/api/events?start=${new Date().toISOString()}&end=${new Date(Date.now() + 5 * 864e5).toISOString()}`)).body.events;
  const ped = evs.find((e: any) => e.summary === 'Pediatra');
  assert.equal((await call(juli, 'DELETE', `/api/events/${ped.id}`)).status, 200);
  await call(admin, 'POST', '/api/sync');
  await run();
  const got = take(hernanPhone);
  assert.equal(got.length, 1);
  assert.match(got[0].body, /^Pediatra · .* · juli$/);
  assert.equal(take(juliPhone).length, 0);
});

test('recordatorio antes de que empiece un evento (una sola vez)', async () => {
  // Julieta prefiere 15 minutos: todavía no le toca. Hernán usa los 30 de fábrica.
  const prefs = (await call(juli, 'GET', '/api/notifications')).body.prefs;
  await call(juli, 'PUT', '/api/notifications/prefs', { prefs: { ...prefs, reminder: 15 }, memberId: 2 });
  const s = new Date(Math.ceil((Date.now() + 25 * 60e3) / 60e3) * 60e3);
  google.put('hernan@gmail.com', { id: 'reunion', summary: 'Reunión del colegio', location: 'Escuela', start: { dateTime: s.toISOString() }, end: { dateTime: new Date(s.getTime() + 3600e3).toISOString() } });
  await call(admin, 'POST', '/api/sync');
  await run();
  const got = take(hernanPhone).filter((x) => x.title.startsWith('⏰'));
  assert.equal(got.length, 1);
  assert.equal(got[0].title, '⏰ Reunión del colegio');
  assert.match(got[0].body, /^En 2\d minutos · Escuela$/);
  assert.equal(take(juliPhone).filter((x) => x.title.startsWith('⏰')).length, 0);
  await run();
  assert.equal(take(hernanPhone).length, 0);
  await run(new Date(s.getTime() - 14 * 60e3));
  assert.match(take(juliPhone)[0].body, /^En 14 minutos/);
});

test('Magnolia: rutina completada y premio canjeado desde la tablet', async () => {
  await call(admin, 'PUT', '/api/routines/r-noche', {
    memberId: 3, title: 'Rutina de la noche', icon: '🌙', period: 'night', bonus: 2,
    steps: [{ id: 'p-dientes', title: 'Dientes', icon: '🪥', stars: 1 }, { id: 'p-pijama', title: 'Pijama', icon: '👕', stars: 1 }],
  });
  const today = (await call(tablet, 'GET', '/api/routines')).body.today;
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'p-dientes', day: today, done: true });
  await run();
  assert.equal(take(juliPhone).length, 0); // todavía falta un paso
  const r = await call(tablet, 'POST', '/api/routines/check', { stepId: 'p-pijama', day: today, done: true });
  assert.equal(r.body.complete, true);
  assert.equal(r.body.news, undefined);
  await call(tablet, 'POST', '/api/routines/check', { stepId: 'p-pijama', day: today, done: true }); // reintento
  await run();
  for (const p of [juliPhone, hernanPhone]) {
    const got = take(p);
    assert.equal(got.length, 1);
    assert.equal(got[0].title, '🌙 ¡Magnolia completó Rutina de la noche!');
    assert.equal(got[0].body, 'Ya tiene 4 ⭐ en total.');
  }
  await call(admin, 'PUT', '/api/rewards/helado', { memberId: 3, title: 'Helado', icon: '🍦', cost: 3 });
  assert.equal((await call(tablet, 'POST', '/api/rewards/helado/redeem', { memberId: 3, ref: 'canje-1' })).status, 200);
  await run();
  const got = take(juliPhone);
  assert.equal(got[0].title, '🍦 Magnolia canjeó un premio');
  assert.equal(got[0].body, 'Helado por 3 ⭐ (le quedan 1).');
});

test('cumpleaños: el mismo día y un día antes, a la mañana', async () => {
  const now = new Date();
  const today = local(now).date;
  const tomorrow = local(new Date(now.getTime() + 864e5)).date;
  await call(admin, 'PUT', '/api/special/cumple-juli', { title: 'Julieta', kind: 'birthday', date: `1990-${tomorrow.slice(5)}`, yearly: true });
  await call(admin, 'PUT', '/api/special/aniv', { title: 'Aniversario', kind: 'anniversary', date: `2015-${today.slice(5)}`, yearly: true });
  await run(new Date(`${today}T06:00:00-03:00`)); // manda lo pendiente (a esa hora todavía no tocan las fechas)
  take(juliPhone);
  take(hernanPhone);
  // A las 7 todavía no; a las 9 sí.
  const at = (hm: string) => new Date(`${today}T${hm}:00-03:00`);
  await run(at('07:00'));
  assert.equal(take(hernanPhone).length, 0);
  await run(at('09:05'));
  const got = take(hernanPhone).map((x) => `${x.title} | ${x.body}`).sort();
  assert.deepEqual(got, ['💐 ¡Hoy! Aniversario | Es hoy. Cumplen ' + (Number(today.slice(0, 4)) - 2015) + ' años.', '🎂 Cumpleaños de Julieta | Es mañana. Cumple ' + (Number(tomorrow.slice(0, 4)) - 1990) + ' años.'].sort());
  await run(at('10:00'));
  assert.equal(take(hernanPhone).length, 0);
});

test('resumen del día a la mañana y compras pendientes, una vez por día', async () => {
  const prefs = (await call(admin, 'GET', '/api/notifications')).body.prefs;
  await call(admin, 'PUT', '/api/notifications/prefs', { prefs: { ...prefs, allDayReminder: false, morning: true, morningTime: '07:30', shoppingPending: true, shoppingTime: '18:00' }, memberId: 1 });
  const today = local(new Date()).date;
  const at = (hm: string) => new Date(`${today}T${hm}:00-03:00`);
  google.put('hernan@gmail.com', { id: 'gym', summary: 'Gimnasio', start: { dateTime: `${today}T09:00:00-03:00` }, end: { dateTime: `${today}T10:00:00-03:00` } });
  const yesterday = local(new Date(Date.now() - 864e5)).date;
  google.put('hernan@gmail.com', { id: 'guardia', summary: 'Guardia', start: { dateTime: `${yesterday}T23:00:00-03:00` }, end: { dateTime: `${today}T02:00:00-03:00` } });
  google.put('hernan@gmail.com', { id: 'feria', summary: 'Feria del libro', start: { date: today }, end: { date: local(new Date(Date.now() + 2 * 864e5)).date } });
  await call(admin, 'POST', '/api/sync');
  await run(at('06:00'));
  take(hernanPhone);
  take(juliPhone);
  await run(at('07:00'));
  assert.equal(take(hernanPhone).length, 0);
  await run(at('07:31'));
  const m = take(hernanPhone);
  assert.equal(m.length, 1, JSON.stringify(m));
  assert.match(m[0].title, /^☀️ Hoy: \d+ eventos$/);
  assert.match(m[0].body, /^Todo el día: Feria del libro\n/);
  assert.match(m[0].body, /09:00 Gimnasio/);
  assert.match(m[0].body, /Hasta las 02:00: Guardia/); // empezó ayer y sigue hoy
  assert.equal(m[0].url, '/calendario');
  await run(at('08:00'));
  const again = take(hernanPhone);
  assert.equal(again.length, 0, JSON.stringify(again)); // una sola vez por día
  assert.equal(take(juliPhone).filter((x) => x.title.startsWith('☀️')).length, 0); // Julieta lo tiene apagado

  await run(at('18:05'));
  const c = take(hernanPhone);
  assert.equal(c.length, 1);
  assert.match(c[0].title, /^🛒 Faltan comprar \d+ cosas$/);
  assert.match(c[0].body, /Leche/);
  assert.doesNotMatch(c[0].body, /Pan/); // ya estaba tildado
  await run(at('19:00'));
  const again2 = take(hernanPhone);
  assert.equal(again2.length, 0, JSON.stringify(again2));
});

test('preferencias: quien apaga un tipo de aviso deja de recibirlo', async () => {
  take(juliPhone);
  const prefs = (await call(juli, 'GET', '/api/notifications')).body.prefs;
  await call(juli, 'PUT', '/api/notifications/prefs', { prefs: { ...prefs, shopping: false, quiet: false }, memberId: 2 });
  await call(admin, 'PUT', '/api/shopping/items/item-x', { listId: 'super', name: 'Fideos' });
  await run();
  assert.equal(take(juliPhone).length, 0);
});

test('calendario: cambiar solo cómo se repite un evento también avisa', async () => {
  const s = new Date(Date.now() + 2 * 864e5);
  google.put('hernan@gmail.com', { id: 'natacion', summary: 'Natación', start: { dateTime: s.toISOString() }, end: { dateTime: new Date(s.getTime() + 3600e3).toISOString() }, recurrence: ['RRULE:FREQ=WEEKLY'] });
  await call(admin, 'POST', '/api/sync');
  await run();
  assert.equal(take(hernanPhone)[0]?.title, '📅 Nuevo evento');
  google.put('hernan@gmail.com', { id: 'natacion', recurrence: ['RRULE:FREQ=DAILY'] });
  await call(admin, 'POST', '/api/sync');
  await run();
  const got = take(hernanPhone);
  assert.equal(got.length, 1);
  assert.equal(got[0].title, '✏️ Evento cambiado');
  assert.match(got[0].body, /^Natación \(se repite\)/);
});

test('un recordatorio que no se pudo entregar se reintenta', async () => {
  const s = new Date(Math.ceil((Date.now() + 22 * 60e3) / 60e3) * 60e3);
  google.put('hernan@gmail.com', { id: 'dentista', summary: 'Dentista', start: { dateTime: s.toISOString() }, end: { dateTime: new Date(s.getTime() + 3600e3).toISOString() } });
  await call(admin, 'POST', '/api/sync');
  await run(new Date(Date.now() - 3600e3)); // manda la novedad; a esa hora todavía no tocaba el recordatorio
  take(hernanPhone);
  hernanPhone.failOnce = true; // el servicio de avisos responde 503 una vez
  await run();
  assert.equal(take(hernanPhone).length, 0);
  await run();
  const got = take(hernanPhone);
  assert.equal(got.length, 1);
  assert.equal(got[0].title, '⏰ Dentista');
  await run();
  assert.equal(take(hernanPhone).length, 0);
});

test('varios dispositivos por persona; un dispositivo dado de baja se borra solo', async () => {
  await call(juli, 'POST', '/api/notifications/subscribe', subOf(juliIpad));
  await call(admin, 'PUT', '/api/tasks/t-juli-2', { title: 'Comprar regalo', memberId: 2 });
  juliPhone.gone = true; // desinstaló la app en el celular
  await run();
  assert.equal(take(juliIpad).length, 1);
  const info = (await call(juli, 'GET', '/api/notifications')).body;
  assert.equal(info.devices, 1);
  // Cerrar sesión deja de mandar avisos a ese dispositivo.
  const juliIpadJar = { cookie: juli.cookie };
  await call(juliIpadJar, 'POST', '/api/auth/logout');
  await call(admin, 'PUT', '/api/tasks/t-juli-3', { title: 'Otra tarea', memberId: 2 });
  await run();
  assert.equal(take(juliIpad).length, 0);
});
