// Prueba en navegador real (Chromium) del PIN opcional por dispositivo: activarlo en la tablet, bloqueo a mano,
// al abrir y por inactividad, PIN incorrecto, quitarlo y ponerlo a distancia, sin conexión, y en el celular.
// Uso: npx tsx test/e2e-lock.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e_lock';
const PORT = 8099;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
const fail = (m: string) => {
  throw new Error(m);
};

const a = new pg.Client({ connectionString: DB.replace('/cal_e2e_lock', '/postgres') });
await a.connect();
await a.query('DROP DATABASE IF EXISTS cal_e2e_lock WITH (FORCE)');
await a.query('CREATE DATABASE cal_e2e_lock');
await a.end();

const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
  stdio: 'inherit',
});
const t0 = Date.now();
const step = (m: string) => console.log(`✔ ${m} (${Math.round((Date.now() - t0) / 1000)} s)`);
try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  const browser = await chromium.launch({ args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const opts = { locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' };
  const tabletCtx = await browser.newContext({ ...opts, viewport: { width: 1024, height: 768 }, hasTouch: true, deviceScaleFactor: 2 });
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
  const code = await admin.evaluate(async () => (await (await fetch('/api/devices/pair-code', { method: 'POST', headers: { 'x-requested-with': 'calendario' } })).json()).code);
  await tablet.goto(BASE);
  await tablet.evaluate(async (c: string) => {
    await fetch('/api/auth/pair', { method: 'POST', headers: { 'x-requested-with': 'calendario', 'content-type': 'application/json' }, body: JSON.stringify({ code: c, name: 'Tablet cocina' }) });
  }, code);
  await tablet.goto(BASE + '/');
  await tablet.getByRole('button', { name: 'Fotos' }).waitFor();
  const lock = tablet.getByTestId('lock-screen');
  if (await lock.count()) fail('sin PIN no debería estar bloqueada');
  if (await tablet.getByRole('button', { name: 'Bloquear ahora' }).count()) fail('sin PIN no debería haber botón de bloquear');
  step('tablet vinculada, sin PIN por defecto');

  // ---- Poner PIN desde la propia tablet ----
  await tablet.goto(BASE + '/configuracion/dispositivo');
  const settings = tablet.getByTestId('lock-settings');
  await settings.getByText('Sin PIN').waitFor();
  await settings.getByRole('button', { name: 'Poner PIN' }).click();
  const dlg = tablet.getByRole('dialog');
  await dlg.getByLabel('PIN nuevo (de 4 a 8 números)').fill('2580');
  await dlg.getByLabel('Repetí el PIN nuevo').fill('2589');
  await dlg.getByText('Los dos PIN no coinciden.').waitFor();
  if (await dlg.getByRole('button', { name: 'Guardar' }).isEnabled()) fail('no debería dejar guardar si no coinciden');
  await dlg.getByLabel('Repetí el PIN nuevo').fill('2580');
  await dlg.getByLabel('Bloquear después de').selectOption('1');
  await dlg.getByRole('button', { name: 'Guardar' }).click();
  await settings.getByText('Activado · se bloquea tras 1 minuto sin uso').waitFor();
  if (await lock.count()) fail('al ponerlo no debería bloquearse enseguida');
  await tablet.screenshot({ path: `${OUT}/pin-ajustes-tablet.png` });
  step('tablet: PIN puesto desde "Este dispositivo"');

  // ---- Bloquear a mano: solo la hora, nada de la app ----
  await tablet.getByRole('button', { name: 'Volver' }).click(); // sin recargar: recargar ya la bloquea
  await tablet.getByRole('button', { name: 'Bloquear ahora' }).click();
  await lock.waitFor();
  const visible = await lock.innerText();
  if (!/\d{1,2}:\d{2}/.test(visible)) fail('la pantalla de bloqueo debería mostrar la hora');
  if (/Tareas|Compras|Calendario|Configuración/.test(visible)) fail('la pantalla de bloqueo deja ver la app: ' + visible);
  await tablet.waitForTimeout(400);
  await tablet.screenshot({ path: `${OUT}/pin-bloqueada-tablet.png` });
  // Con teclado tampoco se llega a la app de abajo: está inerte.
  for (let i = 0; i < 6; i++) await tablet.keyboard.press('Tab');
  const focusBelow = await tablet.evaluate(() => {
    const a = document.activeElement;
    return !!a && a !== document.body && !a.closest('[data-testid="lock-screen"]');
  });
  if (focusBelow) fail('con Tab se puede enfocar algo debajo de la pantalla de bloqueo');
  if (!(await tablet.evaluate(() => (document.getElementById('root') as HTMLElement).inert))) fail('la app debería quedar inerte mientras está bloqueada');
  // Los toques no llegan a la app de abajo.
  await tablet.mouse.click(60, 400);
  await tablet.getByText('Ingresá el PIN').waitFor();
  const key = (d: string) => lock.getByRole('button', { name: d, exact: true }).click();
  for (const d of '1111') await key(d);
  await lock.getByText('PIN incorrecto').waitFor();
  await tablet.screenshot({ path: `${OUT}/pin-teclado-tablet.png` });
  for (const d of '2580') await key(d); // entra sola al completar los 4 números
  await lock.waitFor({ state: 'detached' });
  if (!(await tablet.getByRole('button', { name: 'Fotos' }).isVisible())) fail('después de desbloquear debería verse la app');
  if (await tablet.evaluate(() => (document.getElementById('root') as HTMLElement).inert)) fail('al desbloquear la app debería volver a funcionar');
  step('tablet: bloqueo a mano, PIN incorrecto y desbloqueo');

  // ---- Al abrir la app ----
  await tablet.reload();
  await lock.waitFor();
  await tablet.waitForTimeout(500);
  await lock.click();
  for (const d of '2580') await key(d);
  await lock.waitFor({ state: 'detached' });
  step('tablet: pide el PIN al abrir la app');

  // ---- Por inactividad (1 minuto) ----
  const idleStart = Date.now();
  await lock.waitFor({ timeout: 90_000 });
  const idle = Math.round((Date.now() - idleStart) / 1000);
  if (idle < 55) fail(`se bloqueó demasiado pronto (${idle} s)`);
  step(`tablet: se bloqueó sola tras ${idle} s sin uso`);

  // ---- Sin conexión: se desbloquea con la huella guardada ----
  await tabletCtx.setOffline(true);
  await lock.click();
  for (const d of '9999') await key(d);
  await lock.getByText('PIN incorrecto').waitFor();
  for (const d of '2580') await key(d);
  await lock.waitFor({ state: 'detached' });
  await tabletCtx.setOffline(false);
  step('tablet: sin conexión también se desbloquea (y rechaza el PIN incorrecto)');

  // ---- A distancia: el administrador lo quita y lo vuelve a poner ----
  await tablet.getByRole('button', { name: 'Bloquear ahora' }).click();
  await lock.waitFor();
  await admin.goto(BASE + '/configuracion/acceso');
  await admin.getByText(/Tablet cocina/).first().click();
  const remote = admin.getByTestId('remote-lock');
  await remote.getByText('Activado · se bloquea tras 1 minuto sin uso').waitFor();
  await admin.getByText(/Con PIN/).first().waitFor();
  await remote.scrollIntoViewIfNeeded();
  await admin.screenshot({ path: `${OUT}/pin-admin.png` });
  await remote.getByRole('button', { name: 'Quitar PIN' }).click();
  await remote.getByText('Sin PIN').waitFor();
  await lock.waitFor({ state: 'detached', timeout: 45_000 });
  if (await tablet.getByRole('button', { name: 'Bloquear ahora' }).count()) fail('sin PIN no debería quedar el botón de bloquear');
  step('admin: quitó el PIN a distancia y la tablet se desbloqueó sola');

  await remote.getByRole('button', { name: 'Poner PIN' }).click();
  const adlg = admin.getByRole('dialog').last();
  await adlg.getByLabel('PIN nuevo (de 4 a 8 números)').fill('4321');
  await adlg.getByLabel('Repetí el PIN nuevo').fill('4321');
  await adlg.getByLabel('Bloquear después de').selectOption('10');
  await adlg.getByRole('button', { name: 'Guardar' }).click();
  await remote.getByText('Activado · se bloquea tras 10 minutos sin uso').waitFor();
  await lock.waitFor({ timeout: 45_000 });
  await lock.click();
  for (const d of '2580') await key(d);
  await lock.getByText('PIN incorrecto').waitFor();
  for (const d of '4321') await key(d);
  await lock.waitFor({ state: 'detached' });
  step('admin: puso un PIN nuevo a distancia; la tablet se bloqueó y solo acepta el nuevo');

  // ---- Límite de intentos ----
  await tablet.getByRole('button', { name: 'Bloquear ahora' }).click();
  await lock.click();
  // Se espera la respuesta de cada intento: mientras se comprueba, el teclado no toma números.
  for (let i = 0; i < 5; i++) {
    for (const d of '0000') await key(d);
    await lock.getByRole('alert').filter({ hasText: /PIN incorrecto|Demasiados/ }).waitFor();
    await tablet.waitForTimeout(150);
  }
  await lock.getByText(/Demasiados intentos/).waitFor();
  step('tablet: tras 5 errores pide esperar');
  await admin.evaluate(async () => {
    const devs = (await (await fetch('/api/devices')).json()).devices;
    const t = devs.find((d: any) => d.name === 'Tablet cocina');
    await fetch(`/api/devices/${t.id}/lock`, { method: 'DELETE', headers: { 'x-requested-with': 'calendario' } });
  });
  await lock.waitFor({ state: 'detached', timeout: 45_000 });

  // ---- El celular no se ve afectado; su propio PIN de 6 números ----
  await phone.goto(BASE + '/');
  await phone.getByText('Hoy').first().waitFor();
  if (await phone.getByTestId('lock-screen').count()) fail('el celular no debería estar bloqueado');
  await phone.goto(BASE + '/configuracion/dispositivo');
  await phone.getByTestId('lock-settings').getByRole('button', { name: 'Poner PIN' }).click();
  const pdlg = phone.getByRole('dialog');
  await pdlg.getByLabel('PIN nuevo (de 4 a 8 números)').fill('135790');
  await pdlg.getByLabel('Repetí el PIN nuevo').fill('135790');
  await pdlg.getByRole('button', { name: 'Guardar' }).click();
  await phone.getByTestId('lock-settings').getByText(/Activado/).waitFor();
  await phone.getByTestId('lock-settings').scrollIntoViewIfNeeded();
  await phone.screenshot({ path: `${OUT}/pin-ajustes-celular.png` });
  await phone.reload();
  const plock = phone.getByTestId('lock-screen');
  await plock.waitFor();
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: `${OUT}/pin-bloqueada-celular.png` });
  await plock.tap();
  const dots = await plock.locator('[aria-label$="números ingresados"] span').count();
  if (dots !== 6) fail(`el celular debería mostrar 6 puntos, muestra ${dots}`);
  for (const d of '135') await plock.getByRole('button', { name: d, exact: true }).tap();
  await phone.screenshot({ path: `${OUT}/pin-teclado-celular.png` });
  for (const d of '790') await plock.getByRole('button', { name: d, exact: true }).tap();
  await plock.waitFor({ state: 'detached' });
  // Quitarlo pide el actual (se navega sin recargar: recargar la bloquearía de nuevo).
  await phone.getByRole('button', { name: 'Configuración' }).click();
  await phone.getByTestId('lock-settings').getByRole('button', { name: 'Quitar PIN' }).click();
  await phone.getByRole('dialog').getByLabel('PIN actual').fill('111111');
  await phone.getByRole('dialog').getByRole('button', { name: 'Quitar PIN' }).click();
  await phone.getByText('PIN incorrecto').waitFor();
  await phone.getByRole('dialog').getByLabel('PIN actual').fill('135790');
  await phone.getByRole('dialog').getByRole('button', { name: 'Quitar PIN' }).click();
  await phone.getByTestId('lock-settings').getByText('Sin PIN').waitFor();
  step('celular: no se ve afectado por la tablet; su PIN de 6 números funciona y para quitarlo pide el actual');

  await browser.close();
  console.log('E2E PIN OK');
} catch (e) {
  console.error('E2E FALLÓ:', e);
  process.exitCode = 1;
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 300));
  process.exit();
}
