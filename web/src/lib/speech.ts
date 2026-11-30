// Voz del navegador, gratis y sin servicios externos: leer en voz alta (rutinas para quien todavía no
// lee, resumen del día) y dictado (crear eventos hablando). Todo es opcional: si el navegador no lo
// soporta (por ejemplo el WebView de Fully Kiosk no tiene dictado), los botones no se muestran.

let voice: SpeechSynthesisVoice | null | undefined;
function pickVoice() {
  if (voice !== undefined || typeof speechSynthesis === 'undefined') return voice ?? null;
  const vs = speechSynthesis.getVoices();
  if (!vs.length) return null;
  voice = vs.find((v) => /es[-_]AR/i.test(v.lang)) ?? vs.find((v) => /es[-_](419|US|MX|UY|CL|CO)/i.test(v.lang)) ?? vs.find((v) => /^es/i.test(v.lang)) ?? null;
  return voice;
}
if (typeof speechSynthesis !== 'undefined') {
  speechSynthesis.addEventListener?.('voiceschanged', () => {
    voice = undefined;
    pickVoice();
  });
}

export const canSpeak = () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';

/** Lee un texto en voz alta (corta lo que se estuviera leyendo). */
export function speak(text: string, opts: { rate?: number; pitch?: number } = {}) {
  if (!canSpeak() || !text) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v?.lang ?? 'es-AR';
    u.rate = opts.rate ?? 0.95;
    u.pitch = opts.pitch ?? 1.05;
    speechSynthesis.speak(u);
  } catch {
    /* sin voz */
  }
}
export function stopSpeaking() {
  if (canSpeak()) speechSynthesis.cancel();
}

type Rec = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
const RecCtor = (): (new () => Rec) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
export const canDictate = () => typeof window !== 'undefined' && RecCtor() !== null;

/** Dictado en español. Llama a `onText` con el texto parcial y final; devuelve una función para detenerlo. */
export function dictate(onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void) {
  const C = RecCtor();
  if (!C) {
    onEnd('Este navegador no permite dictar');
    return () => {};
  }
  const rec = new C();
  rec.lang = 'es-AR';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  let err: string | undefined;
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    onText((finalText + interim).trim(), !interim);
  };
  rec.onerror = (e) => {
    err =
      e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'No hay permiso para usar el micrófono'
        : e.error === 'no-speech'
          ? 'No se escuchó nada'
          : e.error === 'network'
            ? 'El dictado necesita conexión a Internet'
            : e.error === 'aborted'
              ? undefined
              : 'No se pudo dictar';
  };
  rec.onend = () => onEnd(err);
  try {
    rec.start();
  } catch {
    onEnd('No se pudo usar el micrófono');
  }
  return () => {
    try {
      rec.stop();
    } catch {
      /* ya terminó */
    }
  };
}
