# Registro de decisiones técnicas

Formato: fecha · decisión · motivo · alternativas descartadas.

### 2026-11-29 · Stack: React + TypeScript + Tailwind (Vite) / Node + Fastify / PostgreSQL / Railway
Sigue la arquitectura propuesta. Fastify en lugar de Express por rendimiento y validación integrada; un solo
servicio sirve API y frontend para no pagar dos servicios. PostgreSQL de Railway en el mismo proyecto.

### 2026-11-29 · Calendario propio, sin FullCalendar
La vista "columnas por día con tarjetas" estilo pantalla familiar no es una vista estándar de FullCalendar y
personalizarla cuesta más que hacerla. Implementación propia: ~600 líneas, sin dependencias, liviana en tablets
económicas. Fechas con `Intl` nativo (sin date-fns/moment) y días como texto `YYYY-MM-DD` en la zona del hogar.

### 2026-11-29 · Google Calendar como fuente de verdad, con copia local
Los eventos viven en Google. El servidor guarda una copia para responder rápido, filtrar por rango y servir
sin conexión. Todas las escrituras van primero a Google; si Google responde OK se actualiza la copia.

### 2026-11-29 · Sincronización incremental con syncToken + repeticiones vía `events.instances`
`events.list` con `singleEvents=false` y `syncToken` trae solo cambios. Para eventos recurrentes se guarda el
"maestro" y se piden sus repeticiones a Google en una ventana de −120/+400 días, así las excepciones y
cancelaciones las resuelve Google (sin reimplementar RRULE). La ventana se renueva una vez por día.
410 Gone → sincronización completa. Sondeo cada 2 minutos (configurable).
Notificaciones push (`events.watch`) evaluadas: requieren renovar canales cada ~7 días y un endpoint público
verificado; la ganancia (segundos vs. 2 minutos) no justifica la complejidad en la etapa 1. Queda como mejora.

### 2026-11-29 · Dispositivos se enteran de cambios por sondeo liviano (`/api/status` cada 30 s)
Devuelve un número de versión; solo si cambió se piden los eventos. Más robusto que WebSocket/SSE en tablets que
pierden Wi-Fi, y casi sin costo.

### 2026-11-29 · Permisos mínimos de Google
`calendar.events` + `calendar.calendarlist.readonly` (no `calendar` completo). Inicio de sesión separado con
`openid email profile`, para que los integrantes puedan entrar sin dar acceso a sus calendarios.

### 2026-11-29 · App de Google en estado "En producción" (no verificada)
Evita el vencimiento de tokens a los 7 días del estado "Prueba". Ver docs/GOOGLE.md.

### 2026-11-29 · Tokens de Google cifrados (AES-256-GCM) y solo en el servidor
La clave sale de `ENCRYPTION_KEY`. El frontend nunca ve tokens de Google.

### 2026-11-29 · Sesiones propias con cookie httpOnly y dispositivo del hogar con código
Cookie `httpOnly`, `Secure`, `SameSite=Lax`, 400 días deslizantes; el token se guarda hasheado (SHA-256).
Roles: administrador, integrante y "dispositivo" (tablet, sin acceso a configuración). La tablet se vincula con
un código de 6 dígitos de un solo uso (15 minutos), sin escribir contraseñas en ella. Sesiones revocables.
CSRF: encabezado obligatorio `X-Requested-With` + SameSite.

### 2026-11-29 · Sin conexión: IndexedDB + service worker + cola de cambios
El service worker (Workbox) guarda la app; IndexedDB guarda configuración y eventos. Los cambios sin conexión se
encolan, se muestran como "Pendiente de envío" y se mandan al volver la conexión. Las altas llevan un id generado
por el cliente que Google usa como id del evento: si un envío se repite, no se duplica.

### 2026-11-29 · Conflictos con etag
Las ediciones mandan `If-Match` con el etag conocido. Si el evento cambió en otro lado, Google responde 412 y la
app avisa sin pisar el cambio ajeno.

### 2026-11-29 · Eventos duplicados por invitaciones
Un mismo evento presente en dos calendarios vinculados (mismo `iCalUID` y horario) se muestra una sola vez con
los avatares de ambos integrantes.

