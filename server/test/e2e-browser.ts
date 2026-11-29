// Prueba en navegador real (Chromium) contra el Google simulado:
// crear un evento desde la interfaz, funcionamiento sin conexión y cola de cambios pendientes.
// Uso: npx tsx test/e2e-browser.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createRequire } from 'node:module';
import { MockGoogle } from './mock-google.js';
import { encrypt } from '../src/crypto.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e';
const PORT = 8092;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
const g = new MockGoogle();
const fail = (m: string) => {
  throw new Error(m);
};

const admin = new pg.Client({ connectionString: DB.replace('/cal_e2e', '/postgres') });
await admin.connect();
await admin.query('DROP DATABASE IF EXISTS cal_e2e WITH (FORCE)');
await admin.query('CREATE DATABASE cal_e2e');
await admin.end();

// "Hoy" para el navegador es el real; ubicamos eventos en la semana actual.
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const dt = (d: string, t: string) => `${d}T${t}:00-03:00`;
g.addCalendar('hernan@gmail.com', 'Hernán', 'owner', true);
g.addCalendar('julieta@gmail.com', 'Julieta', 'writer');
g.put('julieta@gmail.com', { id: 'yoga', summary: 'Yoga', start: { dateTime: dt(today, '19:00') }, end: { dateTime: dt(today, '20:00') } });
await g.start(9392);

