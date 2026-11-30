# Costos estimados

| Servicio | Uso | Costo estimado |
|---|---|---|
| Railway (servicio `app`, Node) | ~60–120 MB de RAM, CPU casi nula | ~1–3 USD/mes de consumo |
| Railway (PostgreSQL) | base chica (< 100 MB) | ~1–2 USD/mes de consumo |
| Google Calendar API | muy por debajo de la cuota gratuita | 0 |
| Open-Meteo (clima) | 1 consulta cada 20 min, compartida por todos los dispositivos | 0 (uso no comercial) |
| Dominio propio (opcional) | — | ~10–15 USD/año |

**Total estimado: 2 a 5 USD por mes**, que en el plan Hobby de Railway (5 USD/mes con 5 USD de consumo incluido)
puede quedar cubierto según el uso de los otros proyectos de la misma cuenta.

Notas:
- La etapa 2 (tareas, compras, menú, fechas) usa la misma base y el mismo servicio: **no agrega costos**. Las
  tablas nuevas ocupan pocos KB; el sondeo más frecuente (8 s) solo corre con esas pantallas abiertas.
- La sincronización con Google es incremental (solo cambios), cada 2 minutos por defecto: el tráfico es mínimo.
- No hay servicios pagos adicionales. Las próximas etapas (fotos) podrían necesitar almacenamiento de objetos:
  Railway Buckets o Cloudflare R2 (10 GB gratis) — se consultará antes de contratar.
- Las funciones de IA (etapa 4) se diseñarán para no generar costos recurrentes innecesarios.
