// Listas dictadas, 100 % en el dispositivo (gratis, instantáneo, sin conexión):
// "Necesito leche, dos kilos de papa, pan lactal y detergente" → 4 productos con cantidad y categoría.
// "Lista para el asado: carne, chorizos y carbón" → además propone crear la lista «Asado».
// "Magnolia ordenar la pieza, Hernán pagar la luz el viernes" → tareas con integrante y fecha.
// Como con los eventos, el resultado siempre es un borrador que se revisa antes de guardar.
import { fold, parseEvent, type ParseCtx } from './nlp';
import { catalogKey, guessCategory } from './shopping';
import type { CatalogItem } from './types';

export interface ItemDraft {
  name: string;
  qty: string;
  category: string;
}
export interface TaskDraft {
  title: string;
  memberId: number | null;
  dueDate: string | null;
}

const NUM_WORDS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, quince: 15, veinte: 20, treinta: 30, cincuenta: 50, cien: 100, doscientos: 200, trescientos: 300,
  quinientos: 500, medio: 0.5, media: 0.5,
};
const NUM = `(?:\\d+(?:[.,]\\d+)?|${Object.keys(NUM_WORDS).sort((a, b) => b.length - a.length).join('|')})`;
// Unidad → cómo se muestra (singular, plural).
const UNITS: [RegExp, string, string][] = [
  [/^(?:kilos?|kgs?|kg\.|k)$/, 'kg', 'kg'],
  [/^(?:gramos?|grs?|g)$/, 'g', 'g'],
  [/^(?:litros?|lts?|l)$/, 'l', 'l'],
  [/^(?:centimetros? cubicos?|cc|ml|mililitros?)$/, 'ml', 'ml'],
  [/^docenas?$/, 'docena', 'docenas'],
  [/^paquetes?$/, 'paquete', 'paquetes'],
  [/^paquetitos?$/, 'paquete', 'paquetes'],
  [/^cajas?$/, 'caja', 'cajas'],
  [/^latas?$/, 'lata', 'latas'],
  [/^botellas?$/, 'botella', 'botellas'],
  [/^bolsas?$/, 'bolsa', 'bolsas'],
  [/^frascos?$/, 'frasco', 'frascos'],
  [/^sachets?$/, 'sachet', 'sachets'],
  [/^packs?$/, 'pack', 'packs'],
  [/^atados?$/, 'atado', 'atados'],
  [/^rollos?$/, 'rollo', 'rollos'],
  [/^potes?$/, 'pote', 'potes'],
  [/^bandejas?$/, 'bandeja', 'bandejas'],
  [/^unidad(?:es)?$/, 'u.', 'u.'],
  [/^cuartos?(?: de kilo)?$/, '¼ kg', '¼ kg'],
];
const UNIT_RE =
  '(?:kilos?|kgs?|kg\\.?|k|gramos?|grs?|g|litros?|lts?|l|cc|ml|mililitros?|docenas?|paquetes?|paquetitos?|cajas?|latas?|botellas?|bolsas?|frascos?|sachets?|packs?|atados?|rollos?|potes?|bandejas?|unidad(?:es)?|cuartos?(?:\\s+de\\s+kilo)?)';

const toNum = (s: string) => (/^\d/.test(s) ? Number(s.replace(',', '.')) : (NUM_WORDS[s] ?? NaN));
const fmtNum = (n: number) => (n === 0.5 ? '½' : n === 0.25 ? '¼' : n === 1.5 ? '1½' : String(n).replace('.', ','));

function qtyText(n: number, unitWord: string | undefined): string {
  if (!unitWord) return n === 1 ? '' : fmtNum(n);
  const w = unitWord.replace(/\s+/g, ' ');
  const u = UNITS.find(([re]) => re.test(w));
  if (!u) return fmtNum(n);
  if (u[1] === '¼ kg') return n === 1 ? '¼ kg' : `${fmtNum(n * 250)} g`;
  if (u[1] === 'g' && n >= 1000 && n % 1000 === 0) return `${n / 1000} kg`;
  return `${fmtNum(n)} ${n > 1 ? u[2] : u[1]}`;
}

