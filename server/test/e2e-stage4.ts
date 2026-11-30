// Prueba en navegador real (Chromium) de la etapa 4: rutinas de Magnolia en la tablet (tocar pasos, estrellas,
// celebración, canje de premio), edición de rutinas desde plantilla, "Agendar con una frase" en el celular
// (borrador → confirmación → Google Calendar), captura interpretada por la IA (servidor de Anthropic simulado),
// asistente con resumen del día y superposiciones, y la automatización de rutina en la tablet.
// Uso: npx tsx test/e2e-stage4.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';
import { MockGoogle } from './mock-google.js';
import { encrypt } from '../src/crypto.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e_stage4';
const PORT = 8099;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
const KEY = 'sk-ant-api03-e2e';
const fail = (m: string) => {
  throw new Error(m);
};
mkdirSync(OUT, { recursive: true });
const TZ = 'America/Argentina/Buenos_Aires';
const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const tomorrow = addDays(today, 1);
const dt = (d: string, t: string) => `${d}T${t}:00-03:00`;

// Google simulado: un calendario por adulto y uno de Magnolia.
const g = new MockGoogle();
g.addCalendar('hernan@gmail.com', 'Hernán', 'owner', true);
g.addCalendar('magnolia@gmail.com', 'Magnolia', 'writer');
g.put('hernan@gmail.com', { id: 'dentista', summary: 'Dentista', start: { dateTime: dt(tomorrow, '16:00') }, end: { dateTime: dt(tomorrow, '17:00') } });
g.put('hernan@gmail.com', { id: 'reunion', summary: 'Reunión de trabajo', start: { dateTime: dt(today, '18:00') }, end: { dateTime: dt(today, '19:00') } });
await g.start(9393);

// IA simulada: lee "la invitación" y devuelve un cumpleaños.
let aiCalls = 0;
const ai = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const key = String(req.headers['x-api-key'] ?? '') || String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const json = (s: number, b: unknown) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (key !== KEY) return json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid' } });
    if (req.url!.startsWith('/v1/models/')) return json(200, { type: 'model', id: 'claude-haiku-5-5', display_name: 'Haiku', created_at: '2026-01-01T00:00:00Z' });
    aiCalls++;
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const asked = JSON.stringify(body.messages);
    const out = /Sugerís comidas/.test(JSON.stringify(body.system))
      ? { ideas: [{ name: 'Tarta de verduras', emoji: '🥧', slot: 'cena', ingredients: ['tapas de tarta', 'acelga', 'huevos'] }] }
      : /nataci/i.test(asked)
      ? {
          events: [{
            title: 'Natación', date: addDays(today, 3), endDate: null, allDay: false, startTime: '18:00', endTime: '19:00', memberNames: ['Magnolia'],
            location: 'Club del barrio', description: null, recurrence: 'none', reminderMinutes: null,
          }],
          note: null,
        }
      : {
          events: [{
            title: 'Cumpleaños de Sofi', date: addDays(today, 5), endDate: null, allDay: false, startTime: '17:00', endTime: '19:30', memberNames: ['Magnolia'],
            location: 'Peloteros Kids, Av. Cabildo 1234', description: 'Llevar medias antideslizantes', recurrence: 'none', reminderMinutes: null,
          }],
          note: null,
        };
    json(200, { id: 'msg', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 1, output_tokens: 1 } });
  });
}).listen(9394);

// OpenAI simulado: pasa los audios a texto.
const OAI_KEY = 'sk-proj-e2e';
let audios = 0;
const oai = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const json = (s: number, b: unknown) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (req.headers.authorization !== `Bearer ${OAI_KEY}`) return json(401, { error: { message: 'bad key' } });
    if (req.url!.startsWith('/v1/models/')) return json(200, { id: 'gpt-4o-mini-transcribe', object: 'model' });
    audios++;
    json(200, { text: 'Hola, te aviso que Magnolia arranca natación el jueves a las seis de la tarde en el club del barrio.' });
  });
}).listen(9395);

