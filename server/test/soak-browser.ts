// Prueba de resistencia: simula muchas horas de uso (cambios remotos, sondeos y navegación)
// y mide la memoria JS de la página al principio y al final.
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createRequire } from 'node:module';
import { MockGoogle } from './mock-google.js';
import { encrypt } from '../src/crypto.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_soak';
const PORT = 8093;
const BASE = `http://localhost:${PORT}`;
const ROUNDS = Number(process.env.ROUNDS ?? 300);
const g = new MockGoogle();

const admin = new pg.Client({ connectionString: DB.replace('/cal_soak', '/postgres') });
await admin.connect();
await admin.query('DROP DATABASE IF EXISTS cal_soak WITH (FORCE)');
await admin.query('CREATE DATABASE cal_soak');
await admin.end();
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
g.addCalendar('h@gmail.com', 'Hernán', 'owner', true);
for (let i = 0; i < 60; i++) {
  const d = new Date(Date.parse(today) + (i - 20) * 864e5).toISOString().slice(0, 10);
  g.put('h@gmail.com', { id: 'e' + i, summary: 'Evento ' + i, start: { dateTime: `${d}T10:00:00-03:00` }, end: { dateTime: `${d}T11:00:00-03:00` } });
}
await g.start(9393);
const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y',
    GOOGLE_API_BASE: 'http://localhost:9393/calendar/v3', GOOGLE_TOKEN_URL: 'http://localhost:9393/token', NODE_ENV: 'test' },
  stdio: 'inherit',
});
try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  const c = new pg.Client({ connectionString: DB });
  await c.connect();
  await c.query(`INSERT INTO google_accounts (email, refresh_token_enc) VALUES ('h@gmail.com', $1)`, [encrypt('rt')]);
  await c.end();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' });
  const page = await ctx.newPage();
  const api = (m: string, p: string, b?: unknown) =>
    page.evaluate(async ([m, p, b]: any) => (await fetch(p, { method: m, headers: { 'x-requested-with': 'calendario', ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined })).json(), [m, p, b]);
  await page.goto(BASE);
  await api('POST', '/api/test/login', { email: 'a@test.com', role: 'admin' });
  await api('POST', '/api/accounts/1/refresh');
  await api('PATCH', '/api/calendars/1', { enabled: true, memberId: 1 });
  await page.goto(BASE);
  await page.getByText('Evento 20').first().waitFor();
  const cdp = await ctx.newCDPSession(page);
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const m = await cdp.send('Performance.getMetrics');
    const get = (n: string) => m.metrics.find((x: any) => x.name === n)?.value;
    return { heapMB: +(get('JSHeapUsedSize') / 1048576).toFixed(2), nodes: get('Nodes'), listeners: get('JSEventListeners') };
  };
  await cdp.send('Performance.enable');
  const start = await heap();
  console.log('inicio', start);
  for (let i = 0; i < ROUNDS; i++) {
    g.put('h@gmail.com', { id: 'e' + (i % 60), summary: `Evento ${i % 60} v${i}` });
    await api('POST', '/api/sync');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    if (i % 10 === 0) {
      await page.getByRole('button', { name: 'Siguiente' }).click();
      await page.getByRole('button', { name: 'Hoy', exact: true }).click();
    }
    await page.waitForTimeout(30);
    if (i % 100 === 99) console.log('ronda', i + 1, await heap());
  }
  await page.waitForTimeout(1500);
  const end = await heap();
  console.log('final', end);
  const growth = end.heapMB - start.heapMB;
  console.log(`crecimiento de memoria tras ${ROUNDS} ciclos: ${growth.toFixed(2)} MB; nodos DOM ${start.nodes} → ${end.nodes}`);
  await browser.close();
  if (growth > 5 || end.nodes > start.nodes * 1.5) throw new Error('posible pérdida de memoria');
  console.log('SOAK OK');
} finally {
  server.kill();
  await g.stop();
}
