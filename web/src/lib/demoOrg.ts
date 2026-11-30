// Datos de ejemplo de la etapa 2 para el modo demostración (viven solo en este navegador).
import type { PhotosData, MealsData, RoutinesData, ShoppingData, SpecialData, TasksData } from './types';
import { addDays, localDate } from './time';

const TZ = 'America/Argentina/Buenos_Aires';

export function demoOrg(key: string): unknown {
  const today = localDate(new Date(), TZ);
  const y = Number(today.slice(0, 4));
  if (key === 'tasks') {
    const data: TasksData = {
      tasks: [
        { id: 't1', title: 'Sacar la basura', description: '', icon: '🗑️', member_id: 1, due_date: today, priority: 1, repeat: 'daily', status: 'open', completed_at: null },
        { id: 't2', title: 'Regar las plantas', description: '', icon: '🪴', member_id: 2, due_date: addDays(today, 2), priority: 1, repeat: 'weekly', status: 'open', completed_at: null },
        { id: 't3', title: 'Ordenar los juguetes', description: '', icon: '🧸', member_id: 3, due_date: today, priority: 1, repeat: 'daily', status: 'open', completed_at: null },
        { id: 't4', title: 'Pagar la luz', description: 'Vence el viernes', icon: '💡', member_id: 1, due_date: addDays(today, -1), priority: 2, repeat: 'monthly', status: 'open', completed_at: null },
        { id: 't5', title: 'Lavar la ropa', description: '', icon: '🧺', member_id: 4, due_date: today, priority: 1, repeat: 'none', status: 'open', completed_at: null },
        { id: 't6', title: 'Comprar regalo para Sofi', description: '', icon: '🎁', member_id: 2, due_date: addDays(today, 4), priority: 1, repeat: 'none', status: 'open', completed_at: null },
        { id: 't7', title: 'Llevar el auto al service', description: '', icon: '🚗', member_id: null, due_date: null, priority: 0, repeat: 'none', status: 'open', completed_at: null },
      ],
      log: [{ id: 'l1', task_id: 't3', title: 'Ordenar los juguetes', icon: '🧸', member_id: 3, due_date: addDays(today, -1), done_at: new Date(Date.now() - 864e5).toISOString(), done_by: 'Demostración' }],
    };
    return data;
  }
  if (key === 'shopping') {
    const it = (id: string, name: string, category: string, qty = '', checked = false) => ({ id, list_id: 'super', name, qty, category, checked, checked_at: null, created_at: new Date().toISOString() });
    const data: ShoppingData = {
      lists: [
        { id: 'super', name: 'Supermercado', icon: '🛒', sort: 1 },
        { id: 'feria', name: 'Verdulería', icon: '🥕', sort: 2 },
      ],
      items: [
        it('i1', 'Leche', 'lacteos', '2'), it('i2', 'Bananas', 'verduleria', '1 kg'), it('i3', 'Yerba', 'almacen'), it('i4', 'Pan lactal', 'panaderia'),
        it('i5', 'Detergente', 'limpieza'), it('i6', 'Pañales', 'bebe', '1 paquete'), it('i7', 'Huevos', 'lacteos', '12', true),
      ],
      catalog: [
        { key: 'leche', name: 'Leche', category: 'lacteos', uses: 9 }, { key: 'pan lactal', name: 'Pan lactal', category: 'panaderia', uses: 7 },
        { key: 'yogur', name: 'Yogur', category: 'lacteos', uses: 6 }, { key: 'manzanas', name: 'Manzanas', category: 'verduleria', uses: 5 },
        { key: 'cafe', name: 'Café', category: 'almacen', uses: 4 }, { key: 'papel higienico', name: 'Papel higiénico', category: 'higiene', uses: 4 },
        { key: 'fideos', name: 'Fideos', category: 'almacen', uses: 3 }, { key: 'queso cremoso', name: 'Queso cremoso', category: 'lacteos', uses: 3 },
      ],
    };
    return data;
  }
  if (key === 'special') {
    const data: SpecialData = {
      items: [
        { id: 's1', title: 'Cumple de Magnolia', kind: 'birthday', date: `${y - 4}-${addDays(today, 18).slice(5)}`, end_date: null, yearly: true, member_id: 3, emoji: '🎂', countdown: true },
        { id: 's2', title: 'Vacaciones en la costa', kind: 'vacation', date: addDays(today, 40), end_date: addDays(today, 50), yearly: false, member_id: 4, emoji: '🏖️', countdown: true },
        { id: 's3', title: 'Aniversario', kind: 'anniversary', date: `${y - 9}-${addDays(today, 95).slice(5)}`, end_date: null, yearly: true, member_id: 4, emoji: '💞', countdown: true },
        { id: 's4', title: 'Cumple de la abuela', kind: 'birthday', date: `1958-${addDays(today, 6).slice(5)}`, end_date: null, yearly: true, member_id: null, emoji: '🎂', countdown: true },
      ],
      holidays: [{ title: 'Feriado nacional', date: addDays(today, 8) }],
    };
    return data;
  }
  if (key.startsWith('meals:')) {
    const start = key.slice(6);
    const d = (n: number) => addDays(start, n);
    const data: MealsData = {
      plan: [
        { day: d(0), slot: 'almuerzo', text: 'Fideos con tuco', meal_id: null }, { day: d(0), slot: 'cena', text: 'Milanesas con puré', meal_id: 'm1' },
        { day: d(1), slot: 'cena', text: 'Pizza casera', meal_id: 'm2' }, { day: d(2), slot: 'almuerzo', text: 'Ensalada y pollo', meal_id: null },
        { day: d(2), slot: 'cena', text: 'Sopa de verduras', meal_id: null }, { day: d(3), slot: 'cena', text: 'Tarta de jamón y queso', meal_id: null },
        { day: d(4), slot: 'cena', text: 'Hamburguesas', meal_id: null }, { day: d(5), slot: 'almuerzo', text: 'Asado', meal_id: 'm3' },
        { day: d(0), slot: 'desayuno', text: 'Tostadas y frutas', meal_id: null }, { day: d(0), slot: 'merienda', text: 'Yogur con cereales', meal_id: null },
      ],
      saved: [
        { id: 'm1', name: 'Milanesas con puré', emoji: '🍽️', slots: ['almuerzo', 'cena'], ingredients: ['Carne para milanesa', 'Pan rallado', 'Huevos', 'Papas'], uses: 6 },
        { id: 'm2', name: 'Pizza casera', emoji: '🍕', slots: ['cena'], ingredients: ['Prepizza', 'Muzzarella', 'Puré de tomate'], uses: 4 },
        { id: 'm3', name: 'Asado', emoji: '🔥', slots: ['almuerzo'], ingredients: ['Asado', 'Chorizos', 'Pan'], uses: 3 },
        { id: 'm4', name: 'Tostadas y frutas', emoji: '🍞', slots: ['desayuno', 'merienda'], ingredients: [], uses: 2 },
      ],
    };
    return data;
  }
  if (key === 'routines') return demoRoutines(today);
  if (key === 'photos') return demoPhotos();
  return undefined;
}

