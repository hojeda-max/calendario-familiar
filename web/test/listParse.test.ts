// Pruebas de las listas dictadas (corre con: npx tsx --test test/listParse.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseShopping, parseTasks } from '../src/lib/listParse';

const items = (s: string, catalog = []) => parseShopping(s, catalog).items.map((i) => [i.name, i.qty, i.category]);

test('frase típica del súper', () => {
  assert.deepEqual(items('Necesito leche, dos kilos de papa, pan lactal y detergente'), [
    ['Leche', '', 'lacteos'],
    ['Papa', '2 kg', 'verduleria'],
    ['Pan lactal', '', 'panaderia'],
    ['Detergente', '', 'limpieza'],
  ]);
});

test('cantidades habladas', () => {
  assert.deepEqual(items('media docena de huevos, medio kilo de pan, un cuarto de kilo de jamón, 3 latas de atún, 500 gramos de carne picada, una lechuga, 2 litros de leche'), [
    ['Huevos', '½ docena', 'lacteos'],
    ['Pan', '½ kg', 'panaderia'],
    ['Jamón', '¼ kg', 'otros'],
    ['Atún', '3 latas', 'almacen'],
    ['Carne picada', '500 g', 'carniceria'],
    ['Lechuga', '', 'verduleria'],
    ['Leche', '2 l', 'lacteos'],
  ]);
});

test('cantidad al final y muletillas', () => {
  assert.deepEqual(items('Che, anotá en la lista del súper: tomates 2 kilos, yogur x4. Y nada más, gracias'), [
    ['Tomates', '2 kg', 'verduleria'],
    ['Yogur', '4', 'lacteos'],
  ]);
});

test('también, después y renglones', () => {
  assert.deepEqual(items('arroz\nfideos\ntambién aceite, después cuatro manzanas').map((x) => x.slice(0, 2)), [
    ['Arroz', ''],
    ['Fideos', ''],
    ['Aceite', ''],
    ['Manzanas', '4'],
  ]);
});

test('lista nueva con nombre', () => {
  const r = parseShopping('Lista para el asado: carne, chorizos, carbón y pan');
  assert.equal(r.listName, 'Asado');
  assert.deepEqual(r.items.map((i) => i.name), ['Carne', 'Chorizos', 'Carbón', 'Pan']);
  const r2 = parseShopping('Armá una lista de farmacia con ibuprofeno y protector solar');
  assert.equal(r2.listName, 'Farmacia');
  assert.deepEqual(r2.items.map((i) => i.name), ['Ibuprofeno', 'Protector solar']);
  assert.equal(parseShopping('leche y pan').listName, null);
});

test('usa los nombres y categorías habituales de la familia, sin duplicar', () => {
  const catalog = [{ key: 'tomates perita', name: 'Tomates perita', category: 'verduleria', uses: 3 }, { key: 'queso cremoso', name: 'Queso cremoso', category: 'lacteos', uses: 2 }, { key: 'galletitas', name: 'Galletitas', category: 'almacen', uses: 4 }];
  assert.deepEqual(items('galletita, queso cremoso, galletitas', catalog as never), [
    ['Galletitas', '', 'almacen'],
    ['Queso cremoso', '', 'lacteos'],
  ]);
});

const ctx = { today: '2026-11-30', nowMin: 600, members: [{ id: 1, name: 'Hernán' }, { id: 2, name: 'Julieta' }, { id: 3, name: 'Magnolia' }] };

test('tareas con integrante y fecha', () => {
  const r = parseTasks('Magnolia ordenar la pieza, Hernán pagar la luz el viernes y Julieta llamar al plomero. Sacar la basura', ctx);
  assert.deepEqual(r, [
    { title: 'Ordenar la pieza', memberId: 3, dueDate: null },
    { title: 'Pagar la luz', memberId: 1, dueDate: '2026-12-04' },
    { title: 'Llamar al plomero', memberId: 2, dueDate: null },
    { title: 'Sacar la basura', memberId: null, dueDate: null },
  ]);
});

test('tareas: "lavar y secar" queda junto', () => {
  const r = parseTasks('Anotá tareas: lavar y secar la ropa, mañana regar las plantas', ctx);
  assert.equal(r.length, 2);
  assert.equal(r[0].title, 'Lavar y secar la ropa');
  assert.equal(r[1].title, 'Regar las plantas');
  assert.equal(r[1].dueDate, '2026-12-01');
});
