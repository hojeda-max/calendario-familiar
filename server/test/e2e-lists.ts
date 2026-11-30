// Prueba en navegador real (Chromium) de las listas por voz: dictado en vivo con pausas en el iPad (lista de
// compras), nota de voz en el celular que crea una lista nueva ("para el asado…") con la IA, y tareas dictadas.
// El reconocimiento de voz del navegador se simula; OpenAI y Anthropic también (nunca se usan claves reales).
// Uso: npx tsx test/e2e-lists.ts  (requiere web/dist compilado y PostgreSQL local)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const DB = 'postgres://cal:cal@localhost:5432/cal_e2e_lists';
const PORT = 8121;
const BASE = `http://localhost:${PORT}`;
const OUT = process.env.SHOTS ?? '/tmp';
const KEY = 'sk-ant-api03-e2e-listas';
const OAI_KEY = 'sk-proj-e2e-listas';
const TZ = 'America/Argentina/Buenos_Aires';
const fail = (m: string) => {
  throw new Error(m);
};
mkdirSync(OUT, { recursive: true });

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
    const out = {
      listName: 'Asado',
      items: [
        { name: 'Vacío', qty: '3 kg', category: 'carniceria' },
        { name: 'Chorizos', qty: '6', category: 'carniceria' },
        { name: 'Carbón', qty: '1 bolsa', category: 'otros' },
        { name: 'Pan', qty: '', category: 'panaderia' },
      ],
      note: null,
    };
    json(200, { id: 'msg', type: 'message', role: 'assistant', model: body.model, stop_reason: 'end_turn', stop_sequence: null, content: [{ type: 'text', text: JSON.stringify(out) }], usage: { input_tokens: 1, output_tokens: 1 } });
  });
}).listen(9396);

let audios = 0;
const oai = createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const json = (s: number, b: unknown) => res.writeHead(s, { 'content-type': 'application/json' }).end(JSON.stringify(b));
    if (req.headers.authorization !== `Bearer ${OAI_KEY}`) return json(401, { error: { message: 'bad key' } });
    if (req.url!.startsWith('/v1/models/')) return json(200, { id: 'gpt-4o-mini-transcribe', object: 'model' });
    audios++;
    json(200, { text: 'Che, para el asado del sábado: vacío, dos kilos, no, mejor tres, media docena de chorizos, una bolsa de carbón y pan.' });
  });
}).listen(9397);

const a = new pg.Client({ connectionString: DB.replace('/cal_e2e_lists', '/postgres') });
await a.connect();
await a.query('DROP DATABASE IF EXISTS cal_e2e_lists WITH (FORCE)');
await a.query('CREATE DATABASE cal_e2e_lists');
await a.end();

const server = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
  env: {
    ...process.env, PORT: String(PORT), DATABASE_URL: DB, ALLOW_TEST_LOGIN: '1', NODE_ENV: 'test', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
    ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: 'http://localhost:9396',
    OPENAI_API_KEY: OAI_KEY, OPENAI_BASE_URL: 'http://localhost:9397/v1',
  },
  stdio: 'inherit',
});
const db = new pg.Client({ connectionString: DB });
const t0 = Date.now();
const step = (m: string) => console.log(`✔ ${m} (${Math.round((Date.now() - t0) / 1000)} s)`);

// Dictado simulado: cada "ronda" es lo que el navegador entiende antes de una pausa. Al terminar las rondas,
// el navegador avisa "no se escuchó nada", como pasa al quedarse callado.
const FAKE_SPEECH = `
  window.__rounds = [];
  class FakeRec {
    start() {
      const r = window.__rounds.shift();
      setTimeout(() => {
        if (!r) { this.onerror && this.onerror({ error: 'no-speech' }); this.onend && this.onend(); return; }
        const half = Object.assign([{ transcript: r.slice(0, Math.ceil(r.length / 2)) }], { isFinal: false });
        this.onresult && this.onresult({ resultIndex: 0, results: [half] });
        setTimeout(() => {
          this.onresult && this.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: r }], { isFinal: true })] });
          setTimeout(() => this.onend && this.onend(), 200);
        }, 300);
      }, 300);
    }
    stop() { this.onend && this.onend(); }
    abort() {}
  }
  window.SpeechRecognition = FakeRec;
  window.webkitSpeechRecognition = FakeRec;
`;

