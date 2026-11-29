// Clima con Open-Meteo (gratuito, sin clave). Se cachea en el servidor para que
// todos los dispositivos compartan una sola consulta cada 20 minutos.
const TTL = 20 * 60_000;
let cache: { key: string; at: number; data: unknown } | null = null;

export async function getWeather(lat: number, lon: number, tz: string) {
  const key = `${lat},${lon},${tz}`;
  if (cache && cache.key === key && Date.now() - cache.at < TTL) return cache.data;
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    timezone: tz,
    current: 'temperature_2m,apparent_temperature,weather_code,is_day',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    forecast_days: '6',
  }).toString();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(String(r.status));
    const j: any = await r.json();
    const data = {
      current: {
        temperature: j.current.temperature_2m,
        apparent: j.current.apparent_temperature,
        code: j.current.weather_code,
        isDay: j.current.is_day === 1,
      },
      daily: j.daily.time.map((d: string, i: number) => ({
        date: d,
        code: j.daily.weather_code[i],
        max: j.daily.temperature_2m_max[i],
        min: j.daily.temperature_2m_min[i],
        precip: j.daily.precipitation_probability_max[i],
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
