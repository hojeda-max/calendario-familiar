# Bitácora: funcionalidades, pendientes y etapas

## Etapa 1 · Calendario funcional

### Implementado
- Pantalla principal para tablet horizontal: nombre del hogar, fecha, reloj, clima (actual, máx./mín., pronóstico 5 días), indicador de conexión y sincronización, acceso a configuración.
- Navegación lateral (tablet) / inferior (celular): Inicio, Calendario, Tareas, Compras, Menú, Rutinas, Fotos (los módulos de etapas siguientes muestran "Próximamente" y se pueden ocultar).
- Vistas: **semana** (7 columnas, por defecto), **mes**, **día** (grilla horaria con superposiciones y línea de hora actual), **agenda** (30 días) y **por integrante**.
- Navegación: anterior/siguiente, "Hoy", selector de fecha, deslizar con el dedo; vuelta automática a hoy tras inactividad y al cambiar el día.
- Filtros por integrante (chips) y por calendario; preferencias guardadas por dispositivo.
- Detalle de evento al tocarlo (fecha, hora, repetición, ubicación con enlace a mapas, recordatorio, notas, integrantes, calendario).
- Crear eventos (botón y tocando un día o una franja horaria), editar y eliminar, con: título, integrante/calendario, fecha y hora (selector de 24 h), día completo, varios días, ubicación, notas, repetición (diaria, semanal, días hábiles, mensual, anual) y recordatorio.
- Eventos recurrentes: editar o eliminar "solo este" o "toda la serie".
- Integración real con Google Calendar: varias cuentas, detección de calendarios (incluidos compartidos), elegir cuáles mostrar, asociarlos a integrantes, importación, sincronización incremental bidireccional, permisos de solo lectura respetados, conflictos (etag), duplicados, 410, revocación.
- Autenticación con Google (correos autorizados), roles administrador/integrante, tablet vinculada por código, revocación de sesiones.
- Configuración: hogar, ubicación del clima (búsqueda), horario diurno/nocturno, frecuencia de sincronización, módulos visibles, integrantes (nombre, color, inicial/emoji o foto), calendarios, usuarios, dispositivos, respaldo descargable; y por dispositivo: tema, tamaño de texto, vista inicial, vuelta a hoy, pantalla completa.
- Tema claro/oscuro automático según horario (07:00 / 23:00 por defecto).
- PWA instalable (manifest, íconos, service worker, standalone/fullscreen), actualización controlada, funcionamiento sin conexión con cola de cambios pendientes.
- Diseño responsive: tablet horizontal (semana completa), iPad, celular (agenda vertical con botón flotante).
- Modo demostración.

### Verificado
- 15 pruebas de integración del servidor contra un Google Calendar simulado (`npm test`).
- Prueba en Chromium real (`test/e2e-browser.ts`): ver eventos, crear, recibir un evento creado en otro dispositivo, editar, eliminar, sin conexión, pendiente que se envía al volver la conexión, preferencias tras recargar.
- Capturas en tablet 1280×800, iPhone y modo oscuro.

### Pendiente para cerrar la Etapa 1 (requiere a la persona)
- Credenciales OAuth de Google (ver docs/GOOGLE.md) y correos autorizados.
- Repositorio en GitHub para el despliegue continuo.
- Prueba de aceptación en iPad/iPhone reales con cuentas reales (criterios 1 a 14).

### Mejoras posibles (no bloqueantes)
- Notificaciones push de Google (`events.watch`) para ver cambios en segundos en lugar de ~2 minutos.
- Dominio propio.
- Mover eventos recurrentes entre calendarios desde la app (hoy se hace desde Google).

## Etapa 2 · Organización familiar

### Implementado (2026-11-30)
- **Tareas** (`/tareas`): título, descripción, responsable, fecha límite, prioridad (baja/normal/alta), repetición
  (diaria, días hábiles, semanal, cada 2 semanas, mensual) e ícono. Vista **por integrante** (una columna por
  persona, estilo tablero de tareas) en tablet y **lista** agrupada (atrasadas, hoy, esta semana, más adelante, sin
  fecha) en celular. Completar con un toque (con animación y mensaje), reabrir, pestaña **Completadas** con el
  historial por día y quién la marcó. Las repetitivas pasan solas a la próxima fecha al completarse.
- **Compras** (`/compras`): varias listas, agregado rápido con cantidad, **categoría adivinada** (verdulería,
  carnes, lácteos, almacén, limpieza, etc.; aprende la que use la familia), marcar comprado, "En el carrito",
  borrar comprados, editar/mover/quitar productos y **Habituales** (los más comprados, para volver a agregarlos con
  un toque). Sugerencias mientras se escribe.
