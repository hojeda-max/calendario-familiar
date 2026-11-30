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
  // Los campos nuevos llevan valor por defecto: así la configuración guardada antes sigue siendo válida
  // y un dispositivo con una versión vieja de la app puede seguir guardando sin borrar lo nuevo.
  modules: z.object({
    tasks: z.boolean().default(true),
    shopping: z.boolean().default(true),
    meals: z.boolean().default(true),
    special: z.boolean().default(true),
    routines: z.boolean().default(true),
    photos: z.boolean().default(true),
  }),
  showWeather: z.boolean(),
  // Widgets de la pantalla de inicio (etapa 2).
  widgets: z
    .object({
      countdowns: z.boolean().default(true),
      holidays: z.boolean().default(true),
      meals: z.boolean().default(true),
      tasks: z.boolean().default(true),
    })
    .default({ countdowns: true, holidays: true, meals: true, tasks: true }),
  // Marco de fotos (etapa 3): valores del hogar. Cada dispositivo elige si lo usa y cuándo.
  frame: z
    .object({
      intervalSec: z.number().int().min(5).max(3600).default(20),
      order: z.enum(['random', 'newest', 'oldest']).default('random'),
      transition: z.enum(['fade', 'zoom', 'none']).default('zoom'),
      fit: z.enum(['cover', 'contain']).default('cover'),
      showClock: z.boolean().default(true),
      showWeather: z.boolean().default(true),
      showCaption: z.boolean().default(true),
      showNextEvent: z.boolean().default(true),
      albums: z.array(z.string().max(64)).max(100).default([]),
    })
    .default(defaultFrame()),
});
function defaultFrame() {
  return { intervalSec: 20, order: 'random' as const, transition: 'zoom' as const, fit: 'cover' as const, showClock: true, showWeather: true, showCaption: true, showNextEvent: true, albums: [] as string[] };
}
export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  householdName: 'Nuestra casa',
  timeZone: 'America/Argentina/Buenos_Aires',
  weather: { name: 'Buenos Aires', latitude: -34.6037, longitude: -58.3816 },
  syncIntervalSec: 120,
  dayStart: '07:00',
  nightStart: '23:00',
  modules: { tasks: true, shopping: true, meals: true, special: true, routines: true, photos: true },
  showWeather: true,
  widgets: { countdowns: true, holidays: true, meals: true, tasks: true },
  frame: defaultFrame(),
};

let cache: Settings | null = null;

export async function getSettings(): Promise<Settings> {
  if (cache) return cache;
  const { rows } = await q<{ data: Settings }>('SELECT data FROM settings WHERE id = 1');
  const stored: Partial<Settings> = rows[0]?.data ?? {};
  const merged = {
    ...defaultSettings,
    ...stored,
    modules: { ...defaultSettings.modules, ...(stored.modules ?? {}) },
    widgets: { ...defaultSettings.widgets, ...(stored.widgets ?? {}) },
    frame: { ...defaultSettings.frame, ...(stored.frame ?? {}) },
  };
  cache = settingsSchema.parse(merged);
  return cache;
}

export async function saveSettings(s: unknown) {
  // Un dispositivo con una versión anterior puede no mandar campos nuevos: se conservan los guardados.
  const cur = cache ?? (await getSettings().catch(() => defaultSettings));
  const inp = (s ?? {}) as Partial<Settings>;
  const parsed = settingsSchema.parse({
    ...inp,
    modules: { ...cur.modules, ...(inp.modules ?? {}) },
    widgets: { ...cur.widgets, ...(inp.widgets ?? {}) },
    frame: { ...cur.frame, ...(inp.frame ?? {}) },
  });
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
