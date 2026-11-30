// Etapa 3: fotos (contra un almacenamiento S3 simulado, como el bucket de Railway), perfil de pantalla
// de cada dispositivo, órdenes remotas, estado informado y permisos.
// Requiere PostgreSQL local (usuario cal/cal). Usa su propia base para correr en paralelo con las demás pruebas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import pg from 'pg';

const DB = (process.env.TEST_DATABASE_URL ?? 'postgres://cal:cal@localhost:5432/cal_test').replace(/\/[^/]+$/, '/cal_stage3_test');
const PORT = 8094;
const S3_PORT = 8095;
const BASE = `http://localhost:${PORT}`;
let server: ChildProcess;
let s3: Server;
const objects = new Map<string, { data: Buffer; type: string }>();
let unsigned = 0;

type Jar = { cookie: string };
const admin: Jar = { cookie: '' };
const member: Jar = { cookie: '' };
const tablet: Jar = { cookie: '' };
const anon: Jar = { cookie: '' };

async function call(jar: Jar, method: string, path: string, body?: unknown, raw?: { data: Buffer; type: string }) {
  const r = await fetch(BASE + path, {
    method,
    headers: {
      cookie: jar.cookie,
      'x-requested-with': 'calendario',
      ...(raw ? { 'content-type': raw.type } : body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: raw ? new Uint8Array(raw.data) : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const sc = r.headers.get('set-cookie');
  if (sc && sc.startsWith('cf_session=')) jar.cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') ?? '';
  if (ct.startsWith('image/')) return { status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: r.headers };
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
}

// JPEG mínimo válido en cuanto a la firma (el servidor no decodifica las imágenes).
const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7), Buffer.from([0xff, 0xd9])]);

before(async () => {
  // S3 simulado (estilo ruta): guarda los objetos en memoria y exige firma.
  s3 = createServer((req, res) => {
    if (!String(req.headers.authorization ?? '').startsWith('AWS4-HMAC-SHA256')) {
      unsigned++;
      res.writeHead(403).end();
      return;
    }
    const key = decodeURIComponent(req.url!.split('?')[0]);
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'PUT') {
        objects.set(key, { data: Buffer.concat(chunks), type: String(req.headers['content-type']) });
        res.writeHead(200).end();
      } else if (req.method === 'GET') {
        const o = objects.get(key);
        if (!o) return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': o.type }).end(o.data);
      } else if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204).end();
      } else res.writeHead(405).end();
    });
  }).listen(S3_PORT);

  const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
  await a.connect();
  await a.query('DROP DATABASE IF EXISTS cal_stage3_test WITH (FORCE)');
  await a.query('CREATE DATABASE cal_stage3_test');
  await a.end();

  server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    env: {
      ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
      S3_ENDPOINT: `http://localhost:${S3_PORT}`, S3_BUCKET: 'fotos', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', S3_URL_STYLE: 'path',
    },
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
  const paired = await call(tablet, 'POST', '/api/auth/pair', { code, name: 'Tablet cocina' });
  assert.equal(paired.status, 200);
});

after(async () => {
  server?.kill();
  s3?.close();
});

