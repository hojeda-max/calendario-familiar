import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { GoogleApiError, GoogleAuthError } from './google.js';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function installErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof GoogleAuthError) return reply.code(503).send({ error: 'La cuenta de Google necesita volver a vincularse' });
    if (err instanceof GoogleApiError) return reply.code(502).send({ error: `Google Calendar: ${err.message}` });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: 'Datos inválidos', details: err.issues });
    if (err.validation) return reply.code(400).send({ error: 'Datos inválidos' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    app.log.error(err);
    return reply.code(500).send({ error: 'Error interno del servidor' });
  });
}
