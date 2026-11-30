# Tablet Android como pantalla dedicada

## Qué controla la app y qué no

| Función | ¿Quién la controla? |
|---|---|
| Calendario, volver a "hoy" tras inactividad, marco de fotos tras inactividad o permanente | **La app** |
| Modo nocturno: tema oscuro, atenuar, reloj nocturno o pantalla negra, con horario del hogar o propio | **La app** |
| Mantener la pantalla encendida mientras la app está abierta | **La app** (Screen Wake Lock: Chrome/Android y Safari 16.4+) |
| Pantalla completa | La app la pide al primer toque (opción "Pantalla completa al tocar"); instalada como app o en Fully ya se abre así |
| No abrir páginas externas ni el menú de mantener presionado | **La app** (opción "Modo quiosco") |
| Seguir mostrando datos y fotos sin Internet, reconectar sola, enviar cambios pendientes | **La app** |
| Actualizarse a una versión nueva sin intervención | **La app** (cuando nadie la usa hace 10 minutos) |
| Recarga preventiva diaria (4 a 5 h) para liberar memoria | **La app** |
| Administración remota: estado, recargar, mostrar fotos, cambiar la configuración de pantalla | **La app** (Configuración → Usuarios y dispositivos) |
| Brillo de día y de noche | **Fully Kiosk** (la app lo ajusta si está activa la JavaScript Interface) |
| Apagar la pantalla de noche y encenderla con movimiento | **Fully Kiosk** Plus (la app lo pide con "Pantalla negra") |
| Abrir la app al encender la tablet, recuperarse de un reinicio o de un cierre | Android / **Fully Kiosk** |
| Impedir salir de la app, ocultar barras del sistema | **Fully Kiosk** (modo quiosco) |
| Encendido/apagado programado de la pantalla por horario | **Fully Kiosk** Plus (o "Pantalla negra" de la app, que deja la pantalla negra pero encendida) |

Una aplicación web no puede manejar el hardware (brillo, encendido, cámara): eso lo hace Fully Kiosk, y la app lo
aprovecha cuando está disponible.

## Opción A: simple (sin software extra)

1. Abrir la URL en **Chrome** e iniciar sesión con el código de vinculación (ver abajo).
2. Menú ⋮ → **Agregar a la pantalla principal / Instalar app**.
3. Abrir desde el ícono: se ve a pantalla completa, sin barras del navegador.
4. Ajustes de Android → Pantalla → **Tiempo de espera de pantalla**: el máximo; en Opciones de desarrollador,
   activar **Pantalla activa** (no se apaga mientras carga).

## Opción B: recomendada (Fully Kiosk Browser)

Fully Kiosk Browser (https://www.fully-kiosk.com) es gratuito para lo básico; la licencia **Plus** (pago único,
~7–10 USD por dispositivo) agrega modo quiosco completo, programación de pantalla, detección de movimiento y
administración remota. Consultar antes de comprarla.

Configuración sugerida:
- **Start URL**: `https://app-production-cb4f3fbf.up.railway.app/`
- Web Content Settings: *Enable JavaScript*, *Autoplay Videos* off, **Enable Fullscreen** on.
- Device Management: **Keep Screen On** on; **Launch on Boot** on; *Restart on crash* on.
- Kiosk Mode (Plus): **Enable Kiosk Mode** con PIN; *Disable Status Bar* y *Disable Navigation Bar*.
- Screensaver / Power Settings (Plus): **Screen Off Timer** 23:00 y **Screen On** 07:00 (coincide con el modo nocturno de la app);
  *Screen Brightness* nocturno bajo.
- Motion Detection (Plus): despertar la pantalla al detectar movimiento.
- Remote Administration (Plus): permite recargar la página o ver una captura desde otra computadora de la red.
- Advanced Web Settings: **Enable Web Storage / IndexedDB** (necesario para el modo sin conexión), *Enable Service Workers*.
- Advanced Web Settings (Plus): **Enable JavaScript Interface**. Con esto la app puede ajustar el brillo (de día y
  de noche, en Este dispositivo → Brillo), apagar la pantalla con "Pantalla negra" y encenderla al detectar
  movimiento, e informar batería y carga en la administración de dispositivos.
- Si se usa "Pantalla negra" de la app con la JavaScript Interface, no hace falta programar Screen Off/On en Fully:
  la app sigue el horario nocturno configurado.

## Configurar la pantalla desde la app

En la tablet (o a distancia desde el celular: Configuración → Usuarios y dispositivos → tocar la tablet):
- **Modo de pantalla**: "Fotos cuando nadie la usa" (10 minutos) es el que trae la tablet al vincularse.
  "Marco de fotos permanente" muestra fotos casi siempre. "Calendario permanente" nunca pasa a fotos.
- **De noche**: "Reloj nocturno" (por defecto en la tablet), "Pantalla negra", "Oscuro y atenuado" o "Tema oscuro".
  Horario del hogar (07:00 a 23:00) o uno propio de la tablet.
- **Pantalla dedicada**: mantener encendida (activado en la tablet), pantalla completa al tocar, modo quiosco
  (activado en la tablet), ocultar el puntero.
- Las fotos se suben desde el celular o la computadora (Fotos → Subir fotos). La tablet guarda hasta 150 fotos del
  marco para mostrarlas aunque se corte Internet.

## Vincular la tablet (sin guardar contraseñas)

1. Desde tu celular o computadora (como administrador): Configuración → Usuarios y dispositivos → **Generar código**.
2. En la tablet: pantalla de inicio → **Vincular este dispositivo con un código** → escribir los 6 dígitos y un nombre.
3. La tablet queda con sesión permanente de "dispositivo del hogar": ve y crea eventos, pero **no** accede a la
   configuración, a las cuentas de Google ni a los usuarios. Se puede revocar desde la misma pantalla.

## Rutinas, voz y automatizaciones (etapa 4)

- La tablet lee en voz alta los pasos de las rutinas y el resumen del día con la voz en español del sistema. Si no
  se escucha, instalá o activá "Servicios de voz de Google" (Ajustes → Texto a voz) y subí el volumen multimedia.
  En Fully Kiosk, dejá activado "Enable Text To Speech"/"Autoplay audio".
- El **dictado** ("Agendar con una frase" → micrófono) usa el reconocimiento del navegador: funciona en Chrome y en
  Safari. En el WebView de Fully Kiosk, si está la clave de OpenAI, el micrófono **graba** (tocar ■ al terminar) y
  el servidor lo pasa a texto; hay que permitir el micrófono en Fully (Web Content Settings → Enable Microphone
  Access).
- A la hora de la rutina de la mañana o de la noche, si falta completarla, la tablet se despierta y abre Rutinas
  sola. Los horarios se cambian en Configuración → Rutinas y asistente.

## Recomendaciones de hardware

- Tablet de 10" o más, 1280×800 como mínimo (ideal 1920×1200), Android 10+, Chrome actualizado.
- 3 GB de RAM o más. La app usa poca memoria, pero Chrome/Fully con otras apps abiertas consume bastante.
- Soporte de pared o atril con cargador permanente. Activar en Android la protección de batería (carga al 80–85 %) si existe.
