// Etapa 2: tareas, compras, menú semanal, fechas especiales y compatibilidad de la configuración.
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import pg from 'pg';
import { nextDue } from '../src/org.js';

const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, '/cal_org_test');
const PORT = 8093;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;
let cookie = '';
let db: pg.Client;

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, {
    method,
    headers: { cookie, 'x-requested-with': 'calendario', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  const admin = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS cal_org_test WITH (FORCE)');
  await admin.query('CREATE DATABASE cal_org_test');
  await admin.end();

  const startServer = async () => {
    server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stderr!.on('data', (d) => process.stderr.write(d));
    for (let i = 0; i < 60; i++) {
      if (await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  // Primer arranque: crea las tablas. Luego se deja la configuración como la guardaba la versión
  // anterior (sin `widgets` ni `modules.special`) y se vuelve a arrancar.
  await startServer();
  server.kill();
  await new Promise((r) => server.once('exit', r));
  db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE settings SET data = $1`, [
    {
      householdName: 'Casa Ojeda', timeZone: 'America/Argentina/Buenos_Aires', weather: { name: 'Buenos Aires', latitude: -34.6, longitude: -58.38 },
      syncIntervalSec: 120, dayStart: '07:00', nightStart: '23:00', modules: { tasks: true, shopping: false, meals: true, routines: true, photos: true }, showWeather: true,
    },
  ]);
  await startServer();
  await call('POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
});

after(async () => {
  server?.kill();
  await db?.end();
});

test('nextDue: siempre posterior a hoy y respeta el tipo de repetición', () => {
  assert.equal(nextDue('2026-11-30', 'daily', '2026-11-30'), '2026-12-01');
  assert.equal(nextDue('2026-11-20', 'weekly', '2026-11-30'), '2026-12-04');
  assert.equal(nextDue('2026-12-04', 'weekdays', '2026-12-04'), '2026-12-07'); // viernes → lunes
  assert.equal(nextDue('2026-01-31', 'monthly', '2026-01-31'), '2026-02-28');
  assert.equal(nextDue('2026-12-01', 'weekly', '2026-11-30'), '2026-12-08');
});

test('la configuración guardada por la versión anterior sigue funcionando', async () => {
  const boot = await call('GET', '/api/bootstrap');
  assert.equal(boot.status, 200);
  const s = boot.body.settings;
  assert.equal(typeof s.widgets.countdowns, 'boolean');
  assert.equal(s.modules.special, true);
  assert.equal(s.modules.shopping, false, 'se conserva lo guardado');
  assert.equal(s.householdName, 'Casa Ojeda');
  const put = await call('PUT', '/api/settings', { ...s, widgets: { ...s.widgets, holidays: false } });
  assert.equal(put.status, 200);
  const { widgets: _w, ...old } = put.body;
  const { special: _s, ...oldModules } = old.modules;
  const put2 = await call('PUT', '/api/settings', { ...old, modules: oldModules, householdName: 'Casa' });
  assert.equal(put2.status, 200);
  assert.equal(put2.body.widgets.holidays, false, 'un dispositivo viejo no borra los widgets');
  assert.equal(put2.body.householdName, 'Casa');
});

test('tareas: crear, completar, reabrir, repetitivas e historial', async () => {
  const v0 = (await call('GET', '/api/status')).body.orgVersion;
  const t = await call('PUT', '/api/tasks/tarea-basura', { title: 'Sacar la basura', memberId: 1, priority: 2, icon: '🗑️' });
  assert.equal(t.status, 200);
  assert.equal(t.body.status, 'open');
  assert.ok((await call('GET', '/api/status')).body.orgVersion > v0, 'cambia la versión para los demás dispositivos');

  // Repetir el mismo PUT (reenvío sin conexión) no duplica.
  await call('PUT', '/api/tasks/tarea-basura', { title: 'Sacar la basura', memberId: 1, priority: 2, icon: '🗑️' });
  let list = (await call('GET', '/api/tasks')).body;
  assert.equal(list.tasks.length, 1);

  const done = await call('POST', '/api/tasks/tarea-basura/complete', {});
  assert.equal(done.body.status, 'done');
  await call('POST', '/api/tasks/tarea-basura/complete', {}); // reintento
  list = (await call('GET', '/api/tasks')).body;
  assert.equal(list.log.length, 1);
  assert.equal(list.log[0].done_by, 'admin@test.com');

  const re = await call('POST', '/api/tasks/tarea-basura/reopen', {});
  assert.equal(re.body.status, 'open');
  assert.equal((await call('GET', '/api/tasks')).body.log.length, 0);

  // Repetitiva semanal: al completarla pasa a la semana siguiente y queda pendiente.
  const w = await call('PUT', '/api/tasks/tarea-plantas', { title: 'Regar plantas', repeat: 'weekly', dueDate: today });
  assert.equal(w.body.due_date, today);
  const wd = await call('POST', '/api/tasks/tarea-plantas/complete', { due: today });
  assert.equal(wd.body.status, 'open');
  assert.equal(wd.body.due_date, addDays(today, 7));
  // Reenvío del mismo "completar" (ya avanzó): no vuelve a avanzar.
  const again = await call('POST', '/api/tasks/tarea-plantas/complete', { due: today });
  assert.equal(again.body.due_date, addDays(today, 7));
  const undo = await call('POST', '/api/tasks/tarea-plantas/reopen', {});
  assert.equal(undo.body.due_date, today);

  // Sin fecha pero repetitiva: arranca hoy.
  const d = await call('PUT', '/api/tasks/tarea-cama', { title: 'Tender la cama', repeat: 'daily' });
  assert.equal(d.body.due_date, today);

  // Integrante inexistente: queda sin responsable en vez de fallar.
  const x = await call('PUT', '/api/tasks/tarea-x', { title: 'X', memberId: 999 });
  assert.equal(x.body.member_id, null);
  assert.equal((await call('DELETE', '/api/tasks/tarea-x')).status, 200);
  assert.equal((await call('PUT', '/api/tasks/tarea-y', { title: '' })).status, 400);
});

test('compras: listas, productos, comprados, habituales', async () => {
  let s = (await call('GET', '/api/shopping')).body;
  assert.equal(s.lists.length, 1, 'hay una lista inicial');
  const listId = s.lists[0].id;
  const first = await call('PUT', '/api/shopping/items/item-leche', { listId, name: 'Leche', qty: '2', category: 'lacteos' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  await call('PUT', '/api/shopping/items/item-leche', { listId, name: 'Leche', qty: '3', category: 'lacteos' });
  await call('PUT', '/api/shopping/items/item-pan', { listId, name: 'Pan', category: 'panaderia' });
  s = (await call('GET', '/api/shopping')).body;
  assert.equal(s.items.length, 2);
  assert.equal(s.items.find((i: any) => i.id === 'item-leche').qty, '3');
  assert.equal(s.catalog.find((c: any) => c.key === 'leche').uses, 1, 'editar no suma usos');

  const chk = await call('PUT', '/api/shopping/items/item-leche', { listId, name: 'Leche', qty: '3', category: 'lacteos', checked: true });
  assert.equal(chk.body.checked, true);
  assert.ok(chk.body.checked_at);
  const cleared = await call('POST', `/api/shopping/lists/${listId}/clear-checked`, {});
  assert.equal(cleared.body.removed, 1);
  // Volver a agregarla (desde habituales) suma un uso.
  await call('PUT', '/api/shopping/items/item-leche2', { listId, name: 'leche', category: 'lacteos' });
  s = (await call('GET', '/api/shopping')).body;
  assert.equal(s.catalog.find((c: any) => c.key === 'leche').uses, 2);

  // Otra lista; no se puede borrar la última.
  await call('PUT', '/api/shopping/lists/lista-ferreteria', { name: 'Ferretería', icon: '🔧' });
  await call('PUT', '/api/shopping/items/item-tornillos', { listId: 'lista-ferreteria', name: 'Tornillos' });
  assert.equal((await call('DELETE', '/api/shopping/lists/lista-ferreteria')).status, 200);
  s = (await call('GET', '/api/shopping')).body;
  assert.ok(!s.items.some((i: any) => i.list_id === 'lista-ferreteria'), 'se borran sus productos');
  assert.equal((await call('DELETE', `/api/shopping/lists/${listId}`)).status, 400);
  assert.equal((await call('PUT', '/api/shopping/items/item-z', { listId: 'no-existe', name: 'Z' })).status, 404);
  assert.equal((await call('PUT', '/api/shopping/items/item-z', { listId, name: 'Z', category: 'cualquiera' })).status, 400);
});

test('menú semanal y comidas guardadas', async () => {
  const meal = await call('PUT', '/api/meals/saved/comida-milanesas', { name: 'Milanesas con puré', emoji: '🍽️', slots: ['cena'], ingredients: ['Carne para milanesa', 'Pan rallado', 'Papas'] });
  assert.equal(meal.status, 200);
  await call('PUT', '/api/meals/plan', { day: today, slot: 'cena', text: 'Milanesas con puré', mealId: 'comida-milanesas' });
  await call('PUT', '/api/meals/plan', { day: today, slot: 'almuerzo', text: 'Fideos' });
  let m = (await call('GET', `/api/meals?start=${today}&end=${addDays(today, 7)}`)).body;
  assert.equal(m.plan.length, 2);
  assert.equal(m.saved[0].uses, 1);
  await call('PUT', '/api/meals/plan', { day: today, slot: 'almuerzo', text: '' });
  m = (await call('GET', `/api/meals?start=${today}&end=${addDays(today, 7)}`)).body;
  assert.equal(m.plan.length, 1, 'texto vacío borra la comida');
  assert.equal((await call('PUT', '/api/meals/plan', { day: today, slot: 'brunch', text: 'x' })).status, 400);
});

test('fechas especiales y feriados de Google', async () => {
  const b = await call('PUT', '/api/special/fecha-cumple', { title: 'Cumple de Magnolia', kind: 'birthday', date: '2022-03-15', yearly: true, memberId: 3, emoji: '🎂' });
  assert.equal(b.status, 200);
  assert.equal((await call('PUT', '/api/special/fecha-mal', { title: 'Viaje', date: '2026-12-10', endDate: '2026-12-01' })).status, 400);
  // Un calendario de feriados de Google habilitado aporta los próximos feriados.
  await db.query(`INSERT INTO google_accounts (id, email, refresh_token_enc) VALUES (50, 'x@gmail.com', 'x')`);
  await db.query(`INSERT INTO calendars (id, account_id, google_id, summary, access_role, enabled) VALUES (50, 50, 'es.ar#holiday@group.v.calendar.google.com', 'Feriados', 'reader', true)`);
  const h = addDays(today, 10);
  await db.query(
    `INSERT INTO events (calendar_id, google_id, summary, all_day, start_at, end_at, start_date, end_date) VALUES (50, 'f1', 'Feriado de prueba', true, $1::date, $1::date + 1, $1::date, $1::date + 1)`,
    [h],
  );
  const s = (await call('GET', '/api/special')).body;
  assert.equal(s.items.length, 1);
  assert.deepEqual(s.holidays, [{ title: 'Feriado de prueba', date: h }]);
  // Al borrar el integrante, la fecha queda sin integrante.
  await call('DELETE', '/api/members/3');
  assert.equal((await call('GET', '/api/special')).body.items[0].member_id, null);
});

test('un dispositivo del hogar (no administrador) puede usar los módulos; sin sesión, no', async () => {
  await call('POST', '/api/test/login', { email: 'miembro@test.com', role: 'member' });
  assert.equal((await call('PUT', '/api/tasks/tarea-m', { title: 'Algo' })).status, 200);
  assert.equal((await call('GET', '/api/shopping')).status, 200);
  const saved = cookie;
  cookie = '';
  assert.equal((await call('GET', '/api/tasks')).status, 401);
  assert.equal((await call('GET', '/api/shopping')).status, 401);
  cookie = saved;
});

test('el respaldo incluye los datos de la etapa 2', async () => {
  await call('POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  const r = await call('GET', '/api/export');
  assert.equal(r.status, 200);
  assert.ok(r.body.tasks.length >= 3);
  assert.ok(r.body.shoppingItems.length >= 1);
  assert.ok(r.body.savedMeals.length === 1);
  assert.ok(r.body.specialDates.length === 1);
});