- **Menú semanal** (`/menu`): grilla de 7 días × desayuno/almuerzo/merienda/cena (lista por día en celular),
  semana anterior/siguiente, **comidas frecuentes** reutilizables con ícono e **ingredientes**, y botón
  "Agregar a Compras" que manda los ingredientes a la lista (sin duplicar los que ya están).
- **Fechas especiales** (`/fechas`): cumpleaños (con edad que cumple), aniversarios, viajes, vacaciones (rango de
  días), feriados y eventos, que se repiten o no cada año, con integrante e ícono, y **cuenta regresiva** en tarjetas.
  Feriados automáticos desde el calendario de feriados de Google si está habilitado. Desde el detalle de un evento
  del calendario: "Destacar con cuenta regresiva".
- **Widgets de Inicio**, junto a los integrantes: tareas para hoy (y atrasadas), comidas de hoy, próximas cuentas
  regresivas y próximo feriado. Cada uno se activa/desactiva en Configuración → General → Pantalla de inicio.
- **Clima ampliado**: sensación térmica, probabilidad de lluvia, humedad, viento, amanecer/atardecer, próximas
  16 horas y 6 días con barra de mínima/máxima; aviso de lluvia probable en las próximas horas. Ubicación
  configurable (ya estaba). Si la consulta ampliada fallara, se usa la básica.
- **Sincronización entre dispositivos**: lo que se cambia en uno aparece en los demás en ~8 s con la pantalla del
  módulo abierta (30 s en el resto). **Sin conexión**: se ven los últimos datos y los cambios quedan pendientes y se
  envían al volver (con ids generados en el dispositivo, sin duplicar).
- Celular: el menú inferior suma "Más" para los módulos que no entran (Menú, Fechas, Rutinas, Fotos).
- Respaldo descargable ahora incluye tareas, historial, compras, menú y fechas.
- 30/11: las **Fechas** (cumpleaños con la edad, aniversarios, viajes, vacaciones…) aparecen solas en todas las
  vistas del calendario como eventos de todo el día, con el color del integrante. Al tocarlas se abre su ficha
  para editarlas. No se escriben en Google; si una fecha se creó con "Destacar con cuenta regresiva" desde un
  evento, no se repite. Respeta el filtro por integrante y se apaga junto con el módulo Fechas.

### Verificado
- 9 pruebas nuevas del servidor (`test/org.test.ts`): tareas (repetitivas, reintentos sin duplicar, reabrir),
  compras, habituales, menú, fechas, feriados, permisos, respaldo y compatibilidad con la configuración anterior.
- Prueba en Chromium con **tablet y celular a la vez** (`test/e2e-org.ts`): lo agregado en el celular aparece en
  la tablet en ~8 s, comprado se refleja en el otro, cambios sin conexión se envían al volver, ingredientes a
  Compras, widgets y su desactivación. La prueba de la etapa 1 (`test/e2e-browser.ts`) sigue pasando.
- Capturas en tablet 1280×800, iPad 1180×820, iPhone vertical y horizontal, y modo oscuro.

### Pendiente / ideas
- Sugerencias de comidas e ingredientes automáticos con IA (etapa 4).
- Cumpleaños desde los contactos de Google (requeriría otro permiso; por ahora se cargan a mano).

## Etapa 3 · Dispositivo dedicado

### Implementado (2026-11-30)
- **Fotos** (`/fotos`): subir varias a la vez desde el celular o la computadora (se reducen en el navegador a
  2048 px + miniatura de 480 px, respetando la orientación), **álbumes**, texto opcional por foto, elegir cuáles
  se muestran en el marco (ojo tachado = no se muestra), selección múltiple para mover, ocultar o borrar, visor con
  anterior/siguiente. La tablet del hogar ve las fotos pero no las sube ni las borra.
- **Marco de fotos**: presentación a pantalla completa con fundido o fundido con acercamiento lento, orden
  aleatorio (sin repetir hasta mostrar todas) o por fecha, intervalo configurable, hora y fecha discretas,
  temperatura, próximo evento de hoy y texto de la foto. Las fotos verticales en pantalla horizontal (y al revés) se ven
  completas con fondo difuminado. Tocar la pantalla vuelve al calendario. Se configura en Configuración → Fotos y
  marco (intervalo, orden, transición, encuadre, qué mostrar encima y qué álbumes).
