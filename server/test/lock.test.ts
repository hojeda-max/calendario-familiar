// PIN opcional por dispositivo: activar, desbloquear, límite de intentos, cambiar, quitar y administración a distancia.
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import pg from 'pg';

const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, '/cal_lock_test');
const PORT = 8121;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;

type Jar = { cookie: string };
const admin: Jar = { cookie: '' };
const member: Jar = { cookie: '' };
const tablet: Jar = { cookie: '' };

async function call(jar: Jar, method: string, path: string, body?: unknown) {
  const r = await fetch(BASE + path, {
    method,
    headers: { cookie: jar.cookie, 'x-requested-with': 'calendario', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && sc.startsWith('cf_session=')) jar.cookie = sc.split(';')[0];
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await a.connect();
  await a.query('DROP DATABASE IF EXISTS cal_lock_test WITH (FORCE)');
  await a.query('CREATE DATABASE cal_lock_test');
  await a.end();
  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr!.on('data', (d) => process.stderr.write(d));
  for (let i = 0; i < 60; i++) {
    if (await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await call(admin, 'POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  await call(member, 'POST', '/api/test/login', { email: 'juli@test.com', role: 'member' });
  const code = (await call(admin, 'POST', '/api/devices/pair-code', {})).body.code;
  assert.equal((await call(tablet, 'POST', '/api/auth/pair', { code, name: 'Tablet cocina' })).status, 200);
});

after(() => {
  server?.kill();
});

test('PIN: sin activar por defecto; activar, desbloquear y avisar a la tablet', async () => {
  const boot = (await call(tablet, 'GET', '/api/bootstrap')).body;
  assert.equal(boot.device.lock.enabled, false);
  const rev0 = (await call(tablet, 'GET', '/api/status')).body.lockRev;

  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { lockMin: 5, showPhotos: false })).status, 400, 'hace falta elegir un PIN');
  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '12a4', lockMin: 5, showPhotos: false })).status, 400, 'solo números');
  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '123', lockMin: 5, showPhotos: false })).status, 400, 'mínimo 4');
  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '1234', lockMin: 7, showPhotos: false })).status, 400, 'tiempo fuera de la lista');

  const on = await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '2580', lockMin: 2, showPhotos: true });
  assert.equal(on.status, 200);
  assert.deepEqual({ ...on.body, rev: 0 }, { enabled: true, lockMin: 2, showPhotos: true, length: 4, rev: 0 });
  assert.ok((await call(tablet, 'GET', '/api/status')).body.lockRev > rev0, 'el dispositivo se entera del cambio');
  assert.equal((await call(tablet, 'GET', '/api/bootstrap')).body.device.lock.enabled, true);
  assert.equal((await call(tablet, 'GET', '/api/devices/me')).body.lock.lockMin, 2);

  // El hash nunca sale del servidor.
  const devs = (await call(admin, 'GET', '/api/devices')).body.devices;
  const t = devs.find((d: any) => d.name === 'Tablet cocina');
  assert.equal(t.lock.enabled, true);
  assert.ok(!JSON.stringify(devs).includes('s1$'), 'no se expone el hash');

  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '2580' })).status, 200);
  const bad = await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '0000' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /PIN incorrecto/);
  // El PIN de la tablet no afecta a otros dispositivos.
  assert.equal((await call(member, 'GET', '/api/bootstrap')).body.device.lock.enabled, false);
});

test('PIN: cambiar las opciones no pide el PIN; cambiar el PIN o quitarlo, sí', async () => {
  const opts = await call(tablet, 'PUT', '/api/devices/me/lock', { lockMin: 10, showPhotos: false });
  assert.equal(opts.status, 200);
  assert.equal(opts.body.lockMin, 10);
  assert.equal(opts.body.length, 4, 'se conserva el largo del PIN');
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '2580' })).status, 200, 'el PIN sigue igual');

  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '1111', lockMin: 10, showPhotos: false })).status, 400, 'sin el PIN actual');
  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '1111', currentPin: '9999', lockMin: 10, showPhotos: false })).status, 400);
  assert.equal((await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '1111', currentPin: '2580', lockMin: 10, showPhotos: false })).status, 200);
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '2580' })).status, 400, 'el anterior ya no sirve');
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '1111' })).status, 200);

  assert.equal((await call(tablet, 'POST', '/api/devices/me/lock/remove', { currentPin: '0000' })).status, 400);
  const off = await call(tablet, 'POST', '/api/devices/me/lock/remove', { currentPin: '1111' });
  assert.equal(off.status, 200);
  assert.equal(off.body.enabled, false);
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: 'x' })).status, 200, 'sin PIN no hay nada que comprobar');
});

test('PIN: tras 5 errores seguidos hay que esperar', async () => {
  await call(tablet, 'PUT', '/api/devices/me/lock', { pin: '4321', lockMin: 5, showPhotos: false });
  for (let i = 0; i < 4; i++) assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '0000' })).status, 400);
  const fifth = await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '0000' });
  assert.match(fifth.body.error, /Esperá/);
  const blocked = await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '4321' });
  assert.equal(blocked.status, 429, 'ni con el PIN correcto mientras dura la espera');
});

test('PIN: un administrador lo pone o lo quita a distancia; un integrante no', async () => {
  const devs = (await call(admin, 'GET', '/api/devices')).body.devices;
  const t = devs.find((d: any) => d.name === 'Tablet cocina');
  assert.equal((await call(member, 'DELETE', `/api/devices/${t.id}/lock`)).status, 403);
  assert.equal((await call(member, 'PUT', `/api/devices/${t.id}/lock`, { pin: '5555', lockMin: 5, showPhotos: false })).status, 403);
  // Quitarlo (por ejemplo, si se olvidó) también levanta la espera por intentos fallidos.
  assert.equal((await call(admin, 'DELETE', `/api/devices/${t.id}/lock`)).status, 200);
  assert.equal((await call(tablet, 'GET', '/api/devices/me/lock')).body.enabled, false);
  // Ponerle uno nuevo sin conocer el anterior.
  assert.equal((await call(admin, 'PUT', `/api/devices/${t.id}/lock`, { pin: '7777', lockMin: 15, showPhotos: true })).status, 200);
  const me = (await call(tablet, 'GET', '/api/devices/me/lock')).body;
  assert.equal(me.enabled, true);
  assert.equal(me.lockMin, 15);
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '7777' })).status, 200);
  assert.equal((await call(admin, 'PUT', `/api/devices/${t.id}/lock`, { pin: '123456', lockMin: 15, showPhotos: true })).body.length, 6);
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '123456' })).status, 200);
  // Cambiar solo las opciones a distancia.
  assert.equal((await call(admin, 'PUT', `/api/devices/${t.id}/lock`, { lockMin: 1, showPhotos: false })).status, 200);
  assert.equal((await call(tablet, 'POST', '/api/devices/me/unlock', { pin: '123456' })).status, 200);
});