// Muletillas al principio o al final de lo dictado ("necesito comprar…", "…y nada más").
const LEAD = [
  /^(?:che|bueno|eh+|em+|a ver|ok|dale|hola)\b[\s,]*/,
  /^(?:por favor\s+)?(?:anota(?:me|nos)?|agrega(?:me|nos)?|suma(?:me|nos)?|pone(?:me|nos)?|pon[eé]|apunta(?:me)?)\b(?:\s+(?:en|a)\s+la\s+lista)?(?:\s+(?:de\s+(?:compras?|las compras)|del\s+(?:super|supermercado|chino)))?[\s:,]*/,
  /^(?:hay\s+que|tenemos\s+que|tengo\s+que|necesitamos|necesito|falta(?:n)?|nos\s+falta(?:n)?|me\s+falta(?:n)?|quiero|hace\s+falta|acordate\s+de)\b\s*(?:comprar|traer|conseguir)?[\s:,]*/,
  /^(?:comprar|traer|conseguir)\b[\s:,]*/,
  /^(?:para\s+(?:el|la)\s+(?:super|supermercado|verduleria|carniceria|farmacia|chino))\b[\s:,]*/,
];
const TRAIL = /[\s,.]*(?:(?:y\s+)?(?:nada\s+mas|eso\s+es\s+todo|eso\s+seria\s+todo|eso\s+es\s+todo|listo|gracias|por\s+favor|creo|me\s+parece|chau))+[\s.!]*$/;

/** Saca "Lista para el asado:" / "armá una lista de farmacia con" y devuelve el nombre. */
export function extractListName(text: string): { name: string | null; rest: string } {
  const f = fold(text);
  const m = /^\s*(?:(?:crea(?:me)?|arma(?:me)?|hace(?:me)?|nueva|haceme|quiero|necesito)\s+(?:una\s+)?(?:nueva\s+)?)?lista\s+(?:nueva\s+)?(?:de\s+compras\s+)?(?:para\s+(?:el|la|los|las)\s+|para\s+|de\s+(?:la|el|los|las)\s+|del\s+|de\s+)([^:,.\n]{2,40}?)\s*(?::|,|\n|\.\s|\bcon\b|\bque\s+tenga\b|\bque\s+lleve\b|$)/.exec(f);
  if (!m) return { name: null, rest: text };
  const start = m.index + m[0].indexOf(m[1]);
  const raw = text.slice(start, start + m[1].length).trim();
  const name = raw.charAt(0).toUpperCase() + raw.slice(1);
  return { name, rest: text.slice(m.index + m[0].length) };
}