try {
  for (let i = 0; i < 60 && !(await fetch(BASE + '/api/health').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 250));
  await db.connect();
  const browser = await chromium.launch();
  const opts = { locale: 'es-AR', timezoneId: TZ };
  const ipadCtx = await browser.newContext({ ...opts, viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
  const phoneCtx = await browser.newContext({ ...opts, ...devices['iPhone 13'] });
  await ipadCtx.addInitScript(FAKE_SPEECH);
  await phoneCtx.addInitScript(FAKE_SPEECH);
  const [ipad, phone] = await Promise.all([ipadCtx.newPage(), phoneCtx.newPage()]);
  for (const [n, p] of [['ipad', ipad], ['phone', phone]] as const) {
    p.setDefaultTimeout(30_000);
    p.on('pageerror', (e: Error) => console.log(`PAGEERROR ${n}`, e.message));
    p.on('response', async (r: any) => {
      if (r.status() >= 400 && r.url().includes('/api/') && !r.url().includes('/api/test/')) console.log(`HTTP ${r.status()} ${n} ${r.request().method()} ${r.url().replace(BASE, '')}`);
    });
  }
  const api = (page: any, method: string, path: string, body?: unknown) =>
    page.evaluate(async ([m, p, b]: any) => {
      const r = await fetch(p, { method: m, headers: { 'x-requested-with': 'calendario', ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined });
      const t = await r.text();
      return t ? JSON.parse(t) : null;
    }, [method, path, body]);

  await ipad.goto(BASE);
  await api(ipad, 'POST', '/api/test/login', { email: 'hernan@test.com', role: 'admin' });
  const existing = (await api(ipad, 'GET', '/api/bootstrap')).members as { id: number; name: string }[];
  const mk = async (name: string, color: string, avatar: string) =>
    existing.find((m) => m.name === name)?.id ?? ((await api(ipad, 'POST', '/api/members', { name, color, avatar })).id as number);
  const hernan = await mk('Hernán', 'blue', '👨');
  await mk('Julieta', 'purple', '👩');
  const magnolia = await mk('Magnolia', 'pink', '🦄');
  // Algo que ya está en la lista: no se repite.
  await api(ipad, 'PUT', '/api/shopping/items/00000000-0000-4000-8000-0000000000aa', { listId: 'super', name: 'Leche', qty: '', category: 'lacteos', checked: false });

  // ---- iPad: dictado en vivo con pausas ----
  await ipad.goto(BASE + '/compras');
  await ipad.getByRole('button', { name: 'Dictar lista' }).click();
  await ipad.evaluate(() => ((window as any).__rounds = ['necesito leche, dos kilos de papa', 'media docena de huevos', 'pan lactal y detergente']));
  await ipad.getByRole('dialog').getByRole('button', { name: 'Dictar' }).click();
  await ipad.getByRole('dialog').getByRole('button', { name: 'Dictar' }).waitFor({ timeout: 15_000 }); // terminó de escuchar
  const said = await ipad.getByRole('dialog').locator('textarea').inputValue();
  if (!/papa, media docena de huevos, pan lactal/.test(said)) fail('el dictado no siguió escuchando entre pausas: ' + said);
  const names = await ipad.getByRole('dialog').getByLabel('Producto').evaluateAll((els: HTMLInputElement[]) => els.map((e) => e.value));
  if (names.join('|') !== 'Leche|Papa|Huevos|Pan lactal|Detergente') fail('borrador inesperado: ' + names.join('|'));
  await ipad.getByRole('dialog').getByText('Ya está en la lista').waitFor();
  await ipad.waitForTimeout(400);
  await ipad.screenshot({ path: `${OUT}/dictar-compras-ipad.png` });
  await ipad.getByRole('button', { name: 'Agregar 5 productos' }).click();
  await ipad.getByText(/Se agregaron 4 productos a «Supermercado» \(1 ya estaba\)/).waitFor();
  await ipad.waitForTimeout(1500);
  const rows = (await db.query(`SELECT name, qty, category FROM shopping_items WHERE list_id = 'super' ORDER BY created_at`)).rows;
  const got = rows.map((r) => `${r.name}:${r.qty}:${r.category}`).join('|');
  if (got !== 'Leche::lacteos|Papa:2 kg:verduleria|Huevos:½ docena:lacteos|Pan lactal::panaderia|Detergente::limpieza') fail('lo guardado no coincide: ' + got);
  await ipad.screenshot({ path: `${OUT}/compras-despues-ipad.png` });
  step('iPad: dictado con 3 pausas → 5 productos con cantidad y categoría, sin repetir la leche');

  // ---- Celular: nota de voz → IA → lista nueva "Asado" ----
  await phone.goto(BASE);
  await api(phone, 'POST', '/api/test/login', { email: 'julieta@test.com', role: 'member' });
  await phone.goto(BASE + '/compras');
  writeFileSync('/tmp/cf-asado.opus', Buffer.concat([Buffer.from('OggS'), Buffer.alloc(2000, 1)]));
  await phone.getByRole('button', { name: 'Dictar lista' }).click();
  await phone.getByRole('dialog').locator('input[aria-label="Elegir un audio"]').setInputFiles('/tmp/cf-asado.opus');
  await phone.getByRole('dialog').getByLabel('Nombre de la lista nueva').waitFor();
  const listName = await phone.getByRole('dialog').getByLabel('Nombre de la lista nueva').inputValue();
  if (listName !== 'Asado') fail('no propuso la lista nueva: ' + listName);
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: `${OUT}/audio-lista-nueva-celular.png` });
  await phone.getByRole('button', { name: 'Agregar 4 productos' }).click();
  await phone.getByText(/Se agregaron 4 productos a «Asado»/).waitFor();
  await phone.waitForTimeout(1500);
  const asado = (await db.query(`SELECT l.name, count(i.*)::int AS n FROM shopping_lists l JOIN shopping_items i ON i.list_id = l.id WHERE l.name = 'Asado' GROUP BY l.name`)).rows;
  if (asado[0]?.n !== 4) fail('la lista Asado no quedó con 4 productos');
  await phone.screenshot({ path: `${OUT}/lista-asado-celular.png` });
  step(`celular: nota de voz → texto (${audios}) → IA (${aiCalls}) → lista nueva «Asado» con 4 productos`);

  // ---- Celular: tareas dictadas ----
  await phone.goto(BASE + '/tareas');
  await phone.getByRole('button', { name: 'Dictar', exact: true }).first().click();
  await phone.evaluate(() => ((window as any).__rounds = ['Magnolia ordenar la pieza, Hernán pagar la luz el viernes', 'y sacar la basura']));
  await phone.getByRole('dialog').getByRole('button', { name: 'Dictar' }).click();
  await phone.getByRole('dialog').getByRole('button', { name: 'Dictar' }).waitFor({ timeout: 15_000 });
  const titles = await phone.getByRole('dialog').getByLabel('Tarea').evaluateAll((els: HTMLInputElement[]) => els.map((e) => e.value));
  if (titles.join('|') !== 'Ordenar la pieza|Pagar la luz|Sacar la basura') fail('tareas inesperadas: ' + titles.join('|'));
  await phone.waitForTimeout(400);
  await phone.screenshot({ path: `${OUT}/dictar-tareas-celular.png` });
  await phone.getByRole('button', { name: 'Agregar 3 tareas' }).click();
  await phone.getByText('Se agregaron 3 tareas').waitFor();
  await phone.waitForTimeout(1500);
  const tasks = (await db.query(`SELECT title, member_id, due_date::text FROM tasks ORDER BY created_at`)).rows;
  const tm = Object.fromEntries(tasks.map((t) => [t.title, t]));
  if (tm['Ordenar la pieza']?.member_id !== magnolia || tm['Pagar la luz']?.member_id !== hernan || !tm['Pagar la luz']?.due_date || tm['Sacar la basura']?.member_id !== null)
    fail('tareas guardadas mal: ' + JSON.stringify(tasks));
  step('celular: tareas dictadas → 3 tareas con integrante y fecha');

  await browser.close();
  console.log(`\nTodo OK. Capturas en ${OUT}`);
} finally {
  server.kill();
  ai.close();
  oai.close();
  await db.end().catch(() => {});
}
