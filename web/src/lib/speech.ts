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

/**
 * Dictado en español. Llama a `onText` con el texto parcial y final; devuelve una función para detenerlo.
 * Con `keepGoing` (listas), sigue escuchando entre pausas hasta que se toque ■ (máximo 3 minutos):
 * el reconocimiento del navegador corta solo tras un silencio, así que se vuelve a arrancar y se suma el texto.
 */
export function dictate(onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void, opts: { keepGoing?: boolean } = {}) {
  if (!opts.keepGoing) return dictateOnce(onText, onEnd);
  let said = '';
  let current = '';
  let stopped = false;
  let empty = 0; // rondas seguidas sin texto (algunos navegadores cortan enseguida: no se reintenta para siempre)
  let stopFn: () => void = () => {};
  const until = Date.now() + 180_000;
  const join = (a: string, b: string) => (a && b ? `${a}, ${b}` : a || b);
  const round = () => {
    current = '';
    stopFn = dictateOnce(
      (t) => {
        current = t;
        onText(join(said, t), false);
      },
      (err) => {
        empty = current.trim() ? 0 : empty + 1;
        said = join(said, current);
        current = '';
        if (!stopped && !err && empty < 3 && Date.now() < until) return round();
        onText(said, true);
        // "No se escuchó nada" después de haber dictado algo es solo la pausa final.
        onEnd(stopped || (err === 'No se escuchó nada' && said) ? undefined : err);
      },
    );
  };
  round();
  return () => {
    stopped = true;
    stopFn();
  };
}

function dictateOnce(onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void) {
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

// ---------- Grabar un audio (para pasarlo a texto en el servidor) ----------
// Se usa cuando el navegador no tiene dictado propio (por ejemplo, el WebView de Fully Kiosk).
export const canRecord = () => typeof window !== 'undefined' && 'MediaRecorder' in window && Boolean(navigator.mediaDevices?.getUserMedia);

/** Empieza a grabar. Devuelve `stop`, que termina y entrega el audio. Corta solo a los 3 minutos. */
export async function startRecording(onAutoStop: (audio: Blob) => void): Promise<{ stop: () => Promise<Blob>; cancel: () => void }> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error('No hay permiso para usar el micrófono');
  }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  let resolveStop: (b: Blob) => void = () => {};
  const done = new Promise<Blob>((r) => (resolveStop = r));
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    resolveStop(new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' }));
  };
  rec.start(1000);
  const timer = setTimeout(() => {
    if (rec.state !== 'inactive') {
      rec.stop();
      done.then(onAutoStop);
    }
  }, 180_000);
  return {
    stop: () => {
      clearTimeout(timer);
      if (rec.state !== 'inactive') rec.stop();
      return done;
    },
    cancel: () => {
      clearTimeout(timer);
      rec.onstop = () => stream.getTracks().forEach((t) => t.stop());
      if (rec.state !== 'inactive') rec.stop();
    },
  };
}