### 2026-11-29 · Rendimiento en uso continuo
Reloj que se actualiza una vez por minuto, sondeo liviano, caché de eventos limitada a 3000, sin animaciones
pesadas, y recarga preventiva diaria a las 4 h si nadie usa la pantalla. Node con `--max-old-space-size=200`.

### 2026-11-29 · Clima con Open-Meteo vía servidor
Gratis y sin clave. El servidor cachea 20 minutos para que todos los dispositivos compartan una consulta.

### 2026-11-29 · Modo demostración independiente
Datos ficticios que viven solo en el navegador, con un cartel visible. No se mezcla con la integración real.

### 2026-11-30 · Etapa 2 en nuestra base de datos (no en Google)
Tareas, compras, menú y fechas viven en PostgreSQL (migración 3, solo tablas nuevas: no toca eventos ni cuentas).
Google Tasks/Keep no tienen la estructura necesaria (categorías, habituales, columnas por integrante) y sumarían
permisos. Se incluyen en el respaldo descargable.

### 2026-11-30 · Ids generados en el dispositivo y escrituras idempotentes
Cada tarea, producto, lista, comida o fecha nueva lleva un UUID creado en el dispositivo y se guarda con `PUT`
(alta o edición). Así se puede crear sin conexión y reintentar sin duplicar. "Completar" manda la fecha que veía el
dispositivo, para que un reintento no avance dos veces una tarea repetitiva.

### 2026-11-30 · Un contador de versión aparte para la organización familiar
`org_version` (en `meta`) cambia con cada cambio de tareas/compras/menú/fechas y viaja en `/api/status`. Separado
del contador de eventos para que tildar un producto no haga que todas las pantallas vuelvan a pedir el calendario.
Con una pantalla de módulo abierta el sondeo pasa de 30 s a 8 s (compras entre dos celulares). WebSocket/SSE
descartados por la misma razón que en la etapa 1 (tablets que pierden Wi-Fi; costo y complejidad).

### 2026-11-30 · Cola de cambios sin conexión compartida
La cola de la etapa 1 (eventos) admite ahora operaciones genéricas de la API. Los cambios se aplican en pantalla al
instante y se envían en orden; si hay algo pendiente, lo nuevo se encola detrás. Si el servidor rechaza un cambio,
se vuelve a leer del servidor y se avisa.

### 2026-11-30 · Tareas repetitivas: una sola tarea que avanza
Al completar una tarea repetitiva se registra en el historial y su fecha pasa a la próxima ocurrencia posterior a
hoy (si estaba atrasada no se acumulan repeticiones). Reabrir deshace la última vez. Más simple que generar
instancias y suficiente para tareas del hogar.

### 2026-11-30 · Categorías de compras sin IA
Diccionario de palabras en español rioplatense + lo que la familia eligió antes para cada producto (tabla de
habituales). Cero costo y funciona sin conexión.

### 2026-11-30 · Configuración compatible hacia atrás
Los campos nuevos (`widgets`, `modules.special`) tienen valor por defecto, y al guardar se combinan con lo guardado:
una tablet con la versión anterior de la app puede guardar sin borrar lo nuevo.

### 2026-11-30 · Feriados desde Google
Se toman del calendario de feriados de Google (id `…#holiday@group.v.calendar.google.com`) si está habilitado; no
se mantiene una lista propia.

### 2026-11-30 · Fotos en un bucket privado de Railway (S3), servidas por la app
Elegido por la familia frente a guardarlas en PostgreSQL (≈10× más caro por GB y respaldos pesados) y Cloudflare R2
(otra cuenta). Railway Buckets: 0,015 USD/GB-mes, sin costo de transferencia. El bucket es privado: las fotos no
tienen enlaces públicos; el servidor las entrega solo a sesiones válidas (`/api/photos/:id/full|thumb`) con
`cache-control: private`. Cliente S3 mínimo (`aws4fetch`, ~3 KB) en vez del SDK de AWS. Sin bucket configurado
(desarrollo y pruebas) se guardan en la tabla `photo_blobs`.

### 2026-11-30 · Las fotos se reducen en el navegador, no en el servidor
2048 px de lado mayor (JPEG 86 %) + miniatura de 480 px. Evita instalar `sharp` (binarios nativos, memoria) en un
servidor con 200 MB, y sube menos datos desde el celular. Los iPhone convierten HEIC a JPEG al elegir la foto.