/** Paisajes dibujados (SVG) para mostrar el marco de fotos en el modo demostración. */
function demoPhotos(): PhotosData {
  const palettes = [
    ['#f7b267', '#f4845f', '#7a9e7e', '#4f7360', '#fff1c1'],
    ['#9ad1f5', '#d9f0ff', '#6ab187', '#3d7a5c', '#fffbe0'],
    ['#2d3561', '#c05c7e', '#f3826f', '#ffb961', '#ffe6a7'],
    ['#b8e1dd', '#f6f7d7', '#88b04b', '#5b7f3a', '#ffffff'],
    ['#ffd1dc', '#ffe5b4', '#b5838d', '#6d6875', '#fffaf0'],
    ['#4b6cb7', '#a1c4fd', '#3a6073', '#16222a', '#f0f8ff'],
  ];
  const svg = (p: string[], i: number) =>
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p[0]}"/><stop offset="1" stop-color="${p[1]}"/></linearGradient></defs>` +
        `<rect width="1600" height="1000" fill="url(#s)"/><circle cx="${300 + i * 190}" cy="${260 + (i % 3) * 40}" r="110" fill="${p[4]}" opacity=".9"/>` +
        `<path d="M0 640 Q 400 ${480 + i * 15} 800 620 T 1600 ${560 + i * 10} V1000 H0Z" fill="${p[2]}"/>` +
        `<path d="M0 780 Q 500 ${660 - i * 10} 1000 760 T 1600 740 V1000 H0Z" fill="${p[3]}"/></svg>`,
    );
  const captions = ['Atardecer en la costa', 'Día de campo', 'Vacaciones en el sur', 'Plaza del barrio', 'Cumple de Magnolia', 'Noche en la montaña'];
  const now = Date.now();
  return {
    albums: [
      { id: 'a1', name: 'Vacaciones', sort: 1 },
      { id: 'a2', name: 'Familia', sort: 2 },
    ],
    photos: palettes.map((p, i) => ({
      id: `demo${i}`, album_id: i % 2 ? 'a2' : 'a1', width: 1600, height: 1000, caption: captions[i], in_frame: true, taken_at: null,
      uploaded_by: 'Demostración', created_at: new Date(now - i * 864e5).toISOString(), demoSrc: svg(p, i),
    })),
  };
}

