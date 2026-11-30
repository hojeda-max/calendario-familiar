// Voz compartida por "Agendar con una frase" y las listas dictadas (compras, tareas):
// dictado en vivo con el reconocimiento del navegador (gratis), grabación con el micrófono cuando el navegador
// no tiene dictado (Fully Kiosk) y notas de voz elegidas como archivo; estos dos se pasan a texto en el servidor.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AudioLines, Mic, MicOff, Square } from 'lucide-react';
import { toast, useStore } from '../lib/store';
import { transcribeAudio } from '../lib/assistant';
import { canDictate, canRecord, dictate, startRecording } from '../lib/speech';
import { Button } from './ui';

export const isAudio = (f: File) => f.type.startsWith('audio/') || /\.(opus|ogg|oga|m4a|mp3|wav|aac|webm|amr)$/i.test(f.name);

export function useVoice(opts: {
  /** Texto del dictado en vivo (parcial y final). */
  onText: (text: string) => void;
  /** Texto de un audio ya pasado a texto (grabado o elegido). */
  onHeard: (text: string) => void | Promise<void>;
  /** Antes de empezar a escuchar o a pasar un audio a texto. */
  onStart?: () => void;
  /** Seguir escuchando entre pausas (listas). */
  keepGoing?: boolean;
  /** Pista para pasar el audio a texto. */
  para?: 'compras' | 'tareas';
}) {
  const boot = useStore((s) => s.boot)!;
  const online = useStore((s) => s.online);
  const demo = useStore((s) => s.demo);
  const cb = useRef(opts);
  useLayoutEffect(() => {
    cb.current = opts;
  });
  const audioOn = Boolean(boot.transcribe) && !demo;
  // Sin dictado del navegador (p. ej., Fully Kiosk), el micrófono graba y el servidor lo pasa a texto.
  const micMode: 'dictate' | 'record' | null = canDictate() ? 'dictate' : audioOn && canRecord() ? 'record' : null;
  const [listening, setListening] = useState(false);
  const [recording, setRecording] = useState(false);
  const [hearing, setHearing] = useState(false); // pasando un audio a texto
  const stopRef = useRef<(() => void) | null>(null);
  const recRef = useRef<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null);
  const alive = useRef(true); // la hoja sigue abierta (el permiso del micrófono puede llegar después de cerrarla)
  const starting = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopRef.current?.();
      recRef.current?.cancel();
      recRef.current = null;
    };
  }, []);

  /** Audio → texto (servidor). */
  const hearAudio = async (audio: Blob) => {
    if (!online) return toast('Los audios necesitan conexión a Internet', 'error');
    cb.current.onStart?.();
    setHearing(true);
    try {
      const said = await transcribeAudio(audio, cb.current.para);
      if (!alive.current) return;
      await cb.current.onHeard(said);
    } catch (e) {
      if (alive.current) toast((e as Error).message, 'error');
    } finally {
      if (alive.current) setHearing(false);
    }
  };

  const recordMic = async () => {
    if (recRef.current) {
      const r = recRef.current;
      recRef.current = null;
      setRecording(false);
      hearAudio(await r.stop());
      return;
    }
    if (starting.current) return;
    starting.current = true;
    try {
      const r = await startRecording((audio) => {
        recRef.current = null;
        if (!alive.current) return;
        setRecording(false);
        hearAudio(audio);
      });
      // Si se cerró mientras se pedía el permiso, se suelta el micrófono sin mandar nada.
      if (!alive.current) return r.cancel();
      recRef.current = r;
      setRecording(true);
    } catch (e) {
      if (alive.current) toast((e as Error).message, 'error');
    } finally {
      starting.current = false;
    }
  };

  const mic = () => {
    if (micMode === 'record') return recordMic();
    if (listening) {
      stopRef.current?.();
      return;
    }
    cb.current.onStart?.();
    setListening(true);
    stopRef.current = dictate(
      (t) => cb.current.onText(t),
      (err) => {
        stopRef.current = null;
        if (!alive.current) return;
        setListening(false);
        if (err) toast(err, 'error');
      },
      { keepGoing: cb.current.keepGoing },
    );
  };

  return { micMode, audioOn, listening, recording, hearing, active: listening || recording || hearing, mic, hearAudio };
}

export type Voice = ReturnType<typeof useVoice>;

/** Botón redondo del micrófono (dictar / dejar de escuchar / terminar de grabar). */
export function MicButton({ v, className = '', label = 'Dictar' }: { v: Voice; className?: string; label?: string }) {
  if (!v.micMode) return null;
  const on = v.listening || v.recording;
  const text = v.recording ? 'Terminar de grabar' : v.listening ? 'Dejar de escuchar' : label;
  return (
    <button
      type="button"
      onClick={v.mic}
      disabled={v.hearing}
      className={`grid h-12 w-12 place-items-center rounded-full ${on ? 'animate-pulse bg-danger text-white' : 'bg-accent-soft text-accent'} ${className}`}
      aria-label={text}
      title={text}
    >
      {v.recording ? <Square size={22} fill="currentColor" /> : v.listening ? <MicOff size={24} /> : <Mic size={24} />}
    </button>
  );
}

/** "Desde un audio": elegir una nota de voz (por ejemplo, de WhatsApp guardada en Archivos). */
export function AudioButton({ v, disabled }: { v: Voice; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  if (!v.audioOn) return null;
  return (
    <>
      <Button onClick={() => ref.current?.click()} disabled={disabled || v.hearing || v.recording}>
        <AudioLines size={20} /> Desde un audio
      </Button>
      <input
        ref={ref}
        type="file"
        accept="audio/*,.opus,.ogg,.oga,.m4a,.mp3,.wav,.aac,.webm"
        className="hidden"
        aria-label="Elegir un audio"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) v.hearAudio(f);
        }}
      />
    </>
  );
}
