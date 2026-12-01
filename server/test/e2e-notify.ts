// Prueba en navegador real (Chromium) de los avisos: pantalla Configuración → Avisos en la computadora,
// el iPhone sin instalar la app (explica cómo instalarla) y la tablet del hogar (no muestra la sección).
// También entrega un push al service worker (por el protocolo de depuración) y comprueba que muestra el aviso
// y que tocarlo abre la pantalla correcta.
// Uso: npx tsx test/e2e-notify.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e_notify';
const PORT = 8124;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
mkdirSync(OUT, { recursive: true });
const fail = (m: string) => {
  throw new Error(m);
};

const a = new pg.Client({ connectionString: DB.replace(/\/[^/]+$/, '/postgres') });
await a.connect();
await a.query('DROP DATABASE IF EXISTS cal_e2e_notify WITH (FORCE)');
await a.query('CREATE DATABASE cal_e2e_notify');
await a.end();

const srv = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', ANTHROPIC_API_KEY: '' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
for (let i = 0; i < 80; i++) {
  if (await fetch(`${BASE}/api/health`).then((r) => r.ok).catch(() => false)) break;
  await new Promise((r) => setTimeout(r, 250));
}

// Chromium completo (modo headless nuevo): el "headless shell" no muestra notificaciones.
const browser = await chromium.launch({ channel: 'chromium' });
try {
  // ---- Computadora: la sección existe, se guardan las preferencias y el service worker muestra los avisos ----
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });
  await ctx.grantPermissions(['notifications'], { origin: BASE });
  const page = await ctx.newPage();
  await page.request.post(`${BASE}/api/test/login`, { data: { email: 'hernan@test.com', role: 'admin' }, headers: { 'x-requested-with': 'calendario' } });
  await page.goto(`${BASE}/configuracion/avisos`);
  await page.getByRole('heading', { name: 'Avisos' }).waitFor();
  await page.getByText('¿Quién sos en la familia?').waitFor();
  // Elegir quién es y cambiar el recordatorio: se guarda solo.
  await page.locator('select').first().selectOption({ label: 'Hernán' });
  await page.locator('select').nth(1).selectOption('60');
  await page.getByText('Preferencias guardadas').waitFor();
  const saved = await page.evaluate(() => fetch('/api/notifications').then((r) => r.json()));
  if (saved.prefs.reminder !== 60 || saved.memberId !== 1) fail('no se guardaron las preferencias: ' + JSON.stringify(saved));
  await page.screenshot({ path: `${OUT}/avisos-computadora.png`, fullPage: true });

  // El service worker de la app incluye el manejo de avisos.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null || navigator.serviceWorker.ready.then(() => true), null, { timeout: 20_000 });
  // Push simulado dentro del service worker (en Chromium de prueba no hay servicio de avisos real).
  let sw = ctx.serviceWorkers()[0];
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  await sw.evaluate(() => {
    try {
      (self as any).dispatchEvent(new (self as any).PushEvent('push', { data: JSON.stringify({ title: '🛒 Supermercado', body: 'Leche · Julieta', url: '/compras', tag: 'shop:x' }) }));
    } catch {
      /* waitUntil no se permite en eventos sintéticos; el aviso igual se muestra */
    }
  });
  let shown: any[] = [];
  for (let i = 0; i < 40 && !shown.length; i++) {
    shown = await page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, data: n.data })));
    if (!shown.length) await new Promise((r) => setTimeout(r, 150));
  }
  if (shown[0]?.title !== '🛒 Supermercado' || shown[0]?.body !== 'Leche · Julieta' || shown[0]?.data?.url !== '/compras') fail('el aviso no se mostró: ' + JSON.stringify(shown));
  console.log('✓ el service worker muestra el aviso recibido');

  // Tocar el aviso con la app abierta lleva a la pantalla de Compras.
  await page.evaluate(() => {
    // Simula el mensaje que manda el service worker al tocar el aviso.
    navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'navigate', url: location.origin + '/compras' } }));
  });
  await page.waitForURL(`${BASE}/compras`);
  console.log('✓ tocar el aviso abre Compras');
  await ctx.close();

  // ---- iPhone en Safari (sin instalar): explica cómo instalar la app ----
  const ip = await browser.newContext({ ...devices['iPhone 13'], locale: 'es-AR' });
  const p2 = await ip.newPage();
  await p2.request.post(`${BASE}/api/test/login`, { data: { email: 'juli@test.com', role: 'member' }, headers: { 'x-requested-with': 'calendario' } });
  await p2.goto(`${BASE}/configuracion/avisos`);
  await p2.getByText('primero instalá la app').waitFor();
  await p2.getByText('Agregar a inicio').waitFor();
  await p2.screenshot({ path: `${OUT}/avisos-iphone.png`, fullPage: true });
  console.log('✓ iPhone sin instalar: instrucciones');

  // Integrante: también ve la sección (solo "Avisos" y "Este dispositivo").
  await p2.goto(`${BASE}/configuracion`);
  await p2.getByRole('button', { name: 'Avisos' }).waitFor();
  await ip.close();

  // ---- Tablet del hogar: sin sección de avisos ----
  const code = await (async () => {
    const c = await browser.newContext();
    const p = await c.newPage();
    await p.request.post(`${BASE}/api/test/login`, { data: { email: 'hernan@test.com', role: 'admin' }, headers: { 'x-requested-with': 'calendario' } });
    const r = await p.request.post(`${BASE}/api/devices/pair-code`, { data: {}, headers: { 'x-requested-with': 'calendario' } });
    const j = await r.json();
    await c.close();
    return j.code;
  })();
  const tab = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: 'es-AR' });
  const p3 = await tab.newPage();
  await p3.request.post(`${BASE}/api/auth/pair`, { data: { code, name: 'Tablet cocina' }, headers: { 'x-requested-with': 'calendario' } });
  await p3.goto(`${BASE}/configuracion`);
  await p3.getByRole('button', { name: 'Este dispositivo' }).waitFor();
  if (await p3.getByRole('button', { name: 'Avisos' }).count()) fail('la tablet no debería mostrar Avisos');
  console.log('✓ la tablet del hogar no muestra Avisos');
  await tab.close();
  console.log('E2E avisos: OK');
} finally {
  await browser.close();
  srv.kill();
}