- **Modos de pantalla por dispositivo**: calendario permanente, fotos tras X minutos sin uso, o marco de fotos
  permanente (al tocar se ve el calendario un minuto). Al encenderse el marco, por detrás vuelve al inicio.
- **Modo nocturno por dispositivo** (horario del hogar o propio): tema oscuro, oscuro y atenuado (nivel
  ajustable), reloj nocturno (grande, tenue, con lo primero de mañana y corrimiento lento para no marcar la
  pantalla) o pantalla negra. Opción de seguir mostrando fotos de noche.
- **Configuración avanzada de pantalla** (Configuración → Este dispositivo): además de lo anterior, tema, tamaño de
  texto, vista inicial, volver a hoy, mantener la pantalla encendida (Screen Wake Lock), pantalla completa al primer
  toque, modo quiosco (sin páginas externas ni menú de mantener presionado), ocultar el puntero y brillo de día y de
  noche con Fully Kiosk.
- **Fully Kiosk Browser**: si está activa su "JavaScript Interface", la app ajusta el brillo de día/noche, apaga la
  pantalla con "Pantalla negra" y la vuelve a encender con movimiento (Motion Detection), e informa batería y carga.
- **Administración de dispositivos** (Configuración → Usuarios y dispositivos): cada dispositivo muestra si está en
  línea, qué está mostrando, pantalla, batería, si es app instalada, si mantiene la pantalla encendida, fotos
  guardadas, cambios sin enviar y versión. Desde ahí se lo renombra, se le cambia toda la configuración de
  pantalla **a distancia** (se aplica sola en ≤ 30 s) y se le mandan órdenes: recargar, mostrar fotos, volver al
  calendario, sincronizar e identificar (muestra su nombre en grande). Se sigue pudiendo revocar.
- **Mejoras sin conexión**: al abrir la app (y cada 6 h) se guardan en el dispositivo los eventos de 2 semanas atrás
  a 13 adelante y los datos de tareas, compras, menú de la semana, fechas y fotos, aunque esas pantallas no se hayan
  abierto; las fotos del marco (hasta 150) se descargan de a una para mostrarse sin Internet; el último pronóstico
  del clima queda guardado; se pide almacenamiento persistente para que Android no lo borre.

### Verificado
- 4 pruebas nuevas del servidor (`test/stage3.test.ts`) contra un almacenamiento S3 simulado: subir, leer,
  permisos (tablet solo lectura, sin sesión no hay fotos), firmas, álbumes, borrar archivos, configuración del marco
  compatible con versiones anteriores, perfil de pantalla local y a distancia, órdenes remotas y su confirmación,
  estado informado, revocación. Las 24 pruebas anteriores siguen pasando.
- Prueba en Chromium con celular, tablet vinculada y computadora a la vez (`test/e2e-stage3.ts`): subir 4 fotos
  reales desde el celular, álbum y texto, presentación en la tablet, orden "Mostrar fotos" y cambio de perfil a
  distancia, tema oscuro y reloj nocturno tras un minuto sin uso, marco sin conexión con fotos guardadas, estado
  informado. Capturas en tablet 1280×800, iPad horizontal y vertical, iPhone vertical y horizontal.

### Pendiente / ideas
- Google Photos: su API ya no permite leer la biblioteca completa (solo fotos que la persona elige con el
  "Picker" cada vez, desde 2025), así que no sirve para un marco automático. Se puede sumar un botón "Elegir desde
  Google Fotos" más adelante.
- Video corto en el marco (más memoria y datos; no se priorizó).

## Etapa 4 · Rutinas e inteligencia artificial (30/11/2026)

### Implementado
- **Rutinas para Magnolia** (pantalla Rutinas): mañana, tarde, noche o "todo el día", por día de la semana. Pasos con
  emoji grande y texto corto, pensados para quien todavía no lee: se tocan para marcarlos, la tablet los dice en voz
  alta (opcional), vuela una estrella y al completar la rutina hay celebración con confeti y bonus. Desmarcar pide
  un segundo toque (un toque sin querer no le quita estrellas). Plantillas listas (mañana de semana, de fin de
  semana, tarde y noche) y editor con íconos, días, orden de pasos y estrellas por paso.
- **Estrellas, objetivo semanal y premios**: cada paso, rutina completa y tarea con estrellas suma; objetivo semanal
  por integrante con premio extra; premios canjeables (helado, elegir la peli…) con confirmación; historial con
  deshacer. Los adultos dan o quitan estrellas a mano; la tablet puede marcar y canjear, pero no editar.