const a = new pg.Client({ connectionString: DB.replace('/cal_e2e_stage4', '/postgres') });
await a.connect();
await a.query('DROP DATABASE IF EXISTS cal_e2e_stage4 WITH (FORCE)');
await a.query('CREATE DATABASE cal_e2e_stage4');
await a.end();

const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: {
    ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'y',
    GOOGLE_API_BASE: 'http://localhost:9393/calendar/v3', GOOGLE_TOKEN_URL: 'http://localhost:9393/token',
    ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: 'http://localhost:9394',
    OPENAI_API_KEY: OAI_KEY, OPENAI_BASE_URL: 'http://localhost:9395/v1',
  },
  stdio: 'inherit',
});
const db = new pg.Client({ connectionString: DB });
const t0 = Date.now();
const step = (m: string) => console.log(`✔ ${m} (${Math.round((Date.now() - t0) / 1000)} s)`);
try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  await db.connect();
  await db.query(`INSERT INTO google_accounts (email, refresh_token_enc) VALUES ('hernan@gmail.com', $1)`, [encrypt('rt')]);
  const browser = await chromium.launch({ args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const opts = { locale: 'es-AR', timezoneId: TZ };
  const tabletCtx = await browser.newContext({ ...opts, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const phoneCtx = await browser.newContext({ ...opts, ...devices['iPhone 13'] });
  const ipadCtx = await browser.newContext({ ...opts, viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
  const [tablet, phone, ipad] = await Promise.all([tabletCtx.newPage(), phoneCtx.newPage(), ipadCtx.newPage()]);
  for (const p of [tablet, phone, ipad]) p.setDefaultTimeout(30_000);
  for (const [n, p] of [['tablet', tablet], ['phone', phone], ['ipad', ipad]] as const) {
    p.on('pageerror', (e: Error) => console.log(`PAGEERROR ${n}`, e.message));
    p.on('response', async (r: any) => {
      if (r.status() >= 400 && r.url().includes('/api/') && !r.url().includes('/api/test/')) console.log(`HTTP ${r.status()} ${n} ${r.request().method()} ${r.url().replace(BASE, '')} ${(await r.text().catch(() => '')).slice(0, 200)}`);
    });
  }
  const api = (page: any, method: string, path: string, body?: unknown) =>
    page.evaluate(async ([m, p, b]: any) => {
      const r = await fetch(p, { method: m, headers: { 'x-requested-with': 'calendario', ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined });
      const t = await r.text();
      return t ? JSON.parse(t) : null;
    }, [method, path, body]);

  // ---- Preparación: integrantes, calendarios, rutinas y premios (como lo haría un adulto) ----
  await ipad.goto(BASE);
  await api(ipad, 'POST', '/api/test/login', { email: 'hernan@test.com', role: 'admin' });
  // La base nueva ya trae a la familia; se crea solo quien falte.
  const existing = (await api(ipad, 'GET', '/api/bootstrap')).members as { id: number; name: string }[];
  const mk = async (name: string, color: string, avatar: string) =>
    existing.find((m) => m.name === name)?.id ?? ((await api(ipad, 'POST', '/api/members', { name, color, avatar })).id as number);
  const hernan = await mk('Hernán', 'blue', '👨');
  const julieta = await mk('Julieta', 'purple', '👩');
  const magnolia = await mk('Magnolia', 'pink', '🦄');
  await mk('Familia', 'green', '🏠');
  await api(ipad, 'POST', '/api/accounts/1/refresh');
  let boot = await api(ipad, 'GET', '/api/bootstrap');
  for (const cal of boot.calendars) await api(ipad, 'PATCH', `/api/calendars/${cal.id}`, { enabled: true, memberId: cal.summary === 'Magnolia' ? magnolia : hernan });
  if (!boot.ai || boot.aiStatus !== 'ok') fail('la IA no quedó verificada: ' + boot.aiStatus);
  const isoDow = ((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1;
  await api(ipad, 'PUT', '/api/routines/r-noche', {
    memberId: magnolia, title: 'Rutina de la noche', icon: '🌙', period: 'night', bonus: 3, days: [1, 2, 3, 4, 5, 6, 7],
    steps: [
      { id: 'st-n1', title: 'Guardar los juguetes', icon: '🧸', stars: 1 },
      { id: 'st-n2', title: 'Bañarse', icon: '🛁', stars: 1 },
      { id: 'st-n3', title: 'Ponerse el pijama', icon: '🩳', stars: 1 },
      { id: 'st-n4', title: 'Lavarse los dientes', icon: '🪥', stars: 2 },
      { id: 'st-n5', title: 'Leer un cuento', icon: '📖', stars: 1 },
    ],
  });
  await api(ipad, 'PUT', '/api/rewards/w-helado', { memberId: magnolia, title: 'Helado', icon: '🍦', cost: 8 });
  await api(ipad, 'PUT', '/api/rewards/w-peli', { memberId: null, title: 'Elegir la película', icon: '🎬', cost: 20 });
  const s0 = boot.settings;
  await api(ipad, 'PUT', '/api/settings', { ...s0, stars: { ...s0.stars, weeklyGoals: { [magnolia]: 30 } } });
  step('preparación: integrantes, calendarios de Google, rutina de la noche y premios');

  // ---- iPad (adulto): crear la rutina de la mañana desde una plantilla ----
  await ipad.goto(`${BASE}/rutinas?integrante=${magnolia}`);
  await ipad.getByRole('button', { name: /Editar/ }).first().click();
  await ipad.getByRole('button', { name: /Nueva rutina/ }).click();
  await ipad.getByRole('button', { name: /Mañana de fin de semana|Rutina de la mañana/ }).first().waitFor();
  await ipad.getByRole('button', { name: /^☀️ Rutina de la mañana/ }).click();
  const form = ipad.getByRole('dialog').last();
  await form.waitFor();
  // Que corra todos los días, así la prueba funciona cualquier día de la semana.
  for (const d of ['sábado', 'domingo']) {
    const btn = form.getByRole('button', { name: d, exact: true });
    if ((await btn.getAttribute('aria-pressed')) === 'false') await btn.click();
  }
  await ipad.screenshot({ path: `${OUT}/rutina-editor-ipad.png` });
  await form.getByRole('button', { name: 'Guardar' }).click();
  await ipad.waitForTimeout(800);
  const created = await db.query(`SELECT r.id, r.days, count(s.*)::int AS steps FROM routines r JOIN routine_steps s ON s.routine_id = r.id WHERE r.title = 'Rutina de la mañana' GROUP BY r.id`);
  if (!created.rowCount || created.rows[0].steps < 5) fail('no se creó la rutina desde la plantilla');
  if (!created.rows[0].days.includes(isoDow)) console.log('  (la rutina de la mañana no incluye hoy: ' + created.rows[0].days + ')');
  step(`iPad: rutina de la mañana creada desde plantilla (${created.rows[0].steps} pasos)`);

  // ---- Editor de rutinas en celular vertical, iPad y computadora: la hoja entera a la vista y "Guardar" tocable ----
  // (En el iPhone la hoja quedaba dentro de la zona con desplazamiento: cortada arriba y "Guardar" tapado por la barra.)
  const desktopCtx = await browser.newContext({ ...opts, viewport: { width: 1440, height: 900 } });
  const phoneAdminCtx = await browser.newContext({ ...opts, ...devices['iPhone 13'] });
  for (const [label, ctx] of [['celular', phoneAdminCtx], ['iPad', ipadCtx], ['computadora', desktopCtx]] as const) {
    const p = label === 'iPad' ? ipad : await ctx.newPage();
    if (label !== 'iPad') {
      await p.goto(BASE);
      await api(p, 'POST', '/api/test/login', { email: 'hernan@test.com', role: 'admin' });
    }
    await p.goto(`${BASE}/rutinas?integrante=${magnolia}`);
    await p.getByRole('button', { name: /Editar/ }).first().click();
    await p.getByRole('button', { name: /Rutina de la noche/ }).click();
    const dlg = p.getByRole('dialog').last();
    await dlg.getByRole('button', { name: 'Guardar' }).waitFor();
    await p.waitForTimeout(900);
    const check = await p.evaluate(() => {
      const d = [...document.querySelectorAll('[role=dialog]')].at(-1)!;
      const box = d.getBoundingClientRect();
      const save = [...d.querySelectorAll('button')].find((b) => b.textContent?.includes('Guardar'))!.getBoundingClientRect();
      const hit = document.elementFromPoint(save.x + save.width / 2, save.y + save.height / 2);
      const steps = [...d.querySelectorAll('input[aria-label^="Paso"]')].map((i) => i.getBoundingClientRect().width);
      return {
        inBody: d.parentElement?.parentElement === document.body,
        top: box.top, bottom: box.bottom, h: innerHeight, w: innerWidth, right: box.right,
        saveTappable: Boolean(hit?.closest('button')?.textContent?.includes('Guardar')),
        minStep: Math.min(...steps),
      };
    });
    if (!check.inBody) fail(`${label}: la hoja no se dibuja sobre toda la pantalla`);
    if (check.top < 0 || check.bottom > check.h + 1 || check.right > check.w + 1) fail(`${label}: la hoja se sale de la pantalla ${JSON.stringify(check)}`);
    if (!check.saveTappable) fail(`${label}: "Guardar" está tapado ${JSON.stringify(check)}`);
    if (check.minStep < 150) fail(`${label}: el nombre del paso quedó muy angosto (${check.minStep} px)`);
    // El contenido se desplaza dentro de la hoja hasta el último paso.
    await dlg.getByLabel('Paso 5').scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${OUT}/rutina-editar-${label}.png` });
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
    await p.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
  }
  await desktopCtx.close();
  await phoneAdminCtx.close();
  step('editor de rutinas: entero a la vista y con "Guardar" tocable en celular, iPad y computadora');

  // ---- La tablet de la cocina ----
  const code = (await api(ipad, 'POST', '/api/devices/pair-code', {})).code;
  await tablet.goto(BASE);
  await api(tablet, 'POST', '/api/auth/pair', { code, name: 'Tablet cocina' });
  await tablet.goto(`${BASE}/rutinas?integrante=${magnolia}`);
  await tablet.getByRole('tab', { name: 'Noche' }).click();
  if (await tablet.getByRole('button', { name: /Editar/ }).count()) fail('la tablet no debería poder editar rutinas');
  for (const t of ['Guardar los juguetes', 'Bañarse', 'Ponerse el pijama']) {
    await tablet.getByRole('button', { name: t, exact: true }).click();
    await tablet.getByRole('button', { name: `${t} (hecho)` }).waitFor();
  }
  await tablet.waitForTimeout(700);
  await tablet.screenshot({ path: `${OUT}/rutina-tablet.png` });
  // Desmarcar pide confirmación (un toque de más no le quita estrellas).
  await tablet.getByRole('button', { name: 'Bañarse (hecho)' }).click();
  await tablet.getByText('¿Desmarcar?').first().waitFor();
  await tablet.waitForTimeout(2600);
  await tablet.getByRole('button', { name: 'Bañarse (hecho)' }).waitFor();
  for (const t of ['Lavarse los dientes', 'Leer un cuento']) await tablet.getByRole('button', { name: t, exact: true }).click();
  await tablet.getByText(/¡Muy bien, Magnolia!/).waitFor();
  await tablet.waitForTimeout(900);
  await tablet.screenshot({ path: `${OUT}/rutina-celebracion-tablet.png` });
  await tablet.waitForTimeout(1500);
  const bal = (await db.query(`SELECT COALESCE(sum(delta),0)::int n FROM star_log WHERE member_id = $1`, [magnolia])).rows[0].n;
  if (bal !== 6 + 3) fail(`saldo incorrecto: ${bal}`);
  step('tablet: 5 pasos tocados, desmarcar pide confirmación, celebración y 9 ⭐ (6 + bonus 3)');

  // Canjear un premio.
  await tablet.keyboard.press('Escape');
  await tablet.mouse.click(10, 790);
  await tablet.getByText(/¡Muy bien, Magnolia!/).waitFor({ state: 'detached', timeout: 15_000 });
  await tablet.getByRole('tab', { name: /Premios/ }).or(tablet.getByRole('button', { name: /Premios/ })).first().click();
  await tablet.getByRole('button', { name: '¡Canjear!' }).first().click();
  await tablet.getByRole('dialog').getByRole('button', { name: /Canjear/ }).click();
  await tablet.getByText(/¡Canjeaste helado!/).waitFor();
  await tablet.waitForTimeout(900);
  await tablet.screenshot({ path: `${OUT}/premios-tablet.png` });
  const bal2 = (await db.query(`SELECT COALESCE(sum(delta),0)::int n FROM star_log WHERE member_id = $1`, [magnolia])).rows[0].n;
  if (bal2 !== 1) fail(`el canje no descontó: ${bal2}`);
  step('tablet: canje de premio (quedó 1 ⭐)');

  // Un adulto ve el canje en el historial y puede deshacerlo.
  await ipad.goto(`${BASE}/rutinas?integrante=${magnolia}`);
  await ipad.getByRole('tab', { name: /Historial/ }).or(ipad.getByRole('button', { name: /Historial/ })).first().click();
  await ipad.getByRole('button', { name: 'Deshacer' }).first().click();
  await ipad.waitForTimeout(1500);
  const bal3 = (await db.query(`SELECT COALESCE(sum(delta),0)::int n FROM star_log WHERE member_id = $1`, [magnolia])).rows[0].n;
  if (bal3 !== 9) fail(`deshacer el canje no devolvió las estrellas: ${bal3}`);
  step('iPad: deshacer el canje desde el historial (vuelve a 9 ⭐)');

  // ---- Celular: agendar con una frase ----
  await phone.goto(BASE);
  await api(phone, 'POST', '/api/test/login', { email: 'julieta@test.com', role: 'member' });
  await phone.goto(BASE + '/');
  await phone.getByRole('button', { name: 'Agendar con una frase' }).first().click();
  await phone.getByRole('dialog').locator('textarea').fill('Mañana Magnolia tiene pediatra a las 16:30');
  await phone.getByText('Borrador para confirmar').waitFor();
  const title = await phone.getByRole('dialog').getByLabel('Título').inputValue();
  if (title !== 'Pediatra') fail('título interpretado: ' + title);
  await phone.screenshot({ path: `${OUT}/frase-celular.png` });
  await phone.getByRole('button', { name: /^Agendar$/ }).click();
  await phone.getByText('Agendado: Pediatra').waitFor();
  await phone.waitForTimeout(1500);
  const ped = [...g.calendars.get('magnolia@gmail.com')!.events.values()].find((e) => e.summary === 'Pediatra');
  if (!ped) fail('el evento no llegó al calendario de Magnolia');
  if (!ped!.start.dateTime?.startsWith(`${tomorrow}T16:30`)) fail('fecha u hora incorrecta: ' + ped!.start.dateTime);
  step(`celular: "Mañana Magnolia tiene pediatra a las 16:30" → borrador → Google (${ped!.start.dateTime})`);

  // ---- Celular: invitación desde una captura (IA) ----
  await phone.getByRole('button', { name: 'Agendar con una frase' }).first().click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  writeFileSync('/tmp/cf-invitacion.png', png);
  await phone.getByRole('dialog').locator('input[aria-label="Elegir una foto o captura"]').setInputFiles('/tmp/cf-invitacion.png');
  await phone.getByRole('dialog').getByLabel('Título').waitFor();
  const t2 = await phone.getByRole('dialog').getByLabel('Título').inputValue();
  if (t2 !== 'Cumpleaños de Sofi') fail('la IA no completó el borrador: ' + t2);
  await phone.screenshot({ path: `${OUT}/captura-ia-celular.png` });
  await phone.getByRole('button', { name: /^Agendar$/ }).click();
  await phone.getByText('Agendado: Cumpleaños de Sofi').waitFor();
  await phone.waitForTimeout(1500);
  const bday = [...g.calendars.get('magnolia@gmail.com')!.events.values()].find((e) => e.summary === 'Cumpleaños de Sofi');
  if (!bday || !bday.location?.includes('Peloteros')) fail('el cumpleaños no llegó con el lugar');
  step(`celular: captura de una invitación → IA → evento con lugar (${aiCalls} consulta a la IA)`);

  // ---- Celular: nota de voz elegida como archivo ----
  const ogg = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(2000, 1)]);
  writeFileSync('/tmp/cf-nota-de-voz.opus', ogg);
  await phone.getByRole('button', { name: 'Agendar con una frase' }).first().click();
  await phone.getByRole('dialog').locator('input[aria-label="Elegir un audio"]').setInputFiles('/tmp/cf-nota-de-voz.opus');
  await phone.waitForFunction(() => (document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement)?.value.includes('natación'));
  await phone.getByRole('dialog').getByLabel('Título').waitFor();
  const t3 = await phone.getByRole('dialog').getByLabel('Título').inputValue();
  if (t3 !== 'Natación') fail('el audio no se convirtió en el borrador: ' + t3);
  await phone.waitForTimeout(900);
  await phone.screenshot({ path: `${OUT}/audio-celular.png` });
  await phone.getByRole('button', { name: /^Agendar$/ }).click();
  await phone.getByText('Agendado: Natación').waitFor();
  step(`celular: nota de voz (.opus) → texto → IA → borrador "Natación" (${audios} audio)`);

  // ---- Celular: "Compartir" una nota de voz desde WhatsApp (Android) ----
  // Se simula el envío que hace el sistema al destino de "Compartir" del manifiesto; lo atiende el service worker.
  await phone.goto(BASE + '/');
  await phone.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 20_000 }).catch(async () => {
    await phone.reload();
    await phone.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 20_000 });
  });
  await phone.evaluate((bytes: number[]) => {
    const f = document.createElement('form');
    f.method = 'POST';
    f.action = '/compartir';
    f.enctype = 'multipart/form-data';
    const input = document.createElement('input');
    input.type = 'file';
    input.name = 'file';
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'PTT-20261130-WA0007.opus', { type: 'audio/ogg' }));
    input.files = dt.files;
    f.appendChild(input);
    document.body.appendChild(f);
    f.submit();
  }, [...ogg]);
  await phone.waitForURL(/\/asistente/);
  await phone.waitForFunction(() => (document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement)?.value.includes('natación'), null, { timeout: 30_000 });
  await phone.getByRole('dialog').getByLabel('Título').waitFor();
  await phone.waitForTimeout(900);
  await phone.screenshot({ path: `${OUT}/compartir-audio-celular.png` });
  await phone.keyboard.press('Escape');
  step(`celular: nota de voz compartida a la app → Asistente con el borrador (${audios} audios)`);

  // ---- Tablet sin dictado del navegador (como Fully Kiosk): el micrófono graba y se pasa a texto ----
  {
    const kiosk = await browser.newContext({ ...opts, viewport: { width: 1280, height: 800 }, permissions: ['microphone'] });
    // Sin reconocimiento de voz del navegador, con un micrófono simulado (texto plano: lo ejecuta el navegador).
    await kiosk.addInitScript(`
      delete window.SpeechRecognition;
      delete window.webkitSpeechRecognition;
      class FakeRecorder {
        constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; this.ondataavailable = null; this.onstop = null; }
        static isTypeSupported(t) { return t.startsWith('audio/webm'); }
        start() { this.state = 'recording'; window.__recActive = true; }
        stop() {
          this.state = 'inactive';
          window.__recActive = false;
          const head = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...new Array(800).fill(1)]);
          if (this.ondataavailable) this.ondataavailable({ data: new Blob([head], { type: 'audio/webm' }) });
          setTimeout(() => this.onstop && this.onstop(), 0);
        }
      }
      window.MediaRecorder = FakeRecorder;
      navigator.mediaDevices.getUserMedia = async () => {
        if (window.__slowMic) await new Promise((r) => setTimeout(r, 1500)); // el permiso tarda
        return { getTracks: () => [{ stop() {} }] };
      };
    `);
    const k = await kiosk.newPage();
    k.on('pageerror', (e: Error) => console.log('PAGEERROR kiosk', e.message));
    await k.goto(BASE);
    await api(k, 'POST', '/api/test/login', { email: 'hernan@test.com', role: 'admin' });
    await k.goto(BASE + '/asistente');
    await k.getByText('Agendar con una frase').first().click();
    await k.getByRole('button', { name: 'Dictar' }).click();
    await k.getByRole('button', { name: 'Terminar de grabar' }).click();
    await k.waitForFunction(() => (document.querySelector('[role=dialog] textarea') as HTMLTextAreaElement)?.value.includes('natación'), null, { timeout: 30_000 });
    await k.getByRole('dialog').getByLabel('Título').waitFor();
    await k.waitForTimeout(900);
    await k.screenshot({ path: `${OUT}/grabar-tablet.png` });
    // Cerrar mientras se pide el permiso del micrófono: no queda grabando ni se manda nada.
    const before = audios;
    await k.keyboard.press('Escape');
    await k.getByRole('dialog').waitFor({ state: 'detached' });
    await k.evaluate(() => ((window as any).__slowMic = true));
    await k.getByText('Agendar con una frase').first().click();
    await k.getByRole('button', { name: 'Dictar' }).click();
    await k.keyboard.press('Escape');
    await k.waitForTimeout(2500);
    if (await k.evaluate(() => (window as any).__recActive)) fail('quedó grabando después de cerrar');
    if (audios !== before) fail('se mandó un audio después de cerrar');
    await kiosk.close();
    step(`tablet sin dictado: grabar → texto → borrador (${audios} audios)`);
  }

  // ---- Asistente ----
  await phone.goto(BASE + '/asistente');
  await phone.getByText('Resumen').first().waitFor();
  await phone.waitForTimeout(1200);
  await phone.screenshot({ path: `${OUT}/asistente-celular.png`, fullPage: true });
  await ipad.goto(BASE + '/asistente');
  await ipad.getByText('Resumen').first().waitFor();
  await ipad.waitForTimeout(1200);
  await ipad.screenshot({ path: `${OUT}/asistente-ipad.png` });
  step('asistente: resumen del día y sugerencias');

  // ---- Inicio de la tablet con los widgets nuevos ----
  await tablet.goto(BASE + '/');
  await tablet.waitForTimeout(1500);
  await tablet.screenshot({ path: `${OUT}/inicio-tablet.png` });

  // ---- Automatización: a la hora de la rutina, la tablet abre Rutinas sola ----
  const nowHm = new Date().toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  boot = await api(ipad, 'GET', '/api/bootstrap');
  await api(ipad, 'PUT', '/api/settings', { ...boot.settings, automations: { ...boot.settings.automations, morningTime: nowHm, nightTime: nowHm, dailySummary: false } });
  await db.query(`DELETE FROM routine_checks WHERE routine_id = 'r-noche'`);
  await tablet.goto(BASE + '/');
  await tablet.waitForURL(/\/rutinas\?integrante=/, { timeout: 20_000 });
  step('tablet: a la hora de la rutina pendiente se abre Rutinas sola');

  await browser.close();
  console.log('\nTodo OK. Capturas en', OUT);
} finally {
  server.kill();
  g.stop();
  ai.close();
  oai.close();
  await db.end().catch(() => {});
}