### 2026-11-30 · Perfil de pantalla por dispositivo, guardado en el servidor
Las preferencias de pantalla (modo, noche, brillo, encendido, quiosco, tema, texto, vista) se guardan en el
navegador y también en la sesión del dispositivo (`sessions.display`, con número de revisión). Así un administrador
las cambia desde el celular sin tocar la tablet. El dispositivo se entera por `/api/status` (mismo sondeo de 30 s;
sin WebSocket). La tablet vinculada con código arranca con fotos tras 10 minutos sin uso, reloj nocturno, pantalla
siempre encendida y modo quiosco; los demás dispositivos, en calendario permanente.

### 2026-11-30 · Órdenes remotas simples con confirmación
Una sola orden pendiente por dispositivo (`sessions.command`): recargar, mostrar fotos, volver al calendario,
sincronizar, identificar. El dispositivo la ejecuta y la confirma en su informe de estado; una orden de más de 15
minutos se descarta (si la tablet estuvo apagada no recarga a destiempo).

### 2026-11-30 · Qué controla la app y qué Fully Kiosk
La app usa lo que el navegador permite: Screen Wake Lock (pantalla encendida), pantalla completa tras un toque,
capas para atenuar y la pantalla nocturna. Brillo, apagar/encender la pantalla y movimiento solo existen dentro de
Fully Kiosk con su "JavaScript Interface" (Plus); la app los usa si los detecta y no depende de ellos.

### 2026-11-30 · Google Photos descartado para la carga automática
Desde 2025 la Library API solo da acceso a lo que creó la propia app; para elegir fotos de la biblioteca hay que usar
el Picker API cada vez. No sirve para un marco que se actualice solo. Fotos propias subidas a la app.

### 2026-11-30 · Frases interpretadas en el navegador; la IA solo como complemento
"Mañana Magnolia tiene pediatra a las 16:30" se interpreta con un analizador propio en español (sin costo, sin
conexión, instantáneo). La IA se usa solo para lo que un analizador no puede: imágenes, correos y textos largos, e
ideas de comidas. Siempre se muestra un borrador para confirmar antes de agendar.

### 2026-11-30 · Claude Haiku con tope diario (aprobado por la familia)
Modelo `claude-haiku-5-5` con salida estructurada (esquema), desde el servidor (la clave nunca llega al navegador ni
a los logs). Tope de 200 consultas por día (`AI_DAILY_LIMIT`). Al arrancar se verifica la clave con una consulta
gratuita (datos del modelo); si no es válida, la app oculta los botones de IA y Configuración lo avisa.

### 2026-11-30 · Estrellas como libro de movimientos
Cada estrella es una fila en `star_log` con una referencia única (paso + día, rutina + día, tarea completada, canje,
objetivo de la semana). Así un reintento sin conexión no suma dos veces, desmarcar o reabrir quita exactamente lo
que sumó, el saldo es una suma y el historial permite deshacer.

### 2026-11-30 · Automatizaciones: las de pantalla en la tablet, las de datos en el servidor
Abrir Rutinas o mostrar el resumen solo tiene sentido en la pantalla del hogar (dispositivos vinculados), así que lo
decide la tablet con su reloj. Súper desde el menú y regalos de cumpleaños corren en el servidor cada minuto, con
una marca en `meta` para que cada una pase una sola vez.

### 2026-11-30 · Micrófono permitido solo para la propia app
`Permissions-Policy: microphone=(self)` para el dictado con el reconocimiento de voz del navegador (gratis). Cámara y
ubicación siguen bloqueadas.

### 2026-11-30 · Notas de voz con OpenAI (aprobado por la familia)
Claude no recibe audio, así que las notas de voz se pasan a texto con `gpt-4o-mini-transcribe` de OpenAI (~0,003
USD por minuto) y después se interpretan como cualquier texto. Se eligió frente a Whisper en el dispositivo (gratis,
pero ~80 MB de descarga y lento en la tablet) y a Google Speech-to-Text (requiere activar facturación en Google
Cloud). El audio va directo del navegador al servidor y a OpenAI; no se guarda. Tope de 100 audios por día. El
destino "Compartir" (Web Share Target) lo atiende el service worker, que guarda el archivo un momento en el
dispositivo y abre el Asistente; si el service worker aún no está activo, el servidor responde con el Asistente vacío.

