// Prueba de integración de punta a punta contra un Google Calendar simulado.
// Requiere PostgreSQL local (TEST_DATABASE_URL, por defecto postgres://cal:cal@localhost:5432/cal_test).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import pg from 'pg';
import { MockGoogle } from './mock-google.js';

const DB = process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test';
const PORT = 8091;
const MOCK = 9391;
const BASE = `http://localhost:${PORT}`;
const google = new MockGoogle();
let server: ChildProcess;
let cookie = '';

async function call(method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, {
    method,
    headers: { cookie, 'x-requested-with': 'calendario', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
const week = { start: '2026-11-30T03:00:00.000Z', end: '2026-12-28T03:00:00.000Z' };
const listEvents = async () => (await call('GET', `/api/events?start=${week.start}&end=${week.end}`)).body.events as any[];

before(async () => {
  const admin = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS cal_test WITH (FORCE)');
  await admin.query('CREATE DATABASE cal_test');
  await admin.end();

  google.addCalendar('hernan@gmail.com', 'Hernán', 'owner', true);
  google.addCalendar('julieta@gmail.com', 'Julieta', 'writer');
  google.addCalendar('feriados', 'Feriados en Argentina', 'reader');
  google.put('hernan@gmail.com', { id: 'dentista', summary: 'Dentista', start: { dateTime: '2026-12-02T15:00:00-03:00' }, end: { dateTime: '2026-12-02T16:00:00-03:00' } });
  google.put('hernan@gmail.com', {
    id: 'futbol',
    summary: 'Fútbol',
    start: { dateTime: '2026-12-01T19:00:00-03:00', timeZone: 'America/Argentina/Buenos_Aires' },
    end: { dateTime: '2026-12-01T20:00:00-03:00', timeZone: 'America/Argentina/Buenos_Aires' },
    recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU'],
  });
  // Excepción: la segunda repetición se movió a las 21 h. La tercera se canceló.
  google.put('hernan@gmail.com', {
    id: 'futbol_20261208T220000Z', recurringEventId: 'futbol', originalStartTime: { dateTime: '2026-12-08T22:00:00Z' },
    summary: 'Fútbol (tarde)', start: { dateTime: '2026-12-08T21:00:00-03:00' }, end: { dateTime: '2026-12-08T22:00:00-03:00' },
  });
  google.put('hernan@gmail.com', {
    id: 'futbol_20261215T220000Z', recurringEventId: 'futbol', originalStartTime: { dateTime: '2026-12-15T22:00:00Z' },
    summary: 'Fútbol', start: { dateTime: '2026-12-15T19:00:00-03:00' }, end: { dateTime: '2026-12-15T20:00:00-03:00' }, status: 'cancelled',
  });
  google.put('julieta@gmail.com', { id: 'viaje', summary: 'Viaje', start: { date: '2026-12-03' }, end: { date: '2026-12-06' } });
  // Mismo evento compartido en dos calendarios (invitación): mismo iCalUID.
  google.put('julieta@gmail.com', { id: 'cena', iCalUID: 'cena@x', summary: 'Cena', start: { dateTime: '2026-12-04T21:00:00-03:00' }, end: { dateTime: '2026-12-04T23:00:00-03:00' } });
  google.put('hernan@gmail.com', { id: 'cena-h', iCalUID: 'cena@x', summary: 'Cena', start: { dateTime: '2026-12-04T21:00:00-03:00' }, end: { dateTime: '2026-12-04T23:00:00-03:00' } });
  // Invitación de otra persona (sin guestsCanModify): se importa como no editable.
  google.put('hernan@gmail.com', { id: 'reunion-ajena', summary: 'Reunión ajena', start: { dateTime: '2026-12-02T10:00:00-03:00' }, end: { dateTime: '2026-12-02T11:00:00-03:00' }, organizer: { email: 'otro@x.com' } });
  google.put('feriados', { id: 'inmaculada', summary: 'Inmaculada Concepción', start: { date: '2026-12-08' }, end: { date: '2026-12-09' }, organizer: { email: 'feriados' } });
  await google.start(MOCK);

  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: {
      ...process.env,
      PORT: String(PORT),
      DATABASE_URL: DB,
      ALLOW_TEST_LOGIN: '1',
      GOOGLE_CLIENT_ID: 'test-client',
      GOOGLE_CLIENT_SECRET: 'test-secret',
      GOOGLE_API_BASE: `http://localhost:${MOCK}/calendar/v3`,
      GOOGLE_TOKEN_URL: `http://localhost:${MOCK}/token`,
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr!.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 60; i++) {
    const ok = await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await call('POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });

  // Simula la vinculación OAuth: guarda un refresh token cifrado.
  const { encrypt } = await import('../src/crypto.js');
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  await c.query(`INSERT INTO google_accounts (email, refresh_token_enc, scopes) VALUES ('hernan@gmail.com', $1, 'x')`, [encrypt('rt-1')]);
  await c.end();
});

after(async () => {
  server?.kill();
  await google.stop();
});

test('sin sesión no hay acceso a los datos', async () => {
  const saved = cookie;
  cookie = '';
  assert.equal((await call('GET', '/api/bootstrap')).status, 401);
  assert.equal((await call('GET', `/api/events?start=${week.start}&end=${week.end}`)).status, 401);
  cookie = saved;
});

test('escrituras sin el encabezado del frontend se rechazan (CSRF)', async () => {
  const r = await fetch(BASE + '/api/settings', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('descubre los calendarios de la cuenta, incluidos los compartidos', async () => {
  const r = await call('POST', '/api/accounts/1/refresh');
  assert.equal(r.body.calendars, 3);
  const boot = (await call('GET', '/api/bootstrap')).body;
  assert.equal(boot.calendars.length, 3);
  assert.ok(boot.calendars.every((c: any) => !c.enabled));
});

test('habilitar calendarios importa los eventos (incluye recurrentes y excepciones)', async () => {
  const boot = (await call('GET', '/api/bootstrap')).body;
  const id = (name: string) => boot.calendars.find((c: any) => c.summary === name).id;
  for (const [name, member] of [['Hernán', 1], ['Julieta', 2], ['Feriados en Argentina', 4]] as const) {
    const r = await call('PATCH', `/api/calendars/${id(name)}`, { enabled: true, memberId: member });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.syncError, null);
  }
  const evs = await listEvents();
  const titles = evs.map((e) => e.summary);
  assert.ok(titles.includes('Dentista'));
  assert.ok(titles.includes('Viaje'));
  assert.ok(titles.includes('Inmaculada Concepción'));
  const futbol = evs.filter((e) => e.summary.startsWith('Fútbol'));
  // 1/12, 8/12 (movido), 15/12 cancelado, 22/12 → 3 repeticiones en el rango
  assert.deepEqual(
    futbol.map((e) => [e.summary, e.start_at]),
    [
      ['Fútbol', '2026-12-01T22:00:00.000Z'],
      ['Fútbol (tarde)', '2026-12-09T00:00:00.000Z'],
      ['Fútbol', '2026-12-22T22:00:00.000Z'],
    ],
  );
  assert.ok(futbol.every((e) => e.series_recurrence?.[0].startsWith('RRULE')));
  const viaje = evs.find((e) => e.summary === 'Viaje');
  assert.equal(viaje.all_day, true);
  assert.equal(viaje.start_date, '2026-12-03');
  assert.equal(viaje.end_date, '2026-12-06');
  const feriado = evs.find((e) => e.summary === 'Inmaculada Concepción');
  assert.equal(feriado.editable, false, 'los calendarios de solo lectura no son editables');
  assert.equal(evs.find((e) => e.summary === 'Reunión ajena').editable, false, 'las invitaciones de otros no son editables');
  // El evento compartido existe en ambos calendarios con el mismo iCalUID (el frontend lo muestra una vez).
  assert.equal(evs.filter((e) => e.ical_uid === 'cena@x').length, 2);
});

test('sincronización incremental: altas, cambios y bajas hechas desde otro dispositivo', async () => {
  google.put('julieta@gmail.com', { id: 'pediatra', summary: 'Pediatra Magnolia', start: { dateTime: '2026-12-10T16:30:00-03:00' }, end: { dateTime: '2026-12-10T17:30:00-03:00' } });
  google.put('hernan@gmail.com', { id: 'dentista', summary: 'Dentista (reprogramado)', start: { dateTime: '2026-12-03T10:00:00-03:00' }, end: { dateTime: '2026-12-03T11:00:00-03:00' } });
  google.cancel('julieta@gmail.com', 'viaje');
  const before = google.requests.length;
  const v0 = (await call('GET', '/api/status')).body.version;
  const r = await call('POST', '/api/sync');
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const reqs = google.requests.slice(before);
  assert.ok(reqs.some((x) => x.includes('syncToken=tok-')), 'usa syncToken');
  const evs = await listEvents();
  const titles = evs.map((e) => e.summary);
  assert.ok(titles.includes('Pediatra Magnolia'));
  assert.ok(titles.includes('Dentista (reprogramado)'));
  assert.ok(!titles.includes('Dentista'));
  assert.ok(!titles.includes('Viaje'));
  assert.ok((await call('GET', '/api/status')).body.version > v0, 'la versión cambia para avisar a los dispositivos');
});

test('crear un evento lo envía a Google y no se duplica si se reintenta', async () => {
  const boot = (await call('GET', '/api/bootstrap')).body;
  const cal = boot.calendars.find((c: any) => c.summary === 'Julieta').id;
  const body = {
    clientId: 'abcdefghij0123456789',
    calendarId: cal, summary: 'Reunión de padres', allDay: false,
    startDate: '2026-12-11', endDate: '2026-12-11', startTime: '18:00', endTime: '19:00',
    location: 'Escuela', description: '', recurrence: 'none', reminder: 30,
  };
  const r1 = await call('POST', '/api/events', body);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  const r2 = await call('POST', '/api/events', body); // reintento (por ejemplo, tras perder conexión)
  assert.equal(r2.status, 200);
  const g = google.calendars.get('julieta@gmail.com')!.events.get('abcdefghij0123456789')!;
  assert.equal(g.summary, 'Reunión de padres');
  assert.equal(g.start.dateTime, '2026-12-11T18:00:00');
  assert.equal(g.start.timeZone, 'America/Argentina/Buenos_Aires');
  assert.deepEqual(g.reminders, { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] });
  const evs = await listEvents();
  assert.equal(evs.filter((e) => e.summary === 'Reunión de padres').length, 1);
});

test('crear un evento recurrente de día completo', async () => {
  const boot = (await call('GET', '/api/bootstrap')).body;
  const cal = boot.calendars.find((c: any) => c.summary === 'Hernán').id;
  const r = await call('POST', '/api/events', {
    calendarId: cal, summary: 'Basura', allDay: true, startDate: '2026-12-01', endDate: '2026-12-01',
    location: '', description: '', recurrence: 'weekly', reminder: 'default',
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const g = [...google.calendars.get('hernan@gmail.com')!.events.values()].find((e) => e.summary === 'Basura')!;
  assert.deepEqual(g.start, { date: '2026-12-01' });
  assert.deepEqual(g.end, { date: '2026-12-02' });
  assert.deepEqual(g.recurrence, ['RRULE:FREQ=WEEKLY;BYDAY=TU']);
  const evs = (await listEvents()).filter((e) => e.summary === 'Basura');
  assert.equal(evs.length, 4);
});

test('editar con datos viejos devuelve conflicto y no pisa cambios', async () => {
  const ev = (await listEvents()).find((e) => e.summary === 'Pediatra Magnolia');
  google.put('julieta@gmail.com', { id: 'pediatra', summary: 'Pediatra Magnolia (cambio en el celular)' });
  const r = await call('PATCH', `/api/events/${ev.id}`, {
    scope: 'single', etag: ev.etag, calendarId: ev.calendar_id, summary: 'Pediatra', allDay: false,
    startDate: '2026-12-10', endDate: '2026-12-10', startTime: '16:30', endTime: '17:30', recurrence: 'keep', reminder: 'default',
  });
  assert.equal(r.status, 409);
  assert.equal(google.calendars.get('julieta@gmail.com')!.events.get('pediatra')!.summary, 'Pediatra Magnolia (cambio en el celular)');
});

test('editar una sola repetición y luego toda la serie', async () => {
  await call('POST', '/api/sync');
  let evs = await listEvents();
  const first = evs.find((e) => e.summary === 'Fútbol' && e.start_at === '2026-12-01T22:00:00.000Z');
  const r1 = await call('PATCH', `/api/events/${first.id}`, {
    scope: 'single', etag: first.etag, calendarId: first.calendar_id, summary: 'Fútbol (amistoso)', allDay: false,
    startDate: '2026-12-01', endDate: '2026-12-01', startTime: '18:00', endTime: '19:00', recurrence: 'keep', reminder: 'default',
  });
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  evs = await listEvents();
  assert.ok(evs.some((e) => e.summary === 'Fútbol (amistoso)' && e.start_at === '2026-12-01T21:00:00.000Z'));
  const last = evs.find((e) => e.summary === 'Fútbol' && e.start_at === '2026-12-22T22:00:00.000Z');
  const r2 = await call('PATCH', `/api/events/${last.id}`, {
    scope: 'all', calendarId: last.calendar_id, summary: 'Fútbol 5', allDay: false,
    startDate: '2026-12-22', endDate: '2026-12-22', startTime: '20:00', endTime: '21:00', recurrence: 'weekly', reminder: 'default',
  });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  const master = google.calendars.get('hernan@gmail.com')!.events.get('futbol')!;
  assert.equal(master.summary, 'Fútbol 5');
  assert.equal(master.start.dateTime, '2026-12-01T20:00:00', 'la serie conserva su fecha de inicio');
});

test('eliminar una repetición y luego toda la serie', async () => {
  let evs = (await listEvents()).filter((e) => e.summary === 'Basura');
  const r1 = await call('DELETE', `/api/events/${evs[1].id}?scope=single`);
  assert.equal(r1.status, 200);
  await call('POST', '/api/sync');
  evs = (await listEvents()).filter((e) => e.summary === 'Basura');
  assert.equal(evs.length, 3);
  const r2 = await call('DELETE', `/api/events/${evs[0].id}?scope=all`);
  assert.equal(r2.status, 200);
  await call('POST', '/api/sync');
  assert.equal((await listEvents()).filter((e) => e.summary === 'Basura').length, 0);
});

test('no se puede escribir en un calendario de solo lectura', async () => {
  const evs = await listEvents();
  const fer = evs.find((e) => e.summary === 'Inmaculada Concepción');
  const r = await call('DELETE', `/api/events/${fer.id}`);
  assert.equal(r.status, 403);
  const r2 = await call('PATCH', `/api/events/${fer.id}`, {
    calendarId: fer.calendar_id, summary: 'x', allDay: true, startDate: '2026-12-08', endDate: '2026-12-08', recurrence: 'keep', reminder: 'default',
  });
  assert.equal(r2.status, 403);
});

test('mover un evento a otro integrante (otro calendario de la misma cuenta)', async () => {
  const boot = (await call('GET', '/api/bootstrap')).body;
  const hernan = boot.calendars.find((c: any) => c.summary === 'Hernán').id;
  const ev = (await listEvents()).find((e) => e.summary === 'Reunión de padres');
  const r = await call('PATCH', `/api/events/${ev.id}`, {
    scope: 'single', etag: ev.etag, calendarId: hernan, summary: 'Reunión de padres', allDay: false,
    startDate: '2026-12-11', endDate: '2026-12-11', startTime: '18:00', endTime: '19:00', recurrence: 'none', reminder: 30,
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const evs = (await listEvents()).filter((e) => e.summary === 'Reunión de padres');
  assert.equal(evs.length, 1);
  assert.equal(evs[0].calendar_id, hernan);
});

test('un calendario puede mostrar solo los eventos de un color', async () => {
  google.put('hernan@gmail.com', { id: 'trabajo-casa', colorId: '10', summary: 'Acto escolar', start: { dateTime: '2026-12-14T09:00:00-03:00' }, end: { dateTime: '2026-12-14T10:00:00-03:00' } });
  google.put('hernan@gmail.com', { id: 'trabajo-oficina', summary: 'Reunión de directorio', start: { dateTime: '2026-12-14T11:00:00-03:00' }, end: { dateTime: '2026-12-14T12:00:00-03:00' } });
  await call('POST', '/api/sync');
  const boot = (await call('GET', '/api/bootstrap')).body;
  const cal = boot.calendars.find((c: any) => c.summary === 'Hernán');
  let titles = (await listEvents()).map((e) => e.summary);
  assert.ok(titles.includes('Acto escolar') && titles.includes('Reunión de directorio'));
  const r = await call('PATCH', `/api/calendars/${cal.id}`, { onlyColor: '10' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((await call('GET', '/api/bootstrap')).body.calendars.find((c: any) => c.id === cal.id).only_color, '10');
  titles = (await listEvents()).map((e) => e.summary);
  assert.ok(titles.includes('Acto escolar'));
  assert.ok(!titles.includes('Reunión de directorio'), 'los eventos de otro color no llegan al dispositivo');
  // Un evento creado desde la app en ese calendario se crea con el color, así se ve.
  const c = await call('POST', '/api/events', {
    calendarId: cal.id, summary: 'Turno médico', allDay: false, startDate: '2026-12-15', endDate: '2026-12-15',
    startTime: '08:00', endTime: '09:00', location: '', description: '', recurrence: 'none', reminder: 'default',
  });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.ok((await listEvents()).some((e) => e.summary === 'Turno médico'));
  await call('PATCH', `/api/calendars/${cal.id}`, { onlyColor: null });
  assert.ok((await listEvents()).some((e) => e.summary === 'Reunión de directorio'));
});

test('si Google invalida el syncToken (410) se rehace la sincronización completa', async () => {
  google.expireTokens = true;
  google.put('hernan@gmail.com', { id: 'nuevo', summary: 'Evento tras 410', start: { dateTime: '2026-12-12T10:00:00-03:00' }, end: { dateTime: '2026-12-12T11:00:00-03:00' } });
  const r = await call('POST', '/api/sync');
  google.expireTokens = false;
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  assert.ok((await listEvents()).some((e) => e.summary === 'Evento tras 410'));
});

test('si se revoca el acceso, la cuenta queda marcada para volver a vincular', async () => {
  const { encrypt } = await import('../src/crypto.js');
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  const { rows } = await c.query(`INSERT INTO google_accounts (email, refresh_token_enc, scopes) VALUES ('otra@gmail.com', $1, 'x') RETURNING id`, [encrypt('rt-2')]);
  await c.end();
  google.revoked = true;
  const r = await call('POST', `/api/accounts/${rows[0].id}/refresh`);
  google.revoked = false;
  assert.equal(r.status, 503);
  const boot = (await call('GET', '/api/bootstrap')).body;
  assert.equal(boot.accounts.find((a: any) => a.email === 'otra@gmail.com').status, 'reauth');
  assert.equal((await call('GET', '/api/status')).body.accountsNeedingReauth, 1);
});

test('vinculación de la tablet con código y revocación del dispositivo', async () => {
  const { body } = await call('POST', '/api/devices/pair-code');
  assert.match(body.code, /^\d{6}$/);
  const adminCookie = cookie;
  cookie = '';
  const bad = await call('POST', '/api/auth/pair', { code: '000000', name: 'Tablet' });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/auth/pair', { code: body.code, name: 'Tablet cocina' });
  assert.equal(ok.status, 200);
  const tabletCookie = cookie;
  const boot = (await call('GET', '/api/bootstrap')).body;
  assert.equal(boot.principal.role, 'device');
  assert.equal((await call('PUT', '/api/settings', boot.settings)).status, 403, 'la tablet no cambia la configuración');
  assert.equal((await call('GET', '/api/users')).status, 403);
  assert.equal((await call('POST', '/api/auth/pair', { code: body.code, name: 'Otra' })).status, 400, 'el código es de un solo uso');
  cookie = adminCookie;
  const devs = (await call('GET', '/api/devices')).body.devices;
  const tablet = devs.find((d: any) => d.name === 'Tablet cocina');
  await call('DELETE', `/api/devices/${tablet.id}`);
  cookie = tabletCookie;
  assert.equal((await call('GET', '/api/bootstrap')).status, 401, 'el dispositivo revocado pierde el acceso');
  cookie = adminCookie;
});
