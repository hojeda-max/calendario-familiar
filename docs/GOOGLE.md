# Credenciales de Google (OAuth 2.0)

La app usa dos permisos de Google Calendar, los mínimos para leer y escribir eventos y listar calendarios:

- `https://www.googleapis.com/auth/calendar.events`
- `https://www.googleapis.com/auth/calendar.calendarlist.readonly`

más `openid`, `email` y `profile` para iniciar sesión.

## Pasos (una sola vez)

1. Crear un proyecto en https://console.cloud.google.com/projectcreate (por ejemplo "Calendario Familiar").
2. Habilitar **Google Calendar API**: https://console.cloud.google.com/apis/library/calendar-json.googleapis.com
3. En **Google Auth Platform → Descripción general** (https://console.cloud.google.com/auth/overview) tocar **Comenzar**:
   nombre de la app, correo de asistencia, público **Externo**, correo de contacto.
4. En **Acceso a datos** agregar los permisos de arriba.
5. En **Público** tocar **Publicar app** → estado **En producción**.
6. En **Clientes** → **Crear cliente** → **Aplicación web**:
   - Orígenes autorizados de JavaScript: `https://app-production-cb4f3fbf.up.railway.app`
   - URI de redireccionamiento autorizados: `https://app-production-cb4f3fbf.up.railway.app/api/auth/google/callback`
7. Cargar `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` como variables del servicio `app` en Railway.

## Por qué "En producción" y no "Prueba"

Google entrega tokens de actualización que **vencen a los 7 días** cuando la app está en estado *Prueba*
con público *Externo*. Eso obligaría a volver a vincular las cuentas cada semana.

Con la app *En producción* los tokens no vencen por tiempo. Como los permisos de Calendar son "sensibles",
Google mostrará la pantalla **"Google no verificó esta app"** al vincular: se continúa con
*Configuración avanzada → Ir a Calendario Familiar*. Para uso familiar no hace falta la verificación de Google
(las apps no verificadas admiten hasta 100 usuarios).

Un token sí puede invalidarse si: la persona revoca el acceso en su cuenta de Google, cambia la contraseña
(en algunos casos), pasan 6 meses sin uso, o se emiten más de 100 tokens para la misma cuenta y cliente.
En esos casos la app muestra el aviso "Revisar cuenta de Google" y un botón **Volver a vincular**.

## Vincular cuentas

- **Iniciar sesión** (cada persona): solo pide nombre y correo. Los correos permitidos se administran en
  Configuración → Usuarios y dispositivos (los de `ADMIN_EMAILS` entran como administradores la primera vez).
- **Vincular calendario** (un administrador): Configuración → Calendarios → *Vincular cuenta de Google*.
  Se pueden vincular varias cuentas. Los calendarios que Julieta comparta con la cuenta vinculada también aparecen.
- Al autorizar hay que **marcar todas las casillas** de Google Calendar; si no, la app avisa que faltan permisos.