### 2026-11-30 · Listas dictadas: intérprete local primero, IA para notas de voz
Una lista dictada ("leche, dos kilos de papa y pan") se parte y se interpreta en el dispositivo (gratis, sin
conexión): separadores, cantidades habladas, muletillas y el catálogo de habituales para nombre y categoría. Las
notas de voz suelen traer muletillas y correcciones, así que, si la IA está activada, el texto transcripto lo ordena
Claude Haiku (misma clave y mismo tope diario de 200 consultas; sin costo nuevo). Siempre hay un borrador para
confirmar. El dictado de listas sigue escuchando entre pausas (se vuelve a arrancar el reconocimiento del navegador
hasta tocar ■, máximo 3 minutos, y se corta si el navegador termina 3 veces seguidas sin texto).

### 2026-12-01 · Avisos con Web Push estándar, sin servicios pagos
Los avisos usan Web Push (el mismo mecanismo que Apple, Google y Mozilla ofrecen gratis a las apps web instaladas).
Se descartaron Firebase Cloud Messaging, OneSignal y similares: suman cuentas y scripts de terceros sin ventaja para
una sola familia. Las claves VAPID se generan solas la primera vez y se guardan cifradas en `meta` (o se fijan con
`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`). El pedido se arma con `web-push` y se envía con `fetch`; si el servicio
responde 404/410 la suscripción se borra.

### 2026-12-01 · Avisos por persona, nunca a la tablet del hogar
Las preferencias viven en `users.notify` (y `users.member_id` dice qué integrante es cada persona, para las tareas).
Cada dispositivo suscripto queda atado a su sesión (`push_subscriptions.session_id`): cerrar sesión o revocar el
dispositivo corta los avisos. Las sesiones de dispositivo (tablet) no pueden suscribirse, para que lo que se ve en
casa no dependa de quién la use.

### 2026-12-01 · Novedades del calendario a partir del cambio real
Al aplicar un evento de Google se compara con la copia local: si el etag es el mismo es el eco de un cambio ya
conocido (por ejemplo, hecho desde la app) y no se avisa; si solo cambió algo sin importancia (no título, horario,
lugar ni descripción) tampoco. La sincronización completa (primera vez o token vencido) nunca avisa. Los feriados y
los eventos de otro color en calendarios filtrados no avisan.

### 2026-12-01 · Novedades agrupadas
Cada novedad entra en un grupo (por ejemplo, "lista Supermercado + quien agregó"); el grupo se manda 20 segundos
después del primer cambio, en un solo aviso. Los recordatorios y cumpleaños se anotan en `notify_sent` para no
repetirse aunque el servidor se reinicie.

### 2026-12-01 · PIN por dispositivo: bloqueo en la app, PIN comprobado en el servidor
El pedido fue que la niñera no vea la app en la tablet de casa. El PIN es opcional y de cada dispositivo (no del
usuario). Bloqueada, la app tapa todo y solo muestra hora y fecha (o fotos, si se elige). El PIN se comprueba en
el servidor (hash scrypt y límite de intentos) y un administrador lo puede quitar a distancia si se olvida. Es
una protección para quien usa la pantalla, no para quien tenga acceso técnico al dispositivo: los datos para usar
sin conexión siguen guardados en el navegador, como antes.

### 2026-12-07 · Inicio distinto en el celular
Hernán trajo como referencia otra app familiar. Se tomaron dos ideas, solo para el celular vertical (hasta 640 px de
ancho): una tarjeta grande de **hoy** arriba y, debajo, una tarjeta por sección con un resumen ("6 cosas por
comprar", "4 para hoy · 1 atrasada"). La tablet y el iPad siguen con la semana, porque se miran de lejos. Se usan los
colores propios: los eventos llevan el color del integrante (barra y avatar) y los textos van en tinta oscura o
`ink-2`, nunca gris claro sobre pastel. Los íconos de sección van todos en el color de acento, para no confundirlos
con los colores de las personas. En el celular las tarjetas reemplazan a los widgets de inicio, así que los
interruptores de Configuración → General → Pantalla de inicio solo cambian la tablet.
