// Interpretación de frases en español rioplatense para crear eventos, 100 % en el dispositivo:
// gratis, instantánea y sin conexión. Ejemplo: "Mañana Magnolia tiene pediatra a las 16:30" →
// { title: 'Pediatra', date: mañana, startTime: '16:30', memberIds: [Magnolia] }.
// No pretende entenderlo todo: el resultado siempre se muestra como borrador para confirmar o ajustar.
// Para frases largas, capturas o invitaciones está la IA (si está activada en el servidor).
import type { EventInput } from './types';
import { addDays, addMonths, hhmm, pad, weekdayMon } from './time';

export interface ParseCtx {
  today: string; // YYYY-MM-DD en la zona del hogar
  nowMin: number; // minutos desde medianoche
  members: { id: number; name: string }[];
}
export interface EventDraft {
  title: string;
  date: string;
  endDate: string;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  memberIds: number[];
  location: string;
  description: string;
  recurrence: EventInput['recurrence'];
  reminder: 'default' | number;
  /** Qué partes se reconocieron (para resaltar en el borrador lo que conviene revisar). */
  found: { date: boolean; time: boolean; member: boolean };
  /** Aclaraciones para mostrar en el borrador. */
  notes: string[];
}

// Normaliza a minúsculas sin tildes manteniendo la longitud (para poder recortar el texto original).
const FOLD: Record<string, string> = { á: 'a', à: 'a', ä: 'a', â: 'a', é: 'e', è: 'e', ë: 'e', ê: 'e', í: 'i', ì: 'i', ï: 'i', î: 'i', ó: 'o', ò: 'o', ö: 'o', ô: 'o', ú: 'u', ù: 'u', ü: 'u', û: 'u', ñ: 'n' };
export const fold = (s: string) =>
  Array.from(s, (ch) => {
    const l = ch.toLowerCase();
    const r = FOLD[l] ?? l;
    return r.length === 1 ? r : ch.length === 1 ? r[0] : ch;
  }).join('');

const WEEKDAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const WEEKDAYS_LABEL = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_RE = `(${MONTHS.join('|')}|setiembre)`;
const NUMS: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, media: 0.5 };
const WORDNUM = 'una|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce';
// Un horario: "16", "16:30", "16.30", "4 y media", "las dos de la tarde", "9 hs", "8 pm".
const T = `(?:(?:2[0-3]|[01]?\\d)(?:[:.][0-5]\\d)?|${WORDNUM})(?:\\s+y\\s+media|\\s+y\\s+cuarto|\\s+menos\\s+cuarto|\\s+y\\s+[0-5]?\\d(?!\\s*(?:de\\s+)?(?:${MONTHS.join('|')}|setiembre)))?(?:\\s*(?:hs|hrs|h)\\b\\.?|\\s+horas\\b)?(?:\\s+(?:de|a|por)\\s+la\\s+(?:manana|tarde|noche)|\\s*(?:am|pm)\\b)?`;

const monthIndex = (m: string) => (m === 'setiembre' ? 8 : MONTHS.indexOf(m));
const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : (NUMS[s] ?? NaN));

/** Convierte un horario reconocido en minutos. `period` viene de otra parte de la frase ("a la tarde"). */
function timeOf(tok: string, period: string | null): { min: number; explicit: boolean } | null {
  const m = /^(2[0-3]|[01]?\d|[a-z]+)(?:[:.]([0-5]\d))?(?:\s+y\s+(media|cuarto|[0-5]?\d)|\s+(menos)\s+cuarto)?/.exec(tok.trim());
  if (!m) return null;
  let h = num(m[1]);
  if (Number.isNaN(h) || h > 23) return null;
  let min = m[2] ? Number(m[2]) : 0;
  if (m[3] === 'media') min = 30;
  else if (m[3] === 'cuarto') min = 15;
  else if (m[3]) min = Number(m[3]);
  if (m[4]) {
    h -= 1;
    min = 45;
  }
  const per = /(manana|tarde|noche)\b/.exec(tok)?.[1] ?? (/\bpm\b/.test(tok) ? 'tarde' : /\bam\b/.test(tok) ? 'manana' : null) ?? period;
  let explicit = Boolean(per) || h >= 13 || h === 0 || Boolean(m[2] && h >= 10);
  if (per === 'tarde' || per === 'noche') {
    if (h < 12) h += 12;
    explicit = true;
  } else if (per === 'manana' && h === 12) h = 0;
  // Sin aclaración, entre la 1 y las 7 casi siempre es de la tarde ("a las 4" = 16:00).
  if (!explicit && h >= 1 && h <= 7) h += 12;
  return { min: (h % 24) * 60 + min, explicit: true };
}