/** Parte un texto dictado en renglones: comas, puntos, renglones, "y", "también", "después". */
export function splitParts(text: string, splitOnY = true): string[] {
  let s = ` ${text.replace(/\r/g, '')} `;
  s = s.replace(/[;•·\n]+/g, ',').replace(/\.(?=\s|$)/g, ',').replace(/^\s*[-*]\s*/gm, ',');
  s = s.replace(/(?:^|[\s,])+(?:tambien|también|ademas|además|despues|después|y\s+despues|y\s+después|y\s+tambien|y\s+también|otra\s+cosa)\s+/gi, ', ');
  if (splitOnY) s = s.replace(/\s+[ye]\s+/gi, ', ');
  return s
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Un renglón → producto y cantidad ("dos kilos de papa" → Papa · 2 kg). */
export function parseItem(part: string): { name: string; qty: string } | null {
  let p = part.replace(/\s+/g, ' ').trim();
  let f = fold(p);
  for (let changed = true; changed; ) {
    changed = false;
    for (const re of LEAD) {
      const m = re.exec(f);
      if (m && m[0]) {
        p = p.slice(m[0].length);
        f = f.slice(m[0].length);
        changed = true;
      }
    }
  }
  const t = TRAIL.exec(f);
  if (t) {
    p = p.slice(0, t.index);
    f = f.slice(0, t.index);
  }
  let qty = '';
  // "media docena de huevos", "un cuarto de kilo de jamón", "medio kilo de pan".
  let m = new RegExp(`^(?:x\\s*)?(${NUM})\\s+(?:de\\s+)?(${UNIT_RE})\\s+(?:de\\s+)?`).exec(f);
  if (m) {
    const n = toNum(m[1]);
    if (!Number.isNaN(n)) qty = qtyText(n, m[2]);
  } else if ((m = new RegExp(`^(${NUM})\\s+(?:de\\s+)?`).exec(f))) {
    const n = toNum(m[1]);
    // "un", "una": sin cantidad. "una de queso" no es un caso real.
    if (!Number.isNaN(n)) qty = n === 1 ? '' : fmtNum(n);
  } else if ((m = /^(?:unos|unas|algo\s+de|un\s+poco\s+de|un\s+par\s+de|varios|varias|mas|el|la|los|las|del|de)\s+/.exec(f))) {
    if (/^un\s+par/.test(m[0])) qty = '2';
  }
  if (m) {
    p = p.slice(m[0].length);
    f = f.slice(m[0].length);
  }
  if (!qty) {
    // Al final: "papas 2 kilos", "leche x2", "huevos, una docena".
    const e = new RegExp(`\\s+(?:x\\s*)?(${NUM})(?:\\s+(${UNIT_RE}))?$|\\s+x\\s*(\\d+)$`).exec(f);
    if (e && e.index > 1) {
      const n = toNum(e[1] ?? e[3]);
      if (!Number.isNaN(n) && (e[2] || e[3] || /^\d/.test(e[1]))) {
        qty = qtyText(n, e[2]);
        p = p.slice(0, e.index);
        f = f.slice(0, e.index);
      }
    }
  }
  const name = p.replace(/^[\s,.:¿?¡!-]+|[\s,.:¿?¡!-]+$/g, '').trim();
  if (name.length < 2 || /^(?:y|e|o|nada|listo|eso|gracias|todo)$/.test(fold(name))) return null;
  return { name: name.charAt(0).toUpperCase() + name.slice(1), qty };
}

/** Si la familia ya compró "Tomates" y ahora dictan "tomate", se usa el nombre de siempre. */
function fromCatalog(name: string, catalog: CatalogItem[]) {
  const k = catalogKey(name);
  const variants = new Set([k, k.replace(/es$/, ''), k.replace(/s$/, ''), k + 's', k + 'es']);
  return catalog.find((c) => variants.has(c.key));
}

/** Texto dictado → productos para la lista del súper. */
export function parseShopping(text: string, catalog: CatalogItem[] = []): { listName: string | null; items: ItemDraft[] } {
  const { name: listName, rest } = extractListName(text.trim());
  const known = new Map(catalog.map((c) => [c.key, c.category]));
  const out: ItemDraft[] = [];
  const seen = new Set<string>();
  for (const part of splitParts(rest)) {
    const it = parseItem(part);
    if (!it) continue;
    const cat = fromCatalog(it.name, catalog);
    const name = cat ? cat.name : it.name;
    const key = catalogKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, qty: it.qty, category: cat?.category ?? guessCategory(name, known) });
  }
  return { listName, items: out };
}

/** Texto dictado → tareas. Cada renglón puede nombrar a un integrante y una fecha ("el viernes"). */
export function parseTasks(text: string, ctx: ParseCtx): TaskDraft[] {
  let t = text.trim();
  const lead = /^(?:\s*(?:che|bueno|eh+|a ver|dale)\b[\s,]*)?(?:(?:anota|agrega|suma|crea|pone)(?:me|nos)?\s+(?:estas\s+|unas\s+|las\s+)?tareas?\s*(?:para\s+(?:hoy|mañana|manana))?[\s:,]*|tareas?\s*:\s*)/i.exec(fold(t));
  if (lead) t = t.slice(lead[0].length);
  // " y " separa solo si sigue el nombre de un integrante ("… y Hernán pagar la luz"): "lavar y secar" queda junto.
  const names = ctx.members.map((m) => fold(m.name).split(' ')[0]).filter((n) => n.length >= 3);
  let s = t;
  if (names.length) s = s.replace(new RegExp(`\\s+y\\s+(?=(?:${names.join('|')})\\b)`, 'gi'), ', ');
  const out: TaskDraft[] = [];
  for (const part of splitParts(s, false)) {
    const clean = part.replace(TRAIL, '').replace(/^(?:hay\s+que|tiene\s+que|tenemos\s+que|que)\s+/i, '').trim();
    if (clean.length < 3) continue;
    const d = parseEvent(clean, ctx);
    if (!d) continue;
    let title = d.title.replace(/^(?:tiene\s+que|tenes\s+que|tenés\s+que|debe|que)\s+/i, '').trim();
    if (!title) continue;
    title = title.charAt(0).toUpperCase() + title.slice(1);
    out.push({ title, memberId: d.found.member ? (d.memberIds[0] ?? null) : null, dueDate: d.found.date ? d.date : null });
  }
  return out;
}
