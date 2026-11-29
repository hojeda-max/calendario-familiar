# Tablet Android como pantalla dedicada

## Qué controla la app y qué no

| Función | ¿Quién la controla? |
|---|---|
| Mostrar calendario, volver a "hoy" tras inactividad, tema claro/oscuro por horario | **La app** |
| Pantalla completa | La app la pide (botón en Configuración → Este dispositivo); en Android instalada como app se abre a pantalla completa |
| Seguir mostrando datos sin Internet, reconectar sola, enviar cambios pendientes | **La app** |
| Actualizarse a una versión nueva sin intervención | **La app** (cuando nadie la usa hace 10 minutos) |
| Recarga preventiva diaria (4 a 5 h) para liberar memoria | **La app** |
| Abrir la app al encender la tablet | Android / **Fully Kiosk Browser** |
| Impedir salir de la app, ocultar barras del sistema | **Fully Kiosk Browser** (modo quiosco) |
| Encender/apagar la pantalla por horario, bajar el brillo de noche | **Fully Kiosk Browser** |
| Despertar la pantalla con movimiento (cámara) | **Fully Kiosk Browser** (Motion Detection, versión Plus) |
| Administración remota (recargar, captura, reiniciar) | **Fully Kiosk Browser** Plus / Fully Cloud |

Una aplicación web no puede controlar el hardware (pantalla, brillo, encendido): eso lo hace Fully Kiosk.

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

## Vincular la tablet (sin guardar contraseñas)

1. Desde tu celular o computadora (como administrador): Configuración → Usuarios y dispositivos → **Generar código**.
2. En la tablet: pantalla de inicio → **Vincular este dispositivo con un código** → escribir los 6 dígitos y un nombre.
3. La tablet queda con sesión permanente de "dispositivo del hogar": ve y crea eventos, pero **no** accede a la
   configuración, a las cuentas de Google ni a los usuarios. Se puede revocar desde la misma pantalla.

## Recomendaciones de hardware

- Tablet de 10" o más, 1280×800 como mínimo (ideal 1920×1200), Android 10+, Chrome actualizado.
- 3 GB de RAM o más. La app usa poca memoria, pero Chrome/Fully con otras apps abiertas consume bastante.
- Soporte de pared o atril con cargador permanente. Activar en Android la protección de batería (carga al 80–85 %) si existe.