test('fotos: subir, listar, leer, editar, álbumes y borrar (bucket S3)', async () => {
  const boot = (await call(admin, 'GET', '/api/bootstrap')).body;
  assert.equal(boot.photoStorage, 'bucket');
  assert.equal(boot.settings.frame.intervalSec, 20, 'el marco tiene valores por defecto');
  const v0 = (await call(admin, 'GET', '/api/status')).body.photoVersion;

  // Los datos no se pueden registrar antes de subir la imagen.
  assert.equal((await call(member, 'PUT', '/api/photos/foto-1', { width: 2048, height: 1536 })).status, 400);
  assert.equal((await call(member, 'PUT', '/api/photos/foto-1/thumb', undefined, { data: jpeg(2000), type: 'image/jpeg' })).status, 200);
  assert.equal((await call(member, 'PUT', '/api/photos/foto-1/full', undefined, { data: jpeg(50_000), type: 'image/jpeg' })).status, 200);
  assert.ok(objects.has('/fotos/photos/foto-1/full'), 'se guardó en el bucket');
  assert.equal(unsigned, 0, 'todas las llamadas al bucket van firmadas');
  const meta = await call(member, 'PUT', '/api/photos/foto-1', { width: 2048, height: 1536, caption: 'Playa' });
  assert.equal(meta.status, 200);
  assert.ok((await call(admin, 'GET', '/api/status')).body.photoVersion > v0, 'los demás dispositivos se enteran');

  // No se puede pisar una foto existente.
  assert.equal((await call(member, 'PUT', '/api/photos/foto-1/full', undefined, { data: jpeg(10), type: 'image/jpeg' })).status, 409);
  // Algo que no es una imagen se rechaza.
  assert.equal((await call(member, 'PUT', '/api/photos/foto-2/full', undefined, { data: Buffer.from('<svg/>hola'), type: 'image/png' })).status, 400);

  const list = (await call(tablet, 'GET', '/api/photos')).body;
  assert.equal(list.photos.length, 1);
  assert.equal(list.photos[0].caption, 'Playa');
  assert.equal(list.photos[0].in_frame, true);
  assert.equal(list.photos[0].uploaded_by, 'juli@test.com');

  // La tablet puede ver la imagen; sin sesión, no.
  const img = await call(tablet, 'GET', '/api/photos/foto-1/full');
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal((img.body as Buffer).length, 50_006);
  assert.match(img.headers.get('cache-control')!, /private/);
  assert.equal((await call(anon, 'GET', '/api/photos/foto-1/full')).status, 401);
  assert.equal((await call(anon, 'GET', '/api/photos')).status, 401);

  // La tablet del hogar no administra fotos.
  assert.equal((await call(tablet, 'PUT', '/api/photos/foto-9/full', undefined, { data: jpeg(10), type: 'image/jpeg' })).status, 403);
  assert.equal((await call(tablet, 'DELETE', '/api/photos/foto-1')).status, 403);

  // Álbum, ocultar del marco y texto.
  assert.equal((await call(member, 'PUT', '/api/photo-albums/alb-1', { name: 'Vacaciones' })).status, 200);
  assert.equal((await call(member, 'PATCH', '/api/photos/foto-1', { albumId: 'alb-1', inFrame: false, caption: 'Playa 2026' })).status, 200);
  let p = (await call(admin, 'GET', '/api/photos')).body;
  assert.deepEqual([p.photos[0].album_id, p.photos[0].in_frame, p.photos[0].caption], ['alb-1', false, 'Playa 2026']);
  assert.equal(p.albums[0].name, 'Vacaciones');
  // Borrar el álbum deja la foto sin álbum.
  await call(member, 'DELETE', '/api/photo-albums/alb-1');
  p = (await call(admin, 'GET', '/api/photos')).body;
  assert.equal(p.albums.length, 0);
  assert.equal(p.photos[0].album_id, null);

  // El respaldo incluye la lista de fotos (no las imágenes).
  const exp = (await call(admin, 'GET', '/api/export')).body;
  assert.equal(exp.photos.length, 1);

  // Borrar quita también los archivos del bucket.
  assert.equal((await call(member, 'DELETE', '/api/photos/foto-1')).status, 200);
  assert.ok(!objects.has('/fotos/photos/foto-1/full') && !objects.has('/fotos/photos/foto-1/thumb'));
  assert.equal((await call(admin, 'GET', '/api/photos/foto-1/full')).status, 404);
});

test('configuración del marco: se guarda y un dispositivo viejo no la borra', async () => {
  const s = (await call(admin, 'GET', '/api/bootstrap')).body.settings;
  const put = await call(admin, 'PUT', '/api/settings', { ...s, frame: { ...s.frame, intervalSec: 45, order: 'newest', albums: ['a'] } });
  assert.equal(put.status, 200);
  const { frame: _f, ...old } = put.body;
  const put2 = await call(admin, 'PUT', '/api/settings', old);
  assert.equal(put2.body.frame.intervalSec, 45);
  assert.equal(put2.body.frame.order, 'newest');
  assert.equal((await call(admin, 'PUT', '/api/settings', { ...s, frame: { ...s.frame, intervalSec: 1 } })).status, 400);
});

