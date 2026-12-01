# Costos estimados

| Servicio | Uso | Costo estimado |
|---|---|---|
| Railway (servicio `app`, Node) | ~60–120 MB de RAM, CPU casi nula | ~1–3 USD/mes de consumo |
| Railway (PostgreSQL) | base chica (< 100 MB) | ~1–2 USD/mes de consumo |
| Google Calendar API | muy por debajo de la cuota gratuita | 0 |
| Open-Meteo (clima) | 1 consulta cada 20 min, compartida por todos los dispositivos | 0 (uso no comercial) |
| Railway Bucket (fotos, etapa 3) | ~0,6 MB por foto (pantalla + miniatura): 500 fotos ≈ 0,3 GB | 0,015 USD/GB-mes → **< 0,01 USD/mes** |
| Claude Haiku (IA, etapa 4, opcional) | capturas, invitaciones e ideas de comidas; tope 200 consultas/día | ~0,20 USD/mes con uso familiar normal |
| OpenAI (notas de voz, opcional) | `gpt-4o-mini-transcribe`, tope 100 audios/día | ~0,003 USD por minuto: 30 audios de 1 min al mes ≈ 0,10 USD |
| Dominio propio (opcional) | — | ~10–15 USD/año |

**Total estimado: 2 a 5 USD por mes**, que en el plan Hobby de Railway (5 USD/mes con 5 USD de consumo incluido)
puede quedar cubierto según el uso de los otros proyectos de la misma cuenta.

Notas:
- La etapa 2 (tareas, compras, menú, fechas) usa la misma base y el mismo servicio: **no agrega costos**. Las
  tablas nuevas ocupan pocos KB; el sondeo más frecuente (8 s) solo corre con esas pantallas abiertas.
- La sincronización con Google es incremental (solo cambios), cada 2 minutos por defecto: el tráfico es mínimo.
- Etapa 3: las fotos van a un **Railway Bucket privado** (aprobado por la familia el 30/11). Se cobra solo el
  espacio (0,015 USD por GB al mes); subir, bajar y mostrar las fotos no tiene costo. Aun con 5.000 fotos
  (~3 GB) serían ~0,05 USD/mes. El resto de la etapa (marco, modo nocturno, dispositivos) no agrega costos.
- Fully Kiosk Browser Plus (opcional, para brillo, apagado de pantalla y movimiento): pago único de ~7–10 USD por
  dispositivo. Se consultará antes de comprarla.
- Etapa 4: rutinas, estrellas, premios, interpretación de frases, dictado, resumen, superposiciones y
  automatizaciones son **gratis** (corren en el navegador o en el mismo servidor). Solo la IA de Claude Haiku
  (aprobada por la familia el 30/11) tiene costo por uso: cada consulta cuesta fracciones de centavo; con unas pocas
  por día son ~0,20 USD/mes. El tope de 200 consultas diarias (`AI_DAILY_LIMIT`) evita sorpresas. Sin la clave, la
  app funciona igual sin esos botones.
- Avisos al celular (01/12): **gratis**. Usan los servicios de avisos de Apple/Google incluidos en los navegadores;
  no hay cuentas ni servicios nuevos.
