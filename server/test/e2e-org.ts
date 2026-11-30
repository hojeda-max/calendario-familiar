// Prueba en navegador real (Chromium) de la etapa 2: tareas, compras, menú, fechas y widgets de inicio,
// con dos dispositivos a la vez (tablet y celular), sincronización entre ellos y uso sin conexión.
// Uso: npx tsx test/e2e-org.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import pg from 'pg';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e_org';
const PORT = 8094;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
const fail = (m: string) => {
  throw new Error(m);
};

const admin = new pg.Client({ connectionString: DB.replace('/cal_e2e_org', '/postgres') });
await admin.connect();
await admin.query('DROP DATABASE IF EXISTS cal_e2e_org WITH (FORCE)');
await admin.query('CREATE DATABASE cal_e2e_org');
await admin.end();

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });
const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' },
  stdio: 'inherit',
});
const db = new pg.Client({ connectionString: DB });
try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  await db.connect();

  const browser = await chromium.launch({ args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
  const opts = { reducedMotion: 'reduce', locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires' };
  const tabletCtx = await browser.newContext({ ...opts, viewport: { width: 1280, height: 800 } });
  const phoneCtx = await browser.newContext({ ...opts, ...devices['iPhone 13'] });
  const tablet = await tabletCtx.newPage();
  const phone = await phoneCtx.newPage();
  for (const p of [tablet, phone]) p.on('pageerror', (e: Error) => console.log('PAGEERROR', e.message));
  const login = async (page: any, email: string, role: string) => {
    await page.goto(BASE);
    await page.evaluate(async ([e, r]: string[]) => {
      await fetch('/api/test/login', { method: 'POST', headers: { 'x-requested-with': 'calendario', 'content-type': 'application/json' }, body: JSON.stringify({ email: e, role: r }) });
    }, [email, role]);
  };
  await login(tablet, 'admin@test.com', 'admin');
  await login(phone, 'julieta@test.com', 'member');

  // ---- Tareas en la tablet ----
  await tablet.goto(BASE + '/tareas');
  await tablet.getByText('No hay tareas pendientes').waitFor();
  await tablet.getByRole('button', { name: 'Tarea', exact: true }).click();
  await tablet.getByPlaceholder('Por ejemplo: sacar la basura').fill('Sacar la basura');
  await tablet.getByRole('dialog').getByRole('button', { name: /Magnolia/ }).click();
  await tablet.getByRole('dialog').getByRole('button', { name: 'Todos los días' }).click();
  await tablet.getByRole('dialog').getByRole('button', { name: '🗑️' }).click();
  await tablet.getByRole('button', { name: 'Guardar' }).click();
  await tablet.getByText('Sacar la basura').waitFor();
  for (const [title, member] of [['Regar las plantas', 'Julieta'], ['Pagar la luz', 'Hernán'], ['Lavar la ropa', 'Familia']]) {
    await tablet.getByRole('button', { name: 'Tarea', exact: true }).click();
    await tablet.getByPlaceholder('Por ejemplo: sacar la basura').fill(title);
    await tablet.getByRole('dialog').getByRole('button', { name: new RegExp(member) }).click();
    await tablet.getByRole('button', { name: 'Guardar' }).click();
    await tablet.getByText(title).waitFor();
  }
  await tablet.waitForTimeout(400);
  await tablet.screenshot({ path: `${OUT}/tareas-tablet.png` });
  await tablet.getByRole('button', { name: 'Completar Sacar la basura' }).click();
  await tablet.getByText(/¡Bien, Magnolia!/).waitFor();
  // Repetitiva diaria: pasa a mañana y aparece como hecha hoy.
  for (let i = 0; i < 20; i++) {
    const r = await db.query(`SELECT to_char(due_date,'YYYY-MM-DD') d FROM tasks WHERE title = 'Sacar la basura'`);
    if (r.rows[0]?.d && r.rows[0].d > today) break;
    await tablet.waitForTimeout(250);
  }
  const t = await db.query(`SELECT to_char(due_date,'YYYY-MM-DD') d, (SELECT count(*) FROM task_log)::int n FROM tasks WHERE title = 'Sacar la basura'`);
  if (!(t.rows[0].d > today) || t.rows[0].n !== 1) fail('la tarea repetitiva no avanzó: ' + JSON.stringify(t.rows));
  console.log('✔ tareas: crear, asignar, completar una repetitiva (pasa a', t.rows[0].d + ')');
  await tablet.getByRole('tab', { name: 'Completadas' }).click();
  await tablet.getByText('marcada por admin@test.com').waitFor();
  await tablet.getByRole('button', { name: 'Reabrir' }).click();
  await tablet.waitForTimeout(500);
  const r2 = await db.query(`SELECT to_char(due_date,'YYYY-MM-DD') d FROM tasks WHERE title = 'Sacar la basura'`);
  if (r2.rows[0].d !== today) fail('reabrir no devolvió la fecha');
  console.log('✔ tareas: historial y reabrir');
  await tablet.getByRole('tab', { name: /Pendientes/ }).click();

  // ---- Compras: celular agrega, la tablet lo ve sola ----
  await tablet.goto(BASE + '/compras');
  await tablet.getByText('La lista está vacía').waitFor();
  await phone.goto(BASE + '/compras');
  await phone.getByPlaceholder('Agregar producto…').fill('Leche');
  if ((await phone.getByLabel('Categoría').inputValue()) !== 'lacteos') fail('no adivinó la categoría de Leche');
  await phone.getByLabel('Cantidad').fill('2');
  await phone.getByRole('button', { name: 'Agregar' }).click();
  for (const p of ['Bananas', 'Yerba', 'Detergente', 'Pan lactal']) {
    await phone.getByPlaceholder('Agregar producto…').fill(p);
    await phone.getByPlaceholder('Agregar producto…').press('Enter');
  }
  await phone.getByText('Detergente').waitFor();
  const t0 = Date.now();
  await tablet.getByText('Pan lactal').waitFor({ timeout: 20000 });
  console.log(`✔ compras: lo que se agrega en el celular aparece en la tablet en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const cats = await db.query(`SELECT name, category FROM shopping_items ORDER BY name`);
  console.log('  categorías:', cats.rows.map((r) => `${r.name}→${r.category}`).join(', '));
  await tablet.getByRole('button', { name: /^Leche/ }).click(); // marcar comprado
  await tablet.getByText('En el carrito · 1').waitFor();
  await tablet.waitForTimeout(300);
  await tablet.screenshot({ path: `${OUT}/compras-tablet.png` });
  await phone.getByText('En el carrito · 1').waitFor({ timeout: 20000 });
  await phone.screenshot({ path: `${OUT}/compras-celular.png` });
  console.log('✔ compras: marcar como comprado se refleja en el otro dispositivo');

  // Sin conexión en el celular (en el súper sin señal).
  await phone.waitForTimeout(1500);
  await phoneCtx.setOffline(true);
  await phone.getByPlaceholder('Agregar producto…').fill('Huevos');
  await phone.getByPlaceholder('Agregar producto…').press('Enter');
  await phone.getByRole('button', { name: /^Bananas/ }).click();
  await phone.getByText('Huevos', { exact: true }).waitFor();
  await phone.getByText(/cambios? pendientes?/).first().waitFor({ timeout: 10000 }).catch(() => {});
  if ((await db.query(`SELECT 1 FROM shopping_items WHERE name = 'Huevos'`)).rowCount) fail('no debería haber llegado sin conexión');
  await phoneCtx.setOffline(false);
  await phone.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 40 && !(await db.query(`SELECT 1 FROM shopping_items WHERE name = 'Huevos'`)).rowCount; i++) await phone.waitForTimeout(500);
  const huevos = await db.query(`SELECT 1 FROM shopping_items WHERE name = 'Huevos'`);
  const bananas = await db.query(`SELECT checked FROM shopping_items WHERE name = 'Bananas'`);
  if (!huevos.rowCount || !bananas.rows[0].checked) fail('los cambios sin conexión no se enviaron');
  console.log('✔ compras: cambios sin conexión quedan pendientes y se envían al volver');
  await tablet.getByText('Huevos', { exact: true }).waitFor({ timeout: 20000 });
  await tablet.getByRole('button', { name: 'Borrar comprados' }).click();
  await tablet.waitForFunction(() => !document.body.innerText.includes('En el carrito'), null, { timeout: 5000 });
  console.log('✔ compras: borrar comprados');

  // Habituales: vuelve a aparecer la leche (ya no está en la lista).
  await tablet.getByRole('complementary').getByRole('button', { name: /Leche/ }).click();
  await tablet.getByRole('main').getByText('Leche', { exact: true }).waitFor();
  console.log('✔ compras: recuperar un producto habitual');

  // ---- Menú semanal ----
  await tablet.goto(BASE + '/menu');
  await tablet.getByRole('button', { name: /^Cena del/ }).first().waitFor();
  const cenaHoy = tablet.locator(`button[aria-label^="Cena del"]`).nth(((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7));
  await cenaHoy.click();
  await tablet.getByPlaceholder('Por ejemplo: milanesas con puré').fill('Milanesas con puré');
  await tablet.getByRole('switch', { name: 'Guardar como comida frecuente' }).click();
  await tablet.getByRole('button', { name: 'Guardar' }).click();
  await tablet.getByText('Milanesas con puré').waitFor();
  // Cargar ingredientes en la comida frecuente y mandarlos a Compras.
  await tablet.getByRole('button', { name: /Comidas frecuentes/ }).click();
  await tablet.getByRole('dialog').getByRole('button', { name: /Milanesas con puré/ }).click();
  await tablet.getByRole('dialog').locator('textarea').fill('Carne para milanesa\nPan rallado\nPapas');
  await tablet.getByRole('button', { name: 'Guardar' }).click();
  await tablet.getByRole('button', { name: 'Cerrar' }).click();
  await cenaHoy.click();
  await tablet.getByRole('button', { name: 'Agregar a Compras' }).click();
  await tablet.getByText(/Se agregaron 3 ingredientes/).waitFor();
  await tablet.getByRole('button', { name: 'Cancelar' }).click();
  for (let i = 0; i < 20 && (await db.query(`SELECT 1 FROM shopping_items WHERE name IN ('Pan rallado','Papas')`)).rowCount! < 2; i++) await tablet.waitForTimeout(250);
  const ing = await db.query(`SELECT name, category FROM shopping_items WHERE name IN ('Carne para milanesa','Pan rallado','Papas')`);
  if (ing.rowCount !== 3) fail('no se agregaron los ingredientes');
  console.log('✔ menú: planificar, guardar comida frecuente y mandar ingredientes a Compras', ing.rows.map((r) => `${r.name}→${r.category}`).join(', '));
  for (const [slot, n, text] of [['Almuerzo', 1, 'Fideos con tuco'], ['Cena', 2, 'Pizza casera'], ['Desayuno', 0, 'Tostadas y frutas']] as const) {
    await tablet.locator(`button[aria-label^="${slot} del"]`).nth(n).click();
    await tablet.getByPlaceholder('Por ejemplo: milanesas con puré').fill(text);
    await tablet.getByRole('button', { name: 'Guardar' }).click();
    await tablet.getByText(text).first().waitFor();
  }
  await tablet.waitForTimeout(300);
  await tablet.screenshot({ path: `${OUT}/menu-tablet.png` });
  await phone.goto(BASE + '/menu');
  await phone.getByText('Milanesas con puré').waitFor();
  await phone.screenshot({ path: `${OUT}/menu-celular.png` });

  // ---- Fechas especiales ----
  await tablet.goto(BASE + '/fechas');
  await tablet.getByRole('button', { name: 'Fecha', exact: true }).click();
  await tablet.getByPlaceholder(/Cumple de Magnolia/).fill('Cumple de Magnolia');
  const bday = `2022-${new Date(Date.parse(today + 'T12:00:00Z') + 18 * 864e5).toISOString().slice(5, 10)}`;
  await tablet.getByRole('dialog').locator('input[type=date]').first().fill(bday);
  await tablet.getByRole('dialog').getByRole('button', { name: /Magnolia/ }).click();
  await tablet.getByRole('button', { name: 'Guardar' }).click();
  await tablet.getByText('18', { exact: true }).waitFor();
  await tablet.getByText(/cumple \d/).waitFor();
  await tablet.getByRole('button', { name: 'Fecha', exact: true }).click();
  await tablet.getByRole('dialog').getByRole('button', { name: /Vacaciones/ }).click();
  await tablet.getByPlaceholder(/Vacaciones en la costa/).fill('Vacaciones en la costa');
  const vac = new Date(Date.parse(today + 'T12:00:00Z') + 40 * 864e5).toISOString().slice(0, 10);
  await tablet.getByRole('dialog').locator('input[type=date]').first().fill(vac);
  await tablet.getByRole('button', { name: 'Guardar' }).click();
  await tablet.getByText('Vacaciones en la costa').waitFor();
  await tablet.waitForTimeout(300);
  await tablet.screenshot({ path: `${OUT}/fechas-tablet.png` });
  console.log('✔ fechas: cumpleaños con edad y cuenta regresiva');

  // Las fechas también aparecen en el calendario (vista Agenda: próximos 30 días), con la edad.
  await tablet.goto(BASE + '/calendario');
  await tablet.getByRole('button', { name: 'Agenda', exact: true }).click();
  const bdayYear = new Date(Date.parse(today + 'T12:00:00Z') + 18 * 864e5).getUTCFullYear() - 2022;
  await tablet.getByText(`Cumple de Magnolia (${bdayYear})`, { exact: false }).first().waitFor();
  await tablet.waitForTimeout(300);
  await tablet.screenshot({ path: `${OUT}/fechas-en-calendario-tablet.png` });
  // (sin calendarios de Google en la prueba hay un aviso encima: se usa dispatchEvent)
  await tablet.getByText('Cumple de Magnolia (', { exact: false }).first().dispatchEvent('click');
  await tablet.getByRole('dialog').getByPlaceholder(/Cumple de Magnolia/).waitFor();
  await tablet.keyboard.press('Escape');
  await tablet.getByRole('button', { name: 'Semana', exact: true }).click();
  console.log('✔ calendario: muestra las fechas especiales y abre su ficha');

  // ---- Inicio con widgets ----
  await tablet.goto(BASE + '/');
  await tablet.getByText(/tareas? para hoy/).waitFor();
  await tablet.getByText('Milanesas con puré').waitFor();
  await tablet.getByText('Cumple de Magnolia').waitFor();
  await tablet.waitForTimeout(400);
  await tablet.screenshot({ path: `${OUT}/inicio-tablet.png` });
  console.log('✔ inicio: widgets de tareas, comidas y cuentas regresivas');
  // Desactivar un widget desde Configuración.
  await tablet.goto(BASE + '/configuracion/general');
  await tablet.getByRole('switch', { name: 'Cuentas regresivas' }).click();
  await tablet.getByRole('button', { name: 'Guardar cambios' }).click();
  await tablet.getByText('Configuración guardada').waitFor();
  await tablet.goto(BASE + '/');
  await tablet.getByText('Milanesas con puré').waitFor();
  if (await tablet.getByText('Cumple de Magnolia').count()) fail('el widget desactivado sigue visible');
  console.log('✔ inicio: los widgets se pueden desactivar');
  await tablet.goto(BASE + '/configuracion/general');
  await tablet.getByRole('switch', { name: 'Cuentas regresivas' }).click();
  await tablet.getByRole('button', { name: 'Guardar cambios' }).click();
  await tablet.getByText('Configuración guardada').waitFor();

  await phone.goto(BASE + '/');
  await phone.getByText('Cumple de Magnolia', { exact: true }).waitFor({ timeout: 40000 });
  await phone.waitForTimeout(300);
  await phone.screenshot({ path: `${OUT}/inicio-celular.png` });
  await phone.goto(BASE + '/tareas');
  await phone.getByText('Regar las plantas').waitFor();
  await phone.screenshot({ path: `${OUT}/tareas-celular.png` });
  await phone.goto(BASE + '/fechas');
  await phone.getByText('Vacaciones en la costa').waitFor();
  await phone.screenshot({ path: `${OUT}/fechas-celular.png` });
  // Navegación "Más" en el celular.
  await phone.getByRole('button', { name: 'Más' }).click();
  await phone.getByRole('dialog').getByRole('button', { name: 'Fechas' }).waitFor();
  console.log('✔ celular: inicio, tareas, fechas y menú "Más"');

  // Modo oscuro en la tablet.
  await tablet.evaluate(() => {
    localStorage.setItem('cf-prefs-v1', JSON.stringify({ ...JSON.parse(localStorage.getItem('cf-prefs-v1') || '{}'), theme: 'dark' }));
  });
  await tablet.goto(BASE + '/tareas');
  await tablet.getByText('Regar las plantas').waitFor();
  await tablet.waitForTimeout(300);
  await tablet.screenshot({ path: `${OUT}/tareas-oscuro.png` });
  await tablet.goto(BASE + '/compras');
  await tablet.getByText('Yerba').waitFor();
  await tablet.screenshot({ path: `${OUT}/compras-oscuro.png` });

  await browser.close();
  console.log('E2E ETAPA 2 OK');
} finally {
  await db.end().catch(() => {});
  server.kill();
}
