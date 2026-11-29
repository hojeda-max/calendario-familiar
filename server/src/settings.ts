import { z } from 'zod';
import { q } from './db.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const settingsSchema = z.object({
  householdName: z.string().trim().min(1).max(60),
  timeZone: z.string().min(1).max(64),
  weather: z.object({
    name: z.string().max(80),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
  }),
  syncIntervalSec: z.number().int().min(60).max(3600),
  dayStart: hhmm,
  nightStart: hhmm,
  // Módulos de las próximas etapas: se muestran en la navegación solo si están activos.
  modules: z.object({
    tasks: z.boolean(),
    shopping: z.boolean(),
    meals: z.boolean(),
    routines: z.boolean(),
    photos: z.boolean(),
  }),
  showWeather: z.boolean(),
});
export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  householdName: 'Nuestra casa',
  timeZone: 'America/Argentina/Buenos_Aires',
  weather: { name: 'Buenos Aires', latitude: -34.6037, longitude: -58.3816 },
  syncIntervalSec: 120,
  dayStart: '07:00',
  nightStart: '23:00',
  modules: { tasks: true, shopping: true, meals: true, routines: true, photos: true },
  showWeather: true,
};

let cache: Settings | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache) return cache;
  const { rows } = await q<{ data: Settings }>('SELECT data FROM settings WHERE id = 1');
  const merged = { ...defaultSettings, ...(rows[0]?.data ?? {}) };
  cache = settingsSchema.parse(merged);
  return cache;
}

export async function saveSettings(s: Settings) {
  const parsed = settingsSchema.parse(s);
  await q(`INSERT INTO settings (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`, [parsed]);
  cache = parsed;
  return parsed;
}

export async function seed() {
  const { rowCount } = await q('SELECT 1 FROM settings');
  if (!rowCount) await saveSettings(defaultSettings);
  const m = await q('SELECT 1 FROM members LIMIT 1');
  if (!m.rowCount) {
    await q(
      `INSERT INTO members (name, color, avatar, sort) VALUES
       ('Hernán', 'blue', 'H', 1), ('Julieta', 'pink', 'J', 2), ('Magnolia', 'yellow', 'M', 3), ('Familia', 'green', '🏡', 4)`,
    );
  }
}