const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y',
    GOOGLE_API_BASE: 'http://localhost:9392/calendar/v3', GOOGLE_TOKEN_URL: 'http://localhost:9392/token', NODE_ENV: 'test' },
  stdio: 'inherit',
});
try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  await c.query(`INSERT INTO google_accounts (email, refresh_token_enc) VALUES ('hernan@gmail.com', $1)`, [encrypt('rt')]);
  await c.end();

  const browser = await chromium.launch({ args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 800 }, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });
  const page = await ctx.newPage();
  page.on('pageerror', (e: Error) => console.log('PAGEERROR', e.message));
  const api = (method: string, path: string, body?: unknown) =>
    page.evaluate(async ([m, p, b]: any) => {
      const r = await fetch(p, { method: m, headers: { 'x-requested-with': 'calendario', ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined });
      return r.json();
    }, [method, path, body]);

  // Chromium sin pantalla a veces no genera cuadros nuevos hasta que alguien pide uno: lo forzamos.
  const kick = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.goto(BASE);
  await api('POST', '/api/test/login', { email: 'admin@test.com', role: 'admin' });
  await api('POST', '/api/accounts/1/refresh');
  const boot = await api('GET', '/api/bootstrap');
  for (const cal of boot.calendars) await api('PATCH', `/api/calendars/${cal.id}`, { enabled: true, memberId: cal.summary === 'Hernán' ? 1 : 2 });

  // 1) Ver eventos reales de la semana
  await page.goto(BASE);
  await page.getByText('Yoga').first().waitFor({ timeout: 10000 });
  console.log('✔ muestra los eventos de Google de la semana');

  // 2) Crear evento desde la interfaz
  await page.getByRole('button', { name: 'Evento', exact: true }).click();
  await page.getByRole('dialog').waitFor();
  await kick();
  await page.getByPlaceholder('¿Qué hay que agendar?').fill('Pediatra Magnolia');
  await page.getByRole('dialog').getByRole('button', { name: /Hernán/ }).click();
  await page.getByLabel('Hora de inicio: hora').selectOption('16');
  await page.getByLabel('Hora de inicio: minutos').selectOption('30');
  await page.screenshot({ path: `${OUT}/e2e-form.png` });
  await page.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('Pediatra Magnolia').first().waitFor({ timeout: 10000 });
  const created = [...g.calendars.get('hernan@gmail.com')!.events.values()].find((e) => e.summary === 'Pediatra Magnolia');
  if (!created) fail('el evento no llegó a Google');
  if (created!.start.dateTime !== `${today}T16:30:00` && !created!.start.dateTime!.includes('T16:30')) fail('hora incorrecta: ' + created!.start.dateTime);
  console.log('✔ crea el evento en Google Calendar:', created!.start.dateTime, created!.start.timeZone);

  // 3) Evento creado "desde el celular" aparece solo (sondeo cada 30 s; forzamos sync del servidor)
  g.put('julieta@gmail.com', { id: 'cumple', summary: 'Cumple de Vale', start: { dateTime: dt(today, '17:00') }, end: { dateTime: dt(today, '19:00') } });
  await api('POST', '/api/sync');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('Cumple de Vale').first().waitFor({ timeout: 35000 });
  console.log('✔ un evento creado en otro dispositivo aparece automáticamente');

  // 4) Editar desde la app
  await page.getByText('Yoga').first().click();
  await kick();
  await page.getByRole('button', { name: 'Editar' }).click();
  await kick();
  await page.getByPlaceholder('¿Qué hay que agendar?').fill('Yoga con Sofi');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('Yoga con Sofi').first().waitFor();
  if (g.calendars.get('julieta@gmail.com')!.events.get('yoga')!.summary !== 'Yoga con Sofi') fail('la edición no llegó a Google');
  console.log('✔ edita eventos en Google');

  // 5) Sin conexión: recargar y seguir viendo los eventos (service worker + caché local)
  await page.waitForTimeout(1500); // que el service worker termine de instalar
  await page.reload();
  await page.getByText('Yoga con Sofi').first().waitFor();
  await ctx.setOffline(true);
  await page.reload();
  await page.getByText('Yoga con Sofi').first().waitFor({ timeout: 10000 });
  await page.getByText(/Sin conexión/).first().waitFor({ timeout: 10000 });
  await page.screenshot({ path: `${OUT}/e2e-offline.png` });
  console.log('✔ sin conexión sigue mostrando los últimos eventos sincronizados');

  // 6) Crear sin conexión → queda pendiente → se envía al volver
  await page.getByRole('button', { name: 'Evento', exact: true }).click();
  await kick();
  await page.getByPlaceholder('¿Qué hay que agendar?').fill('Comprar regalo');
  await page.getByRole('button', { name: 'Guardar' }).click();
  await page.getByText('Pendiente de envío').first().waitFor({ timeout: 10000 });
  await page.screenshot({ path: `${OUT}/e2e-pending.png` });
  console.log('✔ el cambio sin conexión queda marcado como pendiente');
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 40; i++) {
    if ([...g.calendars.get('hernan@gmail.com')!.events.values()].some((e) => e.summary === 'Comprar regalo')) break;
    await page.waitForTimeout(500);
  }
  if (![...g.calendars.get('hernan@gmail.com')!.events.values()].some((e) => e.summary === 'Comprar regalo')) fail('el pendiente no se envió');
  await page.waitForFunction(() => !document.body.innerText.includes('Pendiente de envío'), null, { timeout: 15000 });
  console.log('✔ al volver la conexión, el pendiente se envía a Google');

  // 7) Eliminar
  await page.getByText('Comprar regalo').first().click();
  await kick();
  await page.getByRole('button', { name: 'Eliminar' }).click();
  await kick();
  await page.getByRole('button', { name: 'Eliminar' }).last().click();
  await page.waitForFunction(() => !document.body.innerText.includes('Comprar regalo'), null, { timeout: 10000 });
  if ([...g.calendars.get('hernan@gmail.com')!.events.values()].some((e) => e.summary === 'Comprar regalo' && e.status !== 'cancelled')) fail('no se eliminó en Google');
  console.log('✔ elimina eventos en Google');

  // 8) Preferencias persistentes del dispositivo
  await page.getByRole('button', { name: 'Calendario', exact: true }).click();
  await page.getByRole('button', { name: 'Mes', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Calendario', exact: true }).waitFor();
  if (!(await page.evaluate(() => JSON.parse(localStorage.getItem('cf-prefs-v1') || '{}').view === 'month'))) fail('no recordó la vista');
  console.log('✔ recuerda las preferencias del dispositivo tras recargar');
  await page.screenshot({ path: `${OUT}/e2e-month.png` });
  await browser.close();
  console.log('E2E OK');
} finally {
  server.kill();
  await g.stop();
}