export function parseEvent(text: string, ctx: ParseCtx): EventDraft | null {
  const orig = text.replace(/\s+/g, ' ').trim();
  if (!orig) return null;
  const f = fold(orig);
  const taken = new Array<boolean>(orig.length).fill(false);
  const free = (a: number, b: number) => {
    for (let i = a; i < b; i++) if (taken[i]) return false;
    return true;
  };
  const take = (a: number, b: number) => {
    for (let i = a; i < b; i++) taken[i] = true;
  };
  /** Busca todas las coincidencias libres y llama a `fn`; si devuelve false, no se consume. */
  const scan = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void, firstOnly = true) => {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m: RegExpExecArray | null;
    let hit = false;
    while ((m = g.exec(f))) {
      if (m[0].length === 0) {
        g.lastIndex++;
        continue;
      }
      if (!free(m.index, m.index + m[0].length)) continue;
      if (fn(m) !== false) {
        take(m.index, m.index + m[0].length);
        hit = true;
        if (firstOnly) break;
      }
    }
    return hit;
  };

  // (los `as` evitan que TypeScript dé por fijos los valores iniciales: se cambian dentro de callbacks)
  let date = null as string | null;
  let endDate = null as string | null;
  let start = null as number | null;
  let end = null as number | null;
  let duration = null as number | null;
  let period = null as string | null;
  let recurrence = 'none' as EventInput['recurrence'];
  let reminder = 'default' as EventDraft['reminder'];
  let weekdayHint = null as number | null;
  const notes: string[] = [];
  const today = ctx.today;
  const nextWeekday = (wd: number, forceNext = false) => {
    let d = (wd - weekdayMon(today) + 7) % 7;
    if (d === 0 && !forceNext) d = 7;
    return addDays(today, d);
  };

  // Recordatorio: "avisame 30 minutos antes", "recordatorio una hora antes".
  scan(/\b(?:y\s+)?(?:avisa(?:me|nos)?|recorda(?:me|nos|rio)?|con\s+aviso|aviso)\s+(\d+|una?|media|dos|tres)\s+(minutos?|min|horas?|hs?|dias?)\s+antes\b/, (m) => {
    const n = num(m[1]);
    const unit = m[2].startsWith('h') ? 60 : m[2].startsWith('d') ? 1440 : 1;
    if (!Number.isNaN(n)) reminder = Math.round(n * unit);
  });

  // Repetición.
  scan(/\b(?:todos\s+los\s+dias\s+habiles|de\s+lunes\s+a\s+viernes|(?:los\s+)?dias\s+habiles|dias\s+de\s+semana)\b/, () => {
    recurrence = 'weekdays';
  });
  const WD = WEEKDAYS.join('|');
  scan(new RegExp(`\\b(?:todos\\s+los|cada|los)\\s+(${WD})((?:\\s*(?:,|y)\\s*(?:los\\s+)?(?:${WD}))*)\\b`), (m) => {
    recurrence = 'weekly';
    weekdayHint = WEEKDAYS.indexOf(m[1]);
    const more = m[2].match(new RegExp(WD, 'g'));
    if (more?.length) notes.push(`Se repite solo los ${WEEKDAYS_LABEL[weekdayHint]}: para los ${more.map((x) => WEEKDAYS_LABEL[WEEKDAYS.indexOf(x)]).join(' y ')} creá otro evento igual.`);
  });
  scan(/\b(?:todos\s+los\s+dias|cada\s+dia|diariamente)\b/, () => {
    recurrence = 'daily';
  });
  scan(/\b(?:todas\s+las\s+semanas|cada\s+semana|semanalmente)\b/, () => {
    recurrence = 'weekly';
  });
  scan(/\b(?:todos\s+los\s+meses|cada\s+mes|mensualmente)\b/, () => {
    recurrence = 'monthly';
  });
  scan(/\b(?:todos\s+los\s+anos|cada\s+ano|anualmente)\b/, () => {
    recurrence = 'yearly';
  });

  // Momento del día como pista ("a la tarde", "esta noche"), antes de que "mañana" se tome como fecha.
  scan(/\b(?:esta|hoy\s+a\s+la|hoy\s+por\s+la)\s+(manana|tarde|noche)\b/, (m) => {
    date = today;
    period = m[1];
  });
  // Solo se anota (no se consume): puede ser parte de un horario ("a las 4 de la tarde").
  scan(/\b(?:a|por|de)\s+la\s+(manana|tarde|noche)\b/, (m) => {
    period = period ?? m[1];
    return false;
  });
  scan(/\b(?:a|al)\s+(mediodia)\b|\b(?:a\s+la\s+)?(medianoche)\b/, (m) => {
    start = m[1] ? 12 * 60 : 0;
  });

  // Rango de días: "del 10 al 15 de enero", "del 2/1 al 5/1".
  scan(new RegExp(`\\bdel?\\s+(\\d{1,2})(?:\\s+de\\s+${MONTH_RE})?\\s+al\\s+(\\d{1,2})\\s+de\\s+${MONTH_RE}(?:\\s+(?:de\\s+)?(\\d{4}))?\\b`), (m) => {
    const em = monthIndex(m[4]);
    const sm = m[2] ? monthIndex(m[2]) : em;
    const r = resolveDayMonth(Number(m[1]), sm, m[5] ? Number(m[5]) : null, today);
    const e = resolveDayMonth(Number(m[3]), em, m[5] ? Number(m[5]) : null, r ?? today);
    if (!r || !e || e < r) return false;
    date = r;
    endDate = e;
  });

  // Fechas relativas.
  scan(/\bpasado\s+manana\b/, () => {
    date = addDays(today, 2);
  });
  scan(/(?<!\bla\s)\bmanana\b/, () => {
    if (date) return false;
    date = addDays(today, 1);
  });
  scan(/\bhoy\b/, () => {
    date = date ?? today;
  });
  scan(/\b(?:dentro\s+de|en)\s+(\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+(dias?|semanas?|mes(?:es)?)\b/, (m) => {
    const n = num(m[1]);
    if (Number.isNaN(n)) return false;
    date = m[2].startsWith('d') ? addDays(today, n) : m[2].startsWith('s') ? addDays(today, 7 * n) : addMonths(today, n);
  });
  scan(/\b(?:el\s+)?(?:este\s+)?(?:fin\s+de\s+semana|finde)(?:\s+que\s+viene|\s+proximo)?\b/, (m) => {
    const next = /viene|proximo/.test(m[0]);
    date = nextWeekday(5, true);
    if (next && date === addDays(today, 0)) date = addDays(date, 7);
    if (weekdayMon(today) === 6 && !next) date = today; // domingo: "este finde" es hoy
  });
  scan(new RegExp(`\\b(?:(?:el|este|esta|para\\s+el|el\\s+proximo|este\\s+proximo|proximo)\\s+)?(${WEEKDAYS.join('|')})(?:\\s+(\\d{1,2}))?(?:\\s+(que\\s+viene|proximo))?\\b`), (m) => {
    const wd = WEEKDAYS.indexOf(m[1]);
    if (m[2]) {
      // "el viernes 12": manda el número.
      const d = resolveDayMonth(Number(m[2]), null, null, today);
      if (!d) return false;
      date = d;
      return;
    }
    date = nextWeekday(wd, /^(este|esta)/.test(m[0]) || /^el\s/.test(m[0]) ? false : false);
    if (recurrence === 'none' || recurrence === 'weekly') weekdayHint = wd;
  });
  scan(/\b(?:la\s+)?(?:semana\s+que\s+viene|proxima\s+semana)\b/, () => {
    date = date ?? addDays(today, 7);
  });
  // Fechas absolutas: "15/12", "15-12-2026", "el 15 de diciembre", "el 15".
  scan(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/, (m) => {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    const d = resolveDayMonth(Number(m[1]), Number(m[2]) - 1, y, today);
    if (!d) return false;
    date = d;
  });
  scan(new RegExp(`\\b(?:el\\s+)?(?:dia\\s+)?(\\d{1,2})\\s+de\\s+${MONTH_RE}(?:\\s+(?:de\\s+|del\\s+)?(\\d{4}))?\\b`), (m) => {
    const d = resolveDayMonth(Number(m[1]), monthIndex(m[2]), m[3] ? Number(m[3]) : null, today);
    if (!d) return false;
    date = d;
  });
  scan(/\b(?:el\s+(?:dia\s+)?|para\s+el\s+)(\d{1,2})\b(?!\s*(?:[:.]\d|hs|h\b|horas|de\s+la|y\s+media))/, (m) => {
    if (date) return false;
    const d = resolveDayMonth(Number(m[1]), null, null, today);
    if (!d) return false;
    date = d;
  });

  // Horarios: rangos primero.
  scan(new RegExp(`\\b(?:de|desde(?:\\s+las?)?|entre(?:\\s+las?)?)\\s+(?:las?\\s+)?(${T})\\s+(?:a|hasta|y)\\s+(?:las?\\s+)?(${T})(?=\\s|$|[,.;!?])`), (m) => {
    const b = timeOf(m[2], period);
    const perB = /(manana|tarde|noche|am|pm)\b/.exec(m[2])?.[1] ?? period;
    const a = timeOf(m[1], /(manana|tarde|noche|am|pm)\b/.test(m[1]) ? period : perB);
    if (!a || !b) return false;
    start = a.min;
    end = b.min;
  });
  scan(new RegExp(`\\b(?:a|tipo|desde|para)\\s+(?:las?\\s+)(${T})(?=\\s|$|[,.;!?])`), (m) => {
    if (start !== null && end !== null) return false;
    const t = timeOf(m[1], period);
    if (!t) return false;
    start = t.min;
  });
  scan(/\b((?:[01]?\d|2[0-3])[:.][0-5]\d)\s*(?:hs|h|horas)?\b|\b((?:[01]?\d|2[0-3]))\s*(?:hs|h)\b/, (m) => {
    if (start !== null) return false;
    const t = timeOf(m[1] ?? m[2], period);
    if (!t) return false;
    start = t.min;
  });
  // Momento del día que quedó suelto ("el lunes a la tarde").
  scan(/\b(?:a|por|de)\s+la\s+(manana|tarde|noche)\b/, () => {}, false);
  // Duración: "por 2 horas", "durante una hora y media", "45 minutos".
  scan(/\b(?:por|durante)\s+(\d+(?:[.,]5)?|una|un|media|dos|tres|cuatro)\s+(horas?|hs|minutos|min)(\s+y\s+media)?\b|\b(?:una\s+)?hora\s+y\s+media\b/, (m) => {
    if (!m[1]) {
      duration = 90;
      return;
    }
    const n = num(m[1].replace(',', '.')) || Number(m[1].replace(',', '.'));
    if (!n) return false;
    duration = m[2].startsWith('h') ? Math.round(n * 60) + (m[3] ? 30 : 0) : Math.round(n);
  });

  // Integrantes: "Magnolia tiene…", "con Julieta". "Cumpleaños de Magnolia" asigna pero deja el nombre en el título.
  const memberIds: number[] = [];
  for (const mem of ctx.members) {
    const name = fold(mem.name).trim();
    if (!name) continue;
    const re = new RegExp(`(?:\\b(de|del|con|para|y)\\s+)?\\b${escapeRe(name)}\\b`);
    const m = re.exec(f);
    if (!m) continue;
    memberIds.push(mem.id);
    if (m[1] === 'de' || m[1] === 'del') continue;
    if (free(m.index, m.index + m[0].length)) take(m.index, m.index + m[0].length);
  }
  if (!memberIds.length) {
    const fam = ctx.members.find((x) => /familia/.test(fold(x.name)));
    if (fam && /\b(todos|toda\s+la\s+familia|en\s+familia|familiar)\b/.test(f)) memberIds.push(fam.id);
  }

  // Lo que queda es el título (y quizás un lugar).
  let rest = '';
  for (let i = 0; i < orig.length; i++) rest += taken[i] ? ' ' : orig[i];
  rest = rest.replace(/\s+/g, ' ').trim();
  let location = '';
  const loc = /\s(?:en|En)\s+((?:lo\s+de|la\s+casa\s+de|casa\s+de|el|la|los|las)\s+.+|[A-ZÁÉÍÓÚÑ].+)$/.exec(' ' + rest);
  if (loc && loc[1].split(' ').length <= 6 && !/^(?:una?|dos|tres|\d)/i.test(loc[1])) {
    location = loc[1].replace(/[.,;!?]+$/, '').trim();
    rest = (' ' + rest).slice(0, loc.index).trim();
  }
  const title = cleanTitle(rest);

  // Completar fecha y horas.
  const found = { date: date !== null || weekdayHint !== null, time: start !== null, member: memberIds.length > 0 };
  if (!date && weekdayHint !== null) date = nextWeekday(weekdayHint, true);
  if (!date) {
    date = today;
    // Sin fecha y con una hora que ya pasó hoy: probablemente es mañana.
    if (start !== null && start < ctx.nowMin - 30 && recurrence === 'none') date = addDays(today, 1);
  }
  if (recurrence === 'weekdays' && weekdayMon(date) >= 5) date = nextWeekday(0, true);
  const allDay = start === null;
  let startTime: string | undefined;
  let endTime: string | undefined;
  let finalEnd = endDate ?? date;
  if (!allDay) {
    const s = start as number;
    let e = end ?? s + (duration ?? 60);
    startTime = hhmm(s);
    if (e <= s && end !== null) finalEnd = addDays(date, 1);
    if (e >= 24 * 60) {
      e = 24 * 60 - 5;
    }
    endTime = hhmm(e);
  }
  return {
    title,
    date,
    endDate: finalEnd,
    allDay,
    startTime,
    endTime,
    memberIds,
    location,
    description: '',
    recurrence,
    reminder,
    found,
    notes,
  };
}

