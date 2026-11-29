// Configuración leída de variables de entorno. Los secretos nunca llegan al frontend.
function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Falta la variable de entorno ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === 'production';

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: req('DATABASE_URL', isProd ? undefined : 'postgres://cal:cal@localhost:5432/cal'),
  // URL pública (sin barra final), usada para el redirect de OAuth.
  appUrl: (process.env.APP_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:8080')).replace(/\/$/, ''),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  // Clave para cifrar los refresh tokens de Google en la base (32 bytes en base64 o cualquier frase larga).
  encryptionKey: req('ENCRYPTION_KEY', isProd ? undefined : 'dev-only-encryption-key-change-me'),
  // Correos que pueden entrar como administradores la primera vez (separados por coma).
  adminEmails: (process.env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  // Solo para pruebas: permite apuntar a un servidor simulado de Google. En producción se ignora.
  googleApiBase: (!isProd && process.env.GOOGLE_API_BASE) || 'https://www.googleapis.com/calendar/v3',
  googleTokenUrl: (!isProd && process.env.GOOGLE_TOKEN_URL) || 'https://oauth2.googleapis.com/token',
  // Solo para pruebas automáticas locales: habilita /api/test/login. Nunca en producción.
  allowTestLogin: !isProd && process.env.ALLOW_TEST_LOGIN === '1',
};

export const googleConfigured = () => Boolean(config.googleClientId && config.googleClientSecret);