- **Tareas con estrellas**: al crear una tarea para un integrante se eligen 0–5 estrellas; completarla las suma y
  reabrirla las quita.
- **Agendar con una frase** (botón ✨ en el calendario y en el Asistente): se escribe o se dicta "Mañana Magnolia
  tiene pediatra a las 16:30" y aparece un **borrador para confirmar** (título, fecha y hora, integrante, aviso de
  superposición) con "Agendar" o "Ajustar detalles". La interpretación corre **gratis en el dispositivo** (fechas
  relativas, días de la semana, rangos, "a las 4 de la tarde", "todos los martes", recordatorios, lugar).
- **Con IA (Claude Haiku, opcional)**: leer una **foto o captura** (invitación, nota del colegio, WhatsApp) o un
  correo pegado y proponer los eventos; ideas de comidas nuevas según la estación y lo que la familia ya come.
- **Asistente**: resumen de hoy o mañana (eventos, tareas, comidas, cumpleaños, clima) que se puede escuchar;
  superposiciones de las próximas dos semanas; sugerencias (completar el menú con comidas guardadas, agregar
  ingredientes faltantes al súper, tareas atrasadas, ideas de comidas).
- **Automatizaciones** (Configuración → Rutinas y asistente):
  - En la tablet: a la hora de la rutina de la mañana/noche, si no está completa, se abre Rutinas con Magnolia y lo
    anuncia; a la hora del resumen se muestra el resumen del día (y opcionalmente se lee).
  - En el servidor: el día y la hora elegidos, los ingredientes del menú de la semana siguiente pasan a la lista
    del súper (sin duplicar); X días antes de un cumpleaños se crea la tarea "Regalo para …". Cada una corre una
    sola vez aunque el servidor se reinicie.
- Inicio: chips de "Resumen del día" y del progreso de las rutinas del momento con las estrellas.

### Verificado
- 9 pruebas nuevas del servidor (`test/stage4.test.ts`): rutinas, reintentos sin duplicar, bonus, objetivo semanal
  que se da y se quita, tareas con estrellas, canje con y sin saldo, deshacer, permisos de la tablet, configuración
  compatible con versiones anteriores, automatizaciones del servidor, IA contra un servidor de Anthropic simulado
  (texto, imagen, tope diario, clave que nunca aparece en los logs) y sin clave (501, la app sigue funcionando).
  Las 28 anteriores siguen pasando. 21 pruebas del intérprete de frases.
- Prueba en Chromium (`test/e2e-stage4.ts`) con iPad, tablet vinculada y iPhone: rutina desde plantilla, 5 pasos
  tocados en la tablet, celebración, canje, frase → borrador → Google Calendar del integrante, captura → IA →
  evento con lugar, asistente y apertura automática de Rutinas a la hora indicada. Capturas en la carpeta etapa4.

### Audios de voz (30/11/2026, aprobado: OpenAI)
- **"Desde un audio"** en "Agendar con una frase": se elige una nota de voz (por ejemplo, de WhatsApp: .opus, o
  .m4a, .mp3, .wav, .webm). El servidor la pasa a texto con OpenAI (`gpt-4o-mini-transcribe`, en español y con los
  nombres de la familia como pista), sin guardarla, y la IA arma el borrador para confirmar.
- **Compartir a la app (Android)**: con la app instalada, en WhatsApp se mantiene apretada la nota de voz →
  Compartir → Calendario. Se abre el Asistente con el borrador. También sirve para capturas y textos. En iPhone/iPad
  no existe esa opción para apps web: se guarda el audio en Archivos y se elige con "Desde un audio".
- **Grabar en la tablet**: si el navegador no tiene dictado propio (el WebView de Fully Kiosk), el micrófono graba y
  el servidor lo pasa a texto. Si lo tiene (Chrome, Safari), sigue el dictado en vivo gratis.
- Pruebas: `test/audio.test.ts` (OpenAI simulado: formatos, tope diario, sin clave, clave inválida, compartir) y
  `test/e2e-stage4.ts` (nota de voz, compartir con el service worker, grabar sin dictado).

### Pendiente / ideas
- El dictado por voz depende del navegador: funciona en Chrome (Android y computadora) y Safari; en el WebView de
  Fully Kiosk puede no estar disponible (se escribe la frase).
- Leer invitaciones directamente desde Gmail (requeriría otro permiso de Google; hoy se pega el texto o una captura).

## Listas por voz (30/11/2026)

