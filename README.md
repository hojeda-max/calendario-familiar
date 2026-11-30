# Calendario familiar

Centro de organización familiar para una tablet fija en la cocina (y también iPad, iPhone y computadoras).
Diseño propio, inspirado en las pantallas familiares tipo "Skylight", con **Google Calendar como almacenamiento y sincronización** de los eventos.

- Interfaz en español, formato 24 h, semana que empieza el lunes, zona `America/Argentina/Buenos_Aires`.
- Aplicación web progresiva (PWA) instalable, que funciona sin conexión con los últimos datos.
- Privada: solo entran las cuentas de Google autorizadas y los dispositivos vinculados con código.

## Estado

**Etapas 1 a 4 implementadas**: calendario, tareas, compras, menú, clima, fechas especiales, fotos y marco digital, rutinas infantiles con estrellas y premios, asistente familiar (agendar con una frase o una captura, resumen del día, superposiciones, sugerencias) y automatizaciones. Ver [docs/BITACORA.md](docs/BITACORA.md) para funcionalidades, pendientes y decisiones.

| Documento | Contenido |
|---|---|
| [docs/BITACORA.md](docs/BITACORA.md) | Funcionalidades implementadas, pendientes y próximas etapas |
| [docs/DECISIONES.md](docs/DECISIONES.md) | Registro de decisiones técnicas |
| [docs/GOOGLE.md](docs/GOOGLE.md) | Cómo crear las credenciales de Google (sin reautorizar cada 7 días) |
| [docs/TABLET.md](docs/TABLET.md) | Cómo configurar una tablet Android como pantalla dedicada |
| [docs/COSTOS.md](docs/COSTOS.md) | Costos estimados de infraestructura |
| [docs/INVESTIGACION.md](docs/INVESTIGACION.md) | Investigación de referencia (Skylight Calendar) |

## Arquitectura

```
Navegador / PWA (React + TypeScript + Tailwind)
   │  caché local (IndexedDB) + service worker + cola de cambios sin conexión
   ▼
Servidor Node.js (Fastify)  ── sesiones, permisos, API propia, clima
   │                    └──── Google Calendar API (OAuth 2.0, tokens cifrados)
   ▼
PostgreSQL (configuración, integrantes, sesiones, caché de eventos)
```

- `web/`: frontend (Vite, React 19, Tailwind 4, vite-plugin-pwa). Calendario propio, sin FullCalendar ni iframes de Google.
- `server/`: backend (Fastify 5, `pg`, `zod`). Un solo proceso sirve la API y el frontend compilado.
- Google Calendar es la fuente de verdad de los eventos; la base guarda una copia para mostrar rápido y sin conexión.

## Variables de entorno (servidor)

| Variable | Descripción |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL (en Railway: `${{Postgres.DATABASE_URL}}`) |
| `APP_URL` | URL pública, por ejemplo `https://app-production-cb4f3fbf.up.railway.app` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Cliente OAuth de Google (ver docs/GOOGLE.md) |
| `ENCRYPTION_KEY` | Frase larga aleatoria para cifrar los tokens de Google en la base |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION` | Bucket privado para las fotos (en Railway: referencias a las variables del bucket). Sin ellas, las fotos se guardan en PostgreSQL. `S3_URL_STYLE=path` si el proveedor no usa subdominios |
| `ANTHROPIC_API_KEY` | Opcional. Clave de la API de Claude (console.anthropic.com → API Keys, empieza con `sk-ant-api…`) para leer capturas, invitaciones y textos largos e ideas de comidas. Sin ella, todo lo demás funciona (las frases se interpretan gratis en el navegador). Nunca se registra en los logs |
| `OPENAI_API_KEY` | Opcional. Clave de OpenAI (platform.openai.com → API keys) para pasar notas de voz a texto (`gpt-4o-mini-transcribe`). Sin ella, el dictado en vivo sigue funcionando. Nunca se registra en los logs |
| `TRANSCRIBE_DAILY_LIMIT` | Opcional. Máximo de audios por día (100 por defecto) |
| `AI_DAILY_LIMIT` | Opcional. Máximo de consultas a la IA por día (200 por defecto) |
| `ADMIN_EMAILS` | Correos que entran como administradores la primera vez (separados por coma) |
| `NODE_ENV` | `production` |

## Desarrollo local

Requisitos: Node 22 y PostgreSQL.

```bash
cd server && npm install && npm run dev      # API en http://localhost:8080 (base: postgres://cal:cal@localhost:5432/cal)
cd web && npm install && npm run dev         # interfaz en http://localhost:5173 (redirige /api al servidor)
```

Sin credenciales de Google se puede probar la interfaz con **"Ver demostración"** en la pantalla de inicio (datos ficticios, solo en ese navegador).

## Pruebas

```bash
cd server
npm test                          # 43 pruebas: Google simulado, etapas 2, 3 (S3 simulado), 4 (IA simulada) y audios (OpenAI simulado)
cd ../web && npm run build && cd ../server
npx tsx test/e2e-browser.ts       # prueba en Chromium real: crear/editar/eliminar, sin conexión, cola pendiente
npx tsx test/e2e-org.ts           # etapa 2 en Chromium: tablet + celular, sincronización y sin conexión
npx tsx test/e2e-stage3.ts        # etapa 3 en Chromium: fotos, marco, noche, administración remota, sin conexión
npx tsx test/e2e-stage4.ts        # etapa 4 en Chromium: rutinas, premios, frase, captura, nota de voz y compartir → Google
cd ../web && ../server/node_modules/.bin/tsx --test test/nlp.test.ts   # 21 frases en español
```

Las pruebas usan un servidor simulado de Google (`server/test/mock-google.ts`) que reproduce syncToken incremental,
eventos recurrentes con excepciones, cancelaciones, `If-Match`/etag, 410 Gone e `invalid_grant`.

## Despliegue

Railway construye la imagen con el `Dockerfile` de la raíz en cada push a `main`.
