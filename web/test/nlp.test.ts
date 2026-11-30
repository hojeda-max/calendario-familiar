// Pruebas del intérprete de frases (corre con: npx tsx --test test/nlp.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEvent } from '../src/lib/nlp';

// Lunes 30/11/2026, 10:00.
const ctx = {
  today: '2026-11-30',
  nowMin: 10 * 60,
  members: [
    { id: 1, name: 'Hernán' },
    { id: 2, name: 'Julieta' },
    { id: 3, name: 'Magnolia' },
    { id: 4, name: 'Familia' },
  ],
};
const p = (s: string, c = ctx) => parseEvent(s, c)!;

test('ejemplo de la especificación', () => {
  const r = p('Mañana Magnolia tiene pediatra a las 16:30');
  assert.equal(r.title, 'Pediatra');
  assert.equal(r.date, '2026-12-01');
  assert.equal(r.startTime, '16:30');
  assert.equal(r.endTime, '17:30');
  assert.deepEqual(r.memberIds, [3]);
  assert.equal(r.allDay, false);
});

const cases: [string, Partial<ReturnType<typeof p>>][] = [
  ['El viernes cumpleaños de Sofi', { title: 'Cumpleaños de Sofi', date: '2026-12-04', allDay: true }],
  ['Julieta dentista el jueves a las 4 de la tarde', { title: 'Dentista', date: '2026-12-03', startTime: '16:00', memberIds: [2] }],
  ['reunión de padres el 15 de diciembre a las 18', { title: 'Reunión de padres', date: '2026-12-15', startTime: '18:00' }],
  ['Hernán fútbol todos los martes a las 20', { title: 'Fútbol', recurrence: 'weekly', date: '2026-12-01', startTime: '20:00', memberIds: [1] }],
  ['natación de Magnolia los martes y jueves', { title: 'Natación de Magnolia', memberIds: [3] }],
  ['cena en lo de la abuela el sábado a las 21', { title: 'Cena', location: 'lo de la abuela', date: '2026-12-05', startTime: '21:00' }],
  ['pasado mañana a las 9 y media vacuna', { title: 'Vacuna', date: '2026-12-02', startTime: '09:30' }],
  ['vacaciones del 2 al 15 de enero', { title: 'Vacaciones', date: '2027-01-02', endDate: '2027-01-15', allDay: true }],
  ['Mañana a la mañana a las 8 análisis', { title: 'Análisis', date: '2026-12-01', startTime: '08:00' }],
  ['turno con el oculista el 3/12 a las 11:15', { title: 'Oculista', date: '2026-12-03', startTime: '11:15' }],
  ['clase de inglés de 17 a 18:30 el miércoles', { title: 'Clase de inglés', date: '2026-12-02', startTime: '17:00', endTime: '18:30' }],
  ['hoy a la noche cine', { title: 'Cine', date: '2026-11-30' }],
  ['partido a las 3', { title: 'Partido', startTime: '15:00', date: '2026-11-30' }],
  ['café a las 8', { title: 'Café', startTime: '08:00', date: '2026-12-01' }],
  ['reunión mañana de 10 a 12 por zoom', { date: '2026-12-01', startTime: '10:00', endTime: '12:00' }],
  ['pagar la luz el 10', { title: 'Pagar la luz', date: '2026-12-10', allDay: true }],
  ['Magnolia acto del colegio el viernes 4 a las 10, avisame una hora antes', { title: 'Acto del colegio', date: '2026-12-04', startTime: '10:00', reminder: 60, memberIds: [3] }],
  ['asado en familia el domingo al mediodía', { title: 'Asado', date: '2026-12-06', startTime: '12:00', memberIds: [4] }],
  ['yoga de lunes a viernes a las 7 de la mañana', { title: 'Yoga', recurrence: 'weekdays', startTime: '07:00' }],
  ['kinesiólogo el lunes que viene a las 2 de la tarde por una hora y media', { title: 'Kinesiólogo', date: '2026-12-07', startTime: '14:00', endTime: '15:30' }],
];
for (const [text, exp] of cases) {
  test(text, () => {
    const r = p(text);
    for (const [k, v] of Object.entries(exp)) assert.deepEqual((r as never)[k], v, `${k} en "${text}": ${JSON.stringify(r)}`);
  });
}
