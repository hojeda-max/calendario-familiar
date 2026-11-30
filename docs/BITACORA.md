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

## Etapa 3 · Dispositivo dedicado (planificada)
Marco de fotos con almacenamiento de objetos, modo nocturno avanzado, configuración de pantalla, mejoras de quiosco y administración de dispositivos.

## Etapa 4 · Rutinas e IA (planificada)
Rutinas infantiles con estrellas y recompensas; creación de eventos con lenguaje natural ("Mañana Magnolia tiene pediatra a las 16:30") que prepara un borrador para confirmar.
