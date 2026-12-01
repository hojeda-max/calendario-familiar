import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, googleConfigured } from './config.js';
import { migrate } from './db.js';
import { seed } from './settings.js';
import { authHook, authRoutes } from './auth.js';
import { apiRoutes } from './api.js';
import { eventRoutes } from './events.js';
import { orgRoutes } from './org.js';
import { routineRoutes } from './routines.js';
import { assistantRoutes } from './assistant.js';
import { startAutomations } from './automations.js';
import { checkAiKey } from './ai.js';
import { checkTranscribeKey, shareFallbackRoutes, transcribeRoutes } from './transcribe.js';
import { photoRoutes } from './photos.js';
import { deviceRoutes } from './devices.js';
import { lockRoutes } from './lock.js';
import { bucketConfigured, checkStorage } from './storage.js';
import { startScheduler } from './sync.js';
import { installErrorHandler } from './errors.js';
import { flushAll, initPush, notifyRoutes, startNotifyScheduler } from './notify.js';

const app = Fastify({
  logger: { level: 'warn' },
  disableRequestLogging: true,
  trustProxy: true,
  bodyLimit: 512 * 1024,
});

await app.register(cookie);
app.addHook('onRequest', authHook);

// Encabezados de seguridad.
app.addHook('onSend', async (req, reply, payload) => {
  reply.header('x-content-type-options', 'nosniff');
  reply.header('referrer-policy', 'same-origin');
  reply.header('x-frame-options', 'DENY');
  reply.header('permissions-policy', 'camera=(), microphone=(self), geolocation=()');
  if (config.isProd) reply.header('strict-transport-security', 'max-age=31536000');
  if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store');
  else if (!req.url.startsWith('/assets/')) {
    reply.header(
      'content-security-policy',
      "default-src 'self'; img-src 'self' data: blob: https://*.googleusercontent.com; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'",
    );
  }
  return payload;
});

installErrorHandler(app);
await authRoutes(app);
await apiRoutes(app);
await eventRoutes(app);
await orgRoutes(app);
await routineRoutes(app);
await assistantRoutes(app);
await app.register(transcribeRoutes);
await app.register(shareFallbackRoutes);
await photoRoutes(app);
await deviceRoutes(app);
await notifyRoutes(app);
await lockRoutes(app);

// Frontend compilado (web/dist).
const here = dirname(fileURLToPath(import.meta.url));
const webDist = [join(here, '../../web/dist'), join(here, '../web/dist')].find(existsSync);
if (webDist) {
  await app.register(fastifyStatic, {
    root: webDist,
    setHeaders(res, path) {
      if (path.includes('/assets/')) res.header('cache-control', 'public, max-age=31536000, immutable');
      else res.header('cache-control', 'no-cache');
    },
  });
  // Rutas de la SPA.
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/assets/')) return reply.code(404).send({ error: 'No encontrado' });
    return reply.header('cache-control', 'no-cache').sendFile('index.html');
  });
}

await migrate();
await seed();
await initPush().catch((e) => console.warn('Notificaciones: no se pudieron preparar', e?.message ?? e));
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`Calendario familiar escuchando en ${config.port} · Google ${googleConfigured() ? 'configurado' : 'SIN configurar'}`);
if (googleConfigured()) startScheduler();
startAutomations();
startNotifyScheduler();
checkAiKey();
checkTranscribeKey();
checkStorage().then(() => console.log(`Fotos: ${bucketConfigured() ? 'bucket' : 'base de datos'}`));

const shutdown = async () => {
  await flushAll().catch(() => {});
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