/** Rutinas de Magnolia (integrante 3) con algunas estrellas ganadas. */
function demoRoutines(today: string): RoutinesData {
  const all = [1, 2, 3, 4, 5, 6, 7];
  const st = (id: string, routine_id: string, title: string, icon: string, sort: number, stars = 1) => ({ id, routine_id, title, icon, stars, sort });
  const at = new Date().toISOString();
  return {
    today,
    routines: [
      { id: 'r1', member_id: 3, title: 'Rutina de la mañana', icon: '☀️', period: 'morning', days: all, bonus: 2, sort: 0, active: true },
      { id: 'r2', member_id: 3, title: 'Rutina de la noche', icon: '🌙', period: 'night', days: all, bonus: 2, sort: 1, active: true },
    ],
    steps: [
      st('s1', 'r1', 'Levantarse', '🛏️', 0), st('s2', 'r1', 'Lavarse la cara', '🧼', 1), st('s3', 'r1', 'Vestirse', '👕', 2),
      st('s4', 'r1', 'Desayunar', '🥣', 3), st('s5', 'r1', 'Lavarse los dientes', '🪥', 4),
      st('s6', 'r2', 'Guardar los juguetes', '🧸', 0), st('s7', 'r2', 'Bañarse', '🛁', 1), st('s8', 'r2', 'Ponerse el pijama', '🩳', 2),
      st('s9', 'r2', 'Lavarse los dientes', '🪥', 3), st('s10', 'r2', 'Leer un cuento', '📖', 4),
    ],
    checks: [
      { step_id: 's1', routine_id: 'r1', day: today, done_at: at, done_by: 'Demostración' },
      { step_id: 's2', routine_id: 'r1', day: today, done_at: at, done_by: 'Demostración' },
    ],
    stars: [{ member_id: 3, balance: 23, week: 18 }],
    log: [
      { id: 'd1', member_id: 3, delta: 1, reason: 'Lavarse la cara', icon: '🧼', source: 'step', day: today, created_at: at, created_by: 'Demostración' },
      { id: 'd2', member_id: 3, delta: 1, reason: 'Levantarse', icon: '🛏️', source: 'step', day: today, created_at: at, created_by: 'Demostración' },
      { id: 'd3', member_id: 3, delta: 2, reason: 'Rutina de la noche completa', icon: '🌙', source: 'routine', day: addDays(today, -1), created_at: at, created_by: 'Demostración' },
    ],
    rewards: [
      { id: 'w1', member_id: null, title: 'Elegir la película', icon: '🎬', cost: 10, sort: 0, active: true },
      { id: 'w2', member_id: 3, title: 'Helado', icon: '🍦', cost: 15, sort: 1, active: true },
      { id: 'w3', member_id: 3, title: 'Salida a la plaza', icon: '🛝', cost: 25, sort: 2, active: true },
    ],
  };
}
