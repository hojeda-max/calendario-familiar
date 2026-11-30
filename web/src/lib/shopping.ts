// Categorías de la lista de compras y adivinanza automática por palabras clave.
export const CATEGORIES: { id: string; label: string; emoji: string }[] = [
  { id: 'verduleria', label: 'Verdulería', emoji: '🥬' },
  { id: 'carniceria', label: 'Carnes y pescado', emoji: '🥩' },
  { id: 'lacteos', label: 'Lácteos y huevos', emoji: '🧀' },
  { id: 'panaderia', label: 'Panadería', emoji: '🥖' },
  { id: 'almacen', label: 'Almacén', emoji: '🥫' },
  { id: 'bebidas', label: 'Bebidas', emoji: '🥤' },
  { id: 'congelados', label: 'Congelados', emoji: '🧊' },
  { id: 'limpieza', label: 'Limpieza', emoji: '🧽' },
  { id: 'higiene', label: 'Higiene y farmacia', emoji: '🧴' },
  { id: 'bebe', label: 'Bebé y niños', emoji: '🍼' },
  { id: 'mascotas', label: 'Mascotas', emoji: '🐾' },
  { id: 'otros', label: 'Otros', emoji: '📦' },
];
export const catInfo = (id: string) => CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[CATEGORIES.length - 1];

const WORDS: Record<string, string[]> = {
  verduleria: ['tomate', 'lechuga', 'papa', 'cebolla', 'zanahoria', 'banana', 'manzana', 'naranja', 'limon', 'palta', 'zapallo', 'zapallito', 'morron', 'ajo', 'perejil', 'albahaca', 'espinaca', 'acelga', 'brocoli', 'frutilla', 'pera', 'uva', 'durazno', 'mandarina', 'batata', 'choclo', 'pepino', 'berenjena', 'rucula', 'verdura', 'fruta', 'kiwi', 'anana', 'melon', 'sandia', 'champi', 'hongo', 'puerro', 'apio', 'remolacha', 'cilantro', 'jengibre'],
  carniceria: ['carne', 'pollo', 'milanesa', 'asado', 'bife', 'vacio', 'chorizo', 'morcilla', 'cerdo', 'bondiola', 'pescado', 'merluza', 'salmon', 'atun fresco', 'hamburguesa', 'picada', 'peceto', 'nalga', 'cuadril', 'matambre', 'pechuga', 'suprema', 'langostino', 'costilla', 'molida', 'lomo'],
  lacteos: ['leche', 'yogur', 'queso', 'manteca', 'crema', 'huevo', 'ricota', 'dulce de leche', 'muzzarella', 'mozzarella', 'cremoso', 'rallado', 'casancrem', 'postre', 'flan'],
  panaderia: ['pan', 'facturas', 'medialuna', 'galleta', 'tostada', 'bizcocho', 'prepizza', 'tapas', 'pionono', 'budin', 'lactal', 'baguette', 'grisin'],
  almacen: ['arroz', 'fideo', 'harina', 'azucar', 'sal', 'aceite', 'vinagre', 'yerba', 'cafe', 'te ', 'mate cocido', 'galletita', 'mermelada', 'atun', 'lata', 'pure de tomate', 'salsa', 'mayonesa', 'ketchup', 'mostaza', 'cereal', 'avena', 'lenteja', 'garbanzo', 'poroto', 'polenta', 'cacao', 'chocolate', 'caldo', 'especia', 'oregano', 'pimienta', 'aceituna', 'snack', 'papas fritas', 'mani', 'nuez', 'almendra', 'miel', 'pan rallado', 'rebozador', 'edulcorante', 'alfajor', 'golosina'],
  bebidas: ['agua', 'gaseosa', 'coca', 'sprite', 'jugo', 'vino', 'cerveza', 'soda', 'fernet', 'sidra', 'champagne', 'tonica', 'energizante', 'isotonica', 'aperitivo'],
  congelados: ['helado', 'congelad', 'hielo', 'nugget', 'patitas', 'empanada', 'pizza congelada', 'verdura congelada', 'papas congeladas'],
  limpieza: ['lavandina', 'detergente', 'jabon en polvo', 'jabon liquido para ropa', 'suavizante', 'esponja', 'trapo', 'rejilla', 'escoba', 'bolsa de residuo', 'bolsas de residuo', 'bolsa de basura', 'limpiador', 'desinfectante', 'cif', 'mr musculo', 'virulana', 'papel de cocina', 'rollo de cocina', 'servilleta', 'film', 'aluminio', 'insecticida', 'lustramuebles', 'quitamanchas', 'secador'],
  higiene: ['shampoo', 'champu', 'acondicionador', 'jabon', 'pasta dental', 'dentifrico', 'cepillo de diente', 'desodorante', 'papel higienico', 'algodon', 'hisopo', 'toalla', 'protector', 'crema de enjuague', 'curita', 'ibuprofeno', 'paracetamol', 'alcohol', 'remedio', 'vitamina', 'afeitar', 'maquinita', 'repelente', 'protector solar', 'perfume', 'tampon', 'apósito'],
  bebe: ['pañal', 'panal', 'toallita', 'oleo calcareo', 'mamadera', 'chupete', 'leche de formula', 'papilla', 'jugo para chicos', 'crayon', 'cuaderno', 'lapiz', 'utiles', 'juguete'],
  mascotas: ['alimento para perro', 'alimento para gato', 'balanceado', 'piedritas', 'arena para gato', 'dog chow', 'cat chow', 'pipeta', 'hueso para perro', 'sobrecito para gato'],
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
export const catalogKey = norm;

/** Categoría probable de un producto: primero la que usó la familia antes, luego palabras clave. */
export function guessCategory(name: string, known?: Map<string, string>) {
  const n = norm(name);
  if (!n) return 'otros';
  const k = known?.get(n);
  if (k) return k;
  let best: { cat: string; len: number } | null = null;
  const padded = ` ${n} `;
  for (const [cat, words] of Object.entries(WORDS)) {
    for (const w of words) {
      const ww = norm(w);
      if ((padded.includes(' ' + ww) || n.startsWith(ww)) && (!best || ww.length > best.len)) best = { cat, len: ww.length };
    }
  }
  return best?.cat ?? 'otros';
}
