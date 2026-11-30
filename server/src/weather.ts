// Clima con Open-Meteo (gratuito, sin clave). Se cachea en el servidor para que
// todos los dispositivos compartan una sola consulta cada 20 minutos.
const TTL = 20 * 60_000;
let cache: { key: string; at: number; data: unknown } | null = null;

let refreshing: Promise<unknown> | null = null;

export async function getWeather(lat: number, lon: number, tz: string) {
  const key = `${lat},${lon},${tz}`;
  // Hasta 1 hora de antigüedad se responde al instante; si es más viejo (p. ej., a la mañana), se espera el dato nuevo.
  if (cache && cache.key === key && Date.now() - cache.at < 60 * 60_000) {
    // Dato vencido: se devuelve al instante y se actualiza en segundo plano (nadie espera a Open-Meteo).
    if (Date.now() - cache.at >= TTL && !refreshing) refreshing = fetchWeather(lat, lon, tz, key).finally(() => (refreshing = null));
    return cache.data;
  }
  return fetchWeather(lat, lon, tz, key);
}

async function fetchWeather(lat: number, lon: number, tz: string, key: string) {
  const base = { latitude: String(lat), longitude: String(lon), timezone: tz };
  const full = new URLSearchParams({
    ...base,
    current: 'temperature_2m,apparent_temperature,weather_code,is_day,relative_humidity_2m,wind_speed_10m,precipitation',
    hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max',
    forecast_days: '7',
    wind_speed_unit: 'kmh',
  });
  // Consulta mínima (la de la etapa 1) por si la ampliada fallara: el clima básico nunca se pierde.
  const basic = new URLSearchParams({
    ...base,
    current: 'temperature_2m,apparent_temperature,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    forecast_days: '6',
  });
  try {
    // En Railway la primera conexión a veces queda colgada: se reintenta antes de pasar a la consulta básica.
    let r: Response | null = null;
    for (const q of [full, full, basic]) {
      r = await fetch('https://api.open-meteo.com/v1/forecast?' + q, { signal: AbortSignal.timeout(5_000) }).catch(() => null);
      if (r?.ok) break;
    }
    if (!r?.ok) throw new Error(String(r?.status ?? 'sin respuesta'));
    const j: any = await r.json();
    const data = {
      current: {
        temperature: j.current.temperature_2m,
        apparent: j.current.apparent_temperature,
        code: j.current.weather_code,
        isDay: j.current.is_day === 1,
        humidity: j.current.relative_humidity_2m,
        wind: j.current.wind_speed_10m,
        precipitation: j.current.precipitation,
      },
      // Próximas 24 horas desde la hora actual (horas locales del lugar).
      hourly: (() => {
        if (!j.hourly?.time) return [];
        const nowKey = String(j.current.time).slice(0, 13);
        const start = Math.max(0, j.hourly.time.findIndex((t: string) => t.slice(0, 13) === nowKey));
        return j.hourly.time.slice(start, start + 24).map((t: string, k: number) => ({
          time: t.slice(11, 16),
          temp: j.hourly.temperature_2m[start + k],
          precip: j.hourly.precipitation_probability[start + k],
          code: j.hourly.weather_code[start + k],
          isDay: j.hourly.is_day[start + k] === 1,
        }));
      })(),
      daily: j.daily.time.map((d: string, i: number) => ({
        date: d,
        code: j.daily.weather_code[i],
        max: j.daily.temperature_2m_max[i],
        min: j.daily.temperature_2m_min[i],
        precip: j.daily.precipitation_probability_max[i],
        sunrise: String(j.daily.sunrise?.[i] ?? '').slice(11, 16) || undefined,
        sunset: String(j.daily.sunset?.[i] ?? '').slice(11, 16) || undefined,
        uv: j.daily.uv_index_max?.[i],
      })),
      fetchedAt: new Date().toISOString(),
    };
    cache = { key, at: Date.now(), data };
    return data;
  } catch {
    // Si falla, devolvemos el último dato conocido (aunque sea viejo).
    if (cache && cache.key === key) return cache.data;
    return { unavailable: true };
  }
}