test('perfil de pantalla: el dispositivo lo guarda y un administrador lo cambia a distancia', async () => {
  let me = (await call(tablet, 'GET', '/api/devices/me')).body;
  assert.equal(me.display, null);
  assert.equal(me.name, 'Tablet cocina');
  const r = await call(tablet, 'PUT', '/api/devices/me/display', { mode: 'frameIdle', night: 'clock', keepAwake: true, frameIdleMin: 10 });
  assert.equal(r.status, 200);
  const rev1 = r.body.rev;
  assert.equal((await call(tablet, 'GET', '/api/status')).body.displayRev, rev1);
  assert.equal((await call(tablet, 'GET', '/api/bootstrap')).body.device.display.night, 'clock');
  assert.equal((await call(tablet, 'PUT', '/api/devices/me/display', { night: 'apagado' })).status, 400, 'se validan los valores');

  const devs = (await call(admin, 'GET', '/api/devices')).body.devices;
  const t = devs.find((d: any) => d.name === 'Tablet cocina');
  assert.equal(t.display.mode, 'frameIdle');
  // Cambio a distancia: solo lo que se manda; lo demás queda.
  assert.equal((await call(admin, 'PATCH', `/api/devices/${t.id}`, { name: 'Cocina', display: { night: 'black', brightnessNight: 20 } })).status, 200);
  const st = (await call(tablet, 'GET', '/api/status')).body;
  assert.ok(st.displayRev > rev1, 'la tablet ve que cambió su perfil');
  me = (await call(tablet, 'GET', '/api/devices/me')).body;
  assert.deepEqual([me.display.night, me.display.brightnessNight, me.display.mode, me.name], ['black', 20, 'frameIdle', 'Cocina']);

  // Un integrante no administra otros dispositivos.
  assert.equal((await call(member, 'PATCH', `/api/devices/${t.id}`, { name: 'X' })).status, 403);
  assert.equal((await call(member, 'POST', `/api/devices/${t.id}/command`, { type: 'reload' })).status, 403);
  // Pero sí guarda su propio perfil.
  assert.equal((await call(member, 'PUT', '/api/devices/me/display', { theme: 'dark' })).status, 200);
});

test('órdenes remotas y estado del dispositivo', async () => {
  const t = (await call(admin, 'GET', '/api/devices')).body.devices.find((d: any) => d.name === 'Cocina');
  assert.equal((await call(admin, 'POST', `/api/devices/${t.id}/command`, { type: 'formatear' })).status, 400);
  const c = await call(admin, 'POST', `/api/devices/${t.id}/command`, { type: 'frame' });
  assert.equal(c.status, 200);
  const st = (await call(tablet, 'GET', '/api/status')).body;
  assert.equal(st.commandId, c.body.command.id);
  const me = (await call(tablet, 'GET', '/api/devices/me')).body;
  assert.equal(me.command.type, 'frame');

  // El dispositivo informa su estado y confirma la orden: deja de estar pendiente.
  const hb = await call(tablet, 'POST', '/api/devices/me/heartbeat', {
    status: { appVersion: '1.0', screen: '1280×800', showing: 'frame', battery: 80, plugged: true, fully: false, wakeLock: true, outbox: 0, online: true, uptimeMin: 3, photosCached: 12 },
    ackCommand: c.body.command.id,
  });
  assert.equal(hb.status, 200);
  assert.equal((await call(tablet, 'GET', '/api/status')).body.commandId, null);
  const t2 = (await call(admin, 'GET', '/api/devices')).body.devices.find((d: any) => d.id === t.id);
  assert.equal(t2.status.showing, 'frame');
  assert.equal(t2.status.photosCached, 12);
  assert.ok(Date.now() - Date.parse(t2.status_at) < 60_000);
  assert.equal(t2.command, null);

  // Una orden nueva no se borra con la confirmación de otra vieja.
  const c2 = await call(admin, 'POST', `/api/devices/${t.id}/command`, { type: 'reload' });
  await call(tablet, 'POST', '/api/devices/me/heartbeat', { status: {}, ackCommand: c.body.command.id });
  assert.equal((await call(tablet, 'GET', '/api/status')).body.commandId, c2.body.command.id);

  // Revocar la tablet le corta el acceso a las fotos y al estado.
  await call(admin, 'DELETE', `/api/devices/${t.id}`);
  assert.equal((await call(tablet, 'GET', '/api/photos')).status, 401);
  assert.equal((await call(admin, 'POST', `/api/devices/${t.id}/command`, { type: 'reload' })).status, 404);
});
