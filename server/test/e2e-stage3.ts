// Prueba en navegador real (Chromium) de la etapa 3: fotos desde el celular, marco en la tablet,
// administración a distancia (orden "Mostrar fotos" y cambio de perfil), pantalla nocturna, estado del
// dispositivo y marco sin conexión con las fotos guardadas en el dispositivo.
// Uso: npx tsx test/e2e-stage3.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e_stage3';
const PORT = 8096;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
const IMG = '/tmp/cf-e2e-imgs';
const fail = (m: string) => {
  throw new Error(m);
};

const a = new pg.Client({ connectionString: DB.replace('/cal_e2e_stage3', '/postgres') });
await a.connect();
await a.query('DROP DATABASE IF EXISTS cal_e2e_stage3 WITH (FORCE)');
await a.query('CREATE DATABASE cal_e2e_stage3');
await a.end();

const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
  stdio: 'inherit',
});
const db = new pg.Client({ connectionString: DB });
const t0 = Date.now();
const step = (m: string) => console.log(`✔ ${m} (${Math.round((Date.now() - t0) / 1000)} s)`);
try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  await db.connect();
  const browser = await chromium.launch({ args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });

  // Fotos de prueba (JPEG reales, una vertical), dibujadas en el navegador.
  mkdirSync(IMG, { recursive: true });
  {
    const p = await (await browser.newContext()).newPage();
    const specs = [[3000, 2000, '#f4845f', '#7a9e7e'], [2400, 1600, '#4b6cb7', '#a1c4fd'], [1800, 2700, '#c05c7e', '#ffb961'], [2000, 1500, '#88b04b', '#f6f7d7']];
    for (let i = 0; i < specs.length; i++) {
      const b64: string = await p.evaluate(async ([w, h, c1, c2]: [number, number, string, string]) => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const x = c.getContext('2d')!;
        const g = x.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, c1);
        g.addColorStop(1, c2);
        x.fillStyle = g;
        x.fillRect(0, 0, w, h);
        x.fillStyle = 'rgba(255,255,255,.85)';
        x.beginPath();
        x.arc(w * 0.3, h * 0.3, Math.min(w, h) * 0.12, 0, 7);
        x.fill();
        x.fillStyle = 'rgba(0,0,0,.25)';
        x.fillRect(0, h * 0.72, w, h * 0.28);
        const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9));
        const buf = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let j = 0; j < buf.length; j++) s += String.fromCharCode(buf[j]);
        return btoa(s);
      }, specs[i] as [number, number, string, string]);
      writeFileSync(`${IMG}/foto${i + 1}.jpg`, Buffer.from(b64, 'base64'));
    }
    await p.close();
  }

  const opts = { locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' };
  const tabletCtx = await browser.newContext({ ...opts, viewport: { width: 1280, height: 800 } });
  const phoneCtx = await browser.newContext({ ...opts, ...devices['iPhone 13'] });
  const adminCtx = await browser.newContext({ ...opts, viewport: { width: 1440, height: 900 } });
  const [tablet, phone, admin] = await Promise.all([tabletCtx.newPage(), phoneCtx.newPage(), adminCtx.newPage()]);
  for (const p of [tablet, phone, admin]) p.setDefaultTimeout(30_000);
  for (const [n, p] of [['tablet', tablet], ['phone', phone], ['admin', admin]] as const) p.on('pageerror', (e: Error) => console.log(`PAGEERROR ${n}`, e.message));
  const login = async (page: any, email: string, role: string) => {
    await page.goto(BASE);
    await page.evaluate(async ([e, r]: string[]) => {
      await fetch('/api/test/login', { method: 'POST', headers: { 'x-requested-with': 'calendario', 'content-type': 'application/json' }, body: JSON.stringify({ email: e, role: r }) });
    }, [email, role]);
  };
  await login(admin, 'hernan@test.com', 'admin');
  await login(phone, 'julieta@test.com', 'member');
  // La tablet se vincula con un código, como en la casa.
  const code = await admin.evaluate(async () => (await (await fetch('/api/devices/pair-code', { method: 'POST', headers: { 'x-requested-with': 'calendario' } })).json()).code);
  await tablet.goto(BASE);
  await tablet.evaluate(async (c: string) => {
    await fetch('/api/auth/pair', { method: 'POST', headers: { 'x-requested-with': 'calendario', 'content-type': 'application/json' }, body: JSON.stringify({ code: c, name: 'Tablet cocina' }) });
  }, code);
  await tablet.goto(BASE + '/');
  await tablet.getByRole('button', { name: 'Fotos' }).waitFor();
  step('tablet vinculada con código');

  // ---- Subir fotos desde el celular ----
  await phone.goto(BASE + '/fotos');
  await phone.getByText('Todavía no hay fotos').waitFor();
  await phone.locator('input[type=file]').setInputFiles([1, 2, 3, 4].map((i) => `${IMG}/foto${i}.jpg`));
  await phone.getByText('4 fotos agregadas').waitFor({ timeout: 60_000 });
  const ph = await db.query('SELECT width, height, bytes, uploaded_by FROM photos ORDER BY width');
  if (ph.rowCount !== 4) fail('no se guardaron las 4 fotos');
  if (Math.max(...ph.rows.map((r: any) => Math.max(r.width, r.height))) > 2048) fail('las fotos no se redujeron');
  if (!ph.rows.some((r: any) => r.height > r.width)) fail('la foto vertical perdió su orientación');
  step(`celular: 4 fotos subidas y reducidas (máx. ${Math.max(...ph.rows.map((r: any) => r.bytes)) >> 10} KB c/u)`);
  // Álbum y texto.
  await phone.getByRole('button', { name: 'Álbum' }).click();
  await phone.getByPlaceholder('Vacaciones 2026').fill('Vacaciones');
  await phone.getByRole('button', { name: 'Guardar' }).click();
  await phone.getByRole('button', { name: /^Todas/ }).click();
  await phone.locator('button[aria-label="Foto"]').first().click();
  await phone.getByPlaceholder('Vacaciones en Bariloche').fill('Atardecer en la costa');
  await phone.getByRole('dialog').locator('select').selectOption({ label: 'Vacaciones' });
  await phone.getByRole('button', { name: 'Cerrar' }).click();
  await phone.waitForTimeout(800);
  const cap = await db.query(`SELECT count(*)::int n FROM photos WHERE caption = 'Atardecer en la costa' AND album_id IS NOT NULL`);
  if (cap.rows[0].n !== 1) fail('no se guardó el texto/álbum');
  await phone.screenshot({ path: `${OUT}/fotos-celular.png` });
  step('celular: álbum y texto de una foto');

  // ---- La tablet: sin botón de subir; ve la lista ----
  // La tablet recién vinculada arranca con el perfil del hogar: fotos tras inactividad y reloj nocturno.
  const prof = await db.query(`SELECT display FROM sessions WHERE name = 'Tablet cocina'`);
  if (prof.rows[0]?.display?.mode !== 'frameIdle' || prof.rows[0].display.night !== 'clock') fail('la tablet no tomó el perfil inicial: ' + JSON.stringify(prof.rows[0]));
  await tablet.getByRole('button', { name: 'Fotos' }).click();
  await tablet.getByText('4 de 4 fotos se muestran en el marco.').waitFor({ timeout: 40_000 });
  if (await tablet.getByRole('button', { name: /Subir fotos/ }).count()) fail('la tablet no debería poder subir fotos');
  await tablet.screenshot({ path: `${OUT}/fotos-tablet.png` });
  await tablet.getByRole('button', { name: /Ver presentación/ }).click();
  const frame = tablet.getByLabel('Marco de fotos. Tocá para volver.');
  await frame.waitFor();
  await tablet.waitForFunction(() => [...document.querySelectorAll('[aria-label^="Marco de fotos"] img')].some((i: any) => i.complete && i.naturalWidth > 0));
  await tablet.waitForTimeout(1800);
  await tablet.screenshot({ path: `${OUT}/marco-tablet.png` });
  await frame.click();
  await frame.waitFor({ state: 'detached' });
  step('tablet: presentación de fotos y vuelta al tocar');

  // ---- Administración a distancia ----
  await admin.goto(BASE + '/configuracion/acceso');
  // Esperar al primer informe de estado de la tablet.
  for (let i = 0; i < 40; i++) {
    const r = await db.query(`SELECT status_at FROM sessions WHERE name = 'Tablet cocina'`);
    if (r.rows[0].status_at) break;
    await tablet.waitForTimeout(500);
  }
  await admin.reload();
  await admin.getByText('Tablet cocina').click();
  await admin.getByRole('dialog').getByText('En línea', { exact: true }).waitFor();
  await admin.waitForTimeout(700);
  await admin.screenshot({ path: `${OUT}/dispositivo-admin.png` });
  await admin.getByRole('button', { name: 'Mostrar fotos' }).click();
  await admin.getByText(/Mostrar fotos: enviado/).waitFor();
  await tablet.evaluate(() => window.dispatchEvent(new Event('online'))); // en la casa llega en ≤ 30 s
  await frame.waitFor({ timeout: 35_000 });
  step('orden remota "Mostrar fotos" aplicada en la tablet');
  await frame.click();

  // Cambiar el perfil a distancia: noche ahora mismo, con reloj nocturno.
  const hm = (d: Date) => d.toLocaleTimeString('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit' });
  const nightStart = hm(new Date(Date.now() - 3600_000));
  const dayStart = hm(new Date(Date.now() + 3 * 3600_000));
  const sheet = admin.getByRole('dialog');
  await sheet.getByRole('button', { name: /Reloj nocturno/ }).click();
  await sheet.getByRole('switch', { name: 'Horario propio' }).click();
  await sheet.locator('input[type=time]').nth(0).fill(dayStart);
  await sheet.locator('input[type=time]').nth(1).fill(nightStart);
  await sheet.getByRole('button', { name: 'Guardar' }).click();
  await admin.getByText(/Guardado\. El dispositivo lo aplica/).waitFor();
  await tablet.evaluate(() => window.dispatchEvent(new Event('online')));
  await tablet.getByText('La configuración de pantalla se actualizó desde otro dispositivo').waitFor({ timeout: 35_000 });
  if ((await tablet.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') fail('la tablet no pasó a tema oscuro de noche');
  // Tras un minuto sin tocarla aparece el reloj nocturno.
  const night = tablet.getByLabel('Pantalla nocturna. Tocá para ver el calendario.');
  await night.waitFor({ timeout: 80_000 });
  await tablet.waitForTimeout(500);
  await tablet.screenshot({ path: `${OUT}/noche-tablet.png` });
  await night.click();
  await night.waitFor({ state: 'detached' });
  step('perfil cambiado a distancia → tema oscuro y reloj nocturno tras 1 minuto');

  // ---- Sin conexión: el marco sigue con las fotos guardadas ----
  let cached = 0;
  for (let i = 0; i < 60 && cached < 8; i++) {
    cached = await tablet.evaluate(async () => (await (await caches.open('photos')).keys()).length);
    if (cached < 8) await tablet.waitForTimeout(500);
  }
  if (cached < 8) fail(`la tablet guardó ${cached} archivos de fotos (se esperaban 8)`);
  await tabletCtx.setOffline(true);
  await tablet.reload();
  await tablet.getByRole('button', { name: 'Fotos' }).waitFor();
  await tablet.getByRole('button', { name: 'Fotos' }).click();
  await tablet.getByRole('button', { name: /Ver presentación/ }).click();
  await tablet.waitForFunction(() => [...document.querySelectorAll('[aria-label^="Marco de fotos"] img')].some((i: any) => i.complete && i.naturalWidth > 0), null, { timeout: 15_000 });
  await tabletCtx.setOffline(false);
  step(`sin conexión: la app abre y el marco muestra fotos guardadas (${cached / 2} fotos en el dispositivo)`);

  // ---- Estado informado ----
  await tablet.evaluate(() => window.dispatchEvent(new Event('online')));
  await tablet.waitForTimeout(3000);
  const st = await db.query(`SELECT status FROM sessions WHERE name = 'Tablet cocina'`);
  if (!st.rows[0].status?.screen) fail('la tablet no informó su estado');
  step(`estado informado: ${JSON.stringify(st.rows[0].status)}`);

  // ---- Capturas extra: iPad, celular horizontal, configuración ----
  const ipadCtx = await browser.newContext({ ...opts, viewport: { width: 1180, height: 820 } });
  const ipad = await ipadCtx.newPage();
  await login(ipad, 'hernan@test.com', 'admin');
  await ipad.goto(BASE + '/fotos');
  await ipad.getByText('4 de 4 fotos').waitFor();
  await ipad.waitForTimeout(600);
  await ipad.screenshot({ path: `${OUT}/fotos-ipad.png` });
  await ipad.goto(BASE + '/configuracion/dispositivo');
  await ipad.getByText('Modo de pantalla').waitFor();
  await ipad.screenshot({ path: `${OUT}/este-dispositivo-ipad.png` });
  await ipad.goto(BASE + '/configuracion/marco');
  await ipad.getByText('Fotos y marco digital').waitFor();
  await ipad.screenshot({ path: `${OUT}/marco-config-ipad.png` });
  await ipad.setViewportSize({ width: 820, height: 1180 });
  await ipad.goto(BASE + '/fotos');
  await ipad.getByRole('button', { name: /Ver presentación|Ver/ }).first().click();
  await ipad.waitForFunction(() => [...document.querySelectorAll('[aria-label^="Marco de fotos"] img')].some((i: any) => i.complete && i.naturalWidth > 0));
  await ipad.waitForTimeout(1800);
  await ipad.screenshot({ path: `${OUT}/marco-ipad-vertical.png` });
  await phone.setViewportSize({ width: 844, height: 390 });
  await phone.goto(BASE + '/fotos');
  await phone.getByRole('button', { name: /Ver/ }).first().click();
  await phone.waitForFunction(() => [...document.querySelectorAll('[aria-label^="Marco de fotos"] img')].some((i: any) => i.complete && i.naturalWidth > 0));
  await phone.waitForTimeout(1800);
  await phone.screenshot({ path: `${OUT}/marco-celular-horizontal.png` });
  step('capturas en iPad y celular');

  await browser.close();
  console.log('\nPrueba de la etapa 3 OK');
} catch (e) {
  console.error('FALLÓ:', e);
  process.exitCode = 1;
} finally {
  await db.end().catch(() => {});
  server.kill();
}
