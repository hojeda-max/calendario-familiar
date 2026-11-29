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

## Etapa 2 · Organización familiar (planificada)
Tareas, lista de supermercado, menú semanal, clima ampliado, eventos especiales y cuentas regresivas.
La base de datos y la navegación ya prevén estos módulos (interruptores en Configuración → General).

## Etapa 3 · Dispositivo dedicado (planificada)
Marco de fotos con almacenamiento de objetos, modo nocturno avanzado, configuración de pantalla, mejoras de quiosco y administración de dispositivos.

## Etapa 4 · Rutinas e IA (planificada)
Rutinas infantiles con estrellas y recompensas; creación de eventos con lenguaje natural ("Mañana Magnolia tiene pediatra a las 16:30") que prepara un borrador para confirmar.