### Implementado
- **Compras → "Dictar lista"**: se toca el micrófono y se dicen los productos ("necesito leche, dos kilos de papa, pan
  lactal y detergente"). El dictado sigue escuchando entre pausas hasta tocar ■. Aparece un **borrador para
  confirmar** con cada producto, su cantidad ("2 kg", "½ docena", "3 latas") y su categoría; se puede destildar,
  corregir o quitar cada renglón y elegir la lista de destino. Lo que ya está pendiente en esa lista no se repite.
  Si la familia ya compró "Galletitas", dictar "galletita" usa el nombre y la categoría de siempre.
- **Crear una lista hablando**: "Lista para el asado: carne, chorizos y carbón" propone la **lista nueva «Asado»**
  (el nombre se puede cambiar o elegir otra lista).
- **Desde un audio**: una nota de voz (por ejemplo de WhatsApp, guardada en Archivos) se pasa a texto con OpenAI y,
  si la IA está activada, Claude Haiku la ordena (entiende correcciones como "dos kilos, no, mejor tres").
  Sin IA se usa el intérprete local. "Ordenar con IA" también está disponible para lo dictado o escrito.
- **Tareas → "Dictar"**: "Magnolia ordenar la pieza, Hernán pagar la luz el viernes y sacar la basura" → 3 tareas
  con integrante y fecha. "Lavar y secar la ropa" queda como una sola tarea (la "y" solo separa si sigue un nombre).
- La lógica de voz de "Agendar con una frase" pasó a un módulo compartido (`components/voice.tsx`); el comportamiento
  de los eventos no cambió.

### Verificado
- 8 pruebas del intérprete de listas (`web/test/listParse.test.ts`); las 21 del intérprete de frases siguen pasando.
- 4 pruebas del servidor (`server/test/lists.test.ts`): IA de compras y tareas contra Anthropic simulado, validación,
  sin clave (501) y la pista de compras/tareas al pasar el audio a texto. Las 43 anteriores siguen pasando.
- Prueba en Chromium (`server/test/e2e-lists.ts`): dictado con 3 pausas en el iPad (5 productos, sin repetir la
  leche), nota de voz en el celular que crea la lista «Asado» con la IA, y 3 tareas dictadas. `e2e-stage4.ts`
  (agendar por voz, audio y grabación en la tablet) sigue pasando.

### Pendiente / ideas
- Menú semanal por voz ("el lunes milanesas con puré") no se hizo: se puede sumar con el mismo patrón.
- Compartir una nota de voz desde WhatsApp (Android) sigue abriendo "Agendar con una frase"; para listas se usa
  "Desde un audio" en Compras o Tareas.

## Avisos al celular (01/12/2026)

### Implementado
- **Configuración → Avisos** (cada persona, desde su propio celular o computadora): botón "Activar avisos" que pide
  el permiso y manda un aviso de prueba. En iPhone/iPad, si la app no está instalada, explica cómo hacer "Agregar a
  inicio" (Apple solo permite avisos así, desde iOS 16.4). La tablet del hogar no muestra la sección ni recibe avisos.
- Qué se avisa (cada persona elige; todo activado de fábrica):
  - **Calendario**: eventos nuevos, cambiados o borrados, desde la app o desde Google Calendar; recordatorio antes de
    que empiece (30 min de fábrica; 10, 15, 30, 60 o 120); eventos de todo el día a las 8.
  - **Listas**: cosas nuevas en las listas de compras; tareas asignadas a mí (o todas, o ninguna). Las tareas sin
    responsable o de "Familia" le llegan a todos.
  - **Rutinas y premios**: cuando Magnolia completa una rutina o canjea un premio.
  - **Cumpleaños y aniversarios**: el mismo día a las 9 y, opcional, 1, 2, 3 o 7 días antes.
  - **No molestar de noche** (22:30 a 7 de fábrica): las novedades de la noche no se avisan; los recordatorios sí.
- Quien hace un cambio no recibe aviso de su propio cambio. Varias novedades seguidas (por ejemplo, una lista
  dictada) llegan juntas en un solo aviso a los 20 segundos ("Leche, Pan, Yerba, Tomates y 2 más · Julieta").
- Tocar el aviso abre la pantalla que corresponde (Calendario, Compras, Tareas, Rutinas, Fechas).

### Verificado
- 13 pruebas del servidor (`server/test/notify.test.ts`) contra un servicio de avisos simulado que exige la firma
  VAPID y descifra cada aviso como lo haría un celular: grupos, preferencias, autor excluido, la tablet sin acceso,
  primera sincronización sin avisos, eco de Google sin duplicar, cambios desde Google, recordatorios una sola vez,
  cumpleaños a las 9, dispositivo dado de baja (410) borrado solo y sesión cerrada sin avisos. Las 47 anteriores
  siguen pasando.
- Prueba en Chromium (`server/test/e2e-notify.ts`): pantalla de Avisos en la computadora (guarda preferencias), el
  service worker muestra el aviso y al tocarlo abre Compras, iPhone sin instalar (instrucciones) y tablet sin sección.

### Pendiente / ideas
- La entrega real a un iPhone solo se puede probar en un iPhone: activar desde Configuración → Avisos y tocar "Probar".

### Agregado (01/12/2026): resumen del día y compras pendientes
- **Resumen del día** (7:30 de fábrica, cada persona elige la hora): un aviso con los eventos de hoy ("Todo el día:
  Feria del libro · 09:00 Gimnasio…"), o "Hoy no hay eventos".
- **Compras pendientes** (18 h de fábrica): una vez por día, lo que falta comprar en cada lista, solo si hay algo.
- Ambos se reintentan si no llegan y se mandan hasta 3 horas tarde si el servidor estuvo reiniciándose.
- Prueba nueva en `server/test/notify.test.ts` (16 en total; 63 del servidor en total).

## 2026-12-01 · PIN opcional por dispositivo

### Hecho
- Cada dispositivo puede tener (o no) su propio PIN de 4 a 8 números, desde Configuración → Este dispositivo.
  Con PIN, la app arranca bloqueada, se bloquea sola tras 1 a 60 minutos sin uso y tiene un botón de candado
  arriba para bloquearla a mano. Bloqueada solo muestra la hora y la fecha (opcional: las fotos del marco, sin
  el próximo evento ni el texto de las fotos). No se muestran avisos ni se lee en voz alta el resumen del día.
- Un administrador puede poner, cambiar o quitar el PIN de cualquier dispositivo a distancia (Usuarios y
  dispositivos → el dispositivo), sin saber el actual; el dispositivo lo aplica en menos de un minuto.
- En el propio dispositivo, cambiar o quitar el PIN pide el actual. 5 errores seguidos → espera creciente
  (30 s, 1 min, 2 min… hasta 15 min). Sin conexión se desbloquea con una huella PBKDF2 guardada en el navegador.
- Migración 7: `sessions.pin_hash` (scrypt), `sessions.lock` (opciones) y `sessions.lock_rev` (en /api/status).

### Verificado
- 4 pruebas del servidor (`server/test/lock.test.ts`); las 47 anteriores siguen pasando.
- Prueba en Chromium (`server/test/e2e-lock.ts`): PIN en la tablet, bloqueo a mano, al abrir y tras 1 minuto,
  PIN incorrecto, sin conexión, quitar y poner a distancia, límite de intentos y PIN de 6 números en el iPhone.

## 2026-12-07 · Nuevo inicio en el celular

### Hecho
- `web/src/components/PhoneHome.tsx`: en el celular vertical, Inicio muestra la tarjeta **Hoy** (eventos del día con
  el color y el avatar de cada integrante, "Ahora" en el que está en curso; los terminados no ocupan lugar; si no
  queda nada, el próximo evento) y una tarjeta por sección activa con su resumen: Calendario (eventos de los
  próximos 7 días), Tareas (para hoy y atrasadas), Compras (cosas por comprar), Menú (almuerzo y cena de hoy),
  Fechas (la próxima), Rutinas (avance y estrellas del momento del día), Fotos y Asistente.
- Tablet, iPad y celular horizontal no cambian.

### Verificado
- Capturas en iPhone 13 (claro, oscuro y desplazado) y tablet 1280×800 sin cambios. `e2e-org`, `e2e-lock` y
  `e2e-stage4` pasan (en `e2e-org` la fecha ahora se busca dentro de la tarjeta de Fechas).

## 2026-12-07 · Barra de arriba borrosa en el iPhone
- En el iPhone con la app instalada, iOS 26.1 y posteriores dibujan una franja esmerilada que baja unos 30 pt por
  debajo de la barra de estado y desenfoca lo que hay detrás (error de WebKit 301994, no lo causa la app). Con la app
  instalada en un celular (`navigator.standalone`, hasta 640 px) el encabezado deja 32 px más arriba para quedar
  fuera de esa franja. En Safari común, Android, la tablet y el iPad no cambia nada. Solo se puede comprobar en un
  iPhone real.