/** Día y mes (0-11) a fecha: si no hay año, la próxima vez que ocurra (hoy incluido). */
function resolveDayMonth(day: number, month: number | null, year: number | null, today: string): string | null {
  const ty = Number(today.slice(0, 4));
  const tm = Number(today.slice(5, 7)) - 1;
  const valid = (y: number, m: number) => day >= 1 && m >= 0 && m <= 11 && day <= new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  if (month === null) {
    for (let i = 0; i < 3; i++) {
      const y = ty + Math.floor((tm + i) / 12);
      const m = (tm + i) % 12;
      const ds = `${y}-${pad(m + 1)}-${pad(day)}`;
      if (valid(y, m) && ds >= today) return ds;
    }
    return null;
  }
  if (year !== null) return valid(year, month) ? `${year}-${pad(month + 1)}-${pad(day)}` : null;
  for (const y of [ty, ty + 1]) {
    const ds = `${y}-${pad(month + 1)}-${pad(day)}`;
    if (valid(y, month) && ds >= today) return ds;
  }
  return null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LEAD = /^(?:(?:che|bueno|ok|por\s+favor|porfa|recorda(?:me|nos)?\s+que|recorda(?:me|nos)?|agenda(?:r|me|nos)?|agendá(?:me|nos)?|anota(?:r|me)?|anotá(?:me)?|agrega(?:r)?|agregá|pone(?:r)?|poné|crea(?:r)?|creá|hay\s+que|que|y|el|la|los|las|a|al|de|del|para|con|en|un|una|nueva?|evento|turno\s+de|turno\s+con|tengo|tiene|tienen|tenemos|hay|va|van|vamos|voy|a)\b[\s,:]*)+/i;
const TRAIL = /(?:[\s,.;:!?-]+(?:y|el|la|los|las|a|al|de|del|para|con|en|que|tiene|tienen|tenemos|tengo|hay))+[\s,.;:!?-]*$|[\s,.;:!?-]+$/i;

function cleanTitle(s: string) {
  let t = s.replace(/\s+/g, ' ').trim();
  // Verbos de relleno en el medio ("Magnolia tiene pediatra" → "pediatra").
  t = t.replace(/(^|\s)(?:tiene|tienen|tenemos|tengo|hay|va\s+a|van\s+a|vamos\s+a|voy\s+a)(?=\s)/gi, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) {
    t = t.replace(LEAD, '').replace(TRAIL, '').trim();
  }
  t = t.replace(/^turno\s+(?:con|de|en)\s+/i, 'Turno ');
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}
