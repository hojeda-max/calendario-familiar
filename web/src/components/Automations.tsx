// Automatizaciones que corren en la tablet del hogar (dispositivos vinculados con código):
// - A la hora de la rutina de la mañana o de la noche, si no está completa, se abre Rutinas (y se anuncia).
// - A la hora del resumen, se muestra el resumen del día (y opcionalmente se lee en voz alta).
// Las del servidor (lista del súper desde el menú, regalos de cumpleaños) están en server/src/automations.ts.
import { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { useMinute } from '../lib/hooks';
import { navigate } from '../lib/router';
import { wake } from '../lib/display';
import { getLock, useLock } from '../lib/lock';
import { localDate, localTime } from '../lib/time';
import { progressOf, routineOnDay } from '../lib/routines';
import { canSpeak, speak } from '../lib/speech';
import { useRoutines } from '../screens/RoutinesScreen';
import { useDaySummary } from '../screens/AssistantScreen';
import { Button, Sheet } from './ui';

const FIRED_KEY = 'automations-fired';
function firedToday(key: string, day: string) {
  try {
    const m = JSON.parse(localStorage.getItem(FIRED_KEY) ?? '{}') as Record<string, string>;
    if (m[key] === day) return true;
    m[key] = day;
    localStorage.setItem(FIRED_KEY, JSON.stringify(m));
  } catch {
    /* sin almacenamiento: puede repetirse, no es grave */
  }
  return false;
}

/** ¿Llegó la hora? (con 10 minutos de margen por si la tablet estaba ocupada o recién encendida). */
const due = (now: string, at: string) => now >= at && now < addMin(at, 10);
const addMin = (hm: string, n: number) => {
  const [h, m] = hm.split(':').map(Number);
  const t = Math.min(h * 60 + m + n, 24 * 60 - 1);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

export function Automations() {
  const boot = useStore((s) => s.boot);
  const demo = useStore((s) => s.demo);
  const now = useMinute();
  const isHome = boot?.principal.kind === 'device' && !demo;
  const a = boot?.settings.automations;
  const routinesOn = Boolean(isHome && a?.routinePrompt && boot?.settings.modules.routines);
  const routines = useRoutines(routinesOn);
  const [summary, setSummary] = useState(false);
  // Con la app bloqueada no se muestra ni se lee en voz alta el resumen (se muestra si la desbloquean a tiempo).
  const { locked } = useLock();

  useEffect(() => {
    if (!boot || !a || !isHome) return;
    const tz = boot.settings.timeZone;
    const day = localDate(now, tz);
    const hm = localTime(now, tz);
    if (routinesOn && routines) {
      for (const [period, at] of [['morning', a.morningTime], ['night', a.nightTime]] as const) {
        if (!due(hm, at)) continue;
        const pending = routines.routines.filter((r) => r.period === period && routineOnDay(r, day) && !progressOf(routines, r, day).complete);
        if (!pending.length || firedToday(`routine-${period}`, day)) continue;
        const who = boot.members.find((m) => m.id === pending[0].member_id);
        wake();
        navigate(who ? `/rutinas?integrante=${who.id}` : '/rutinas');
        if (boot.settings.stars.speak && canSpeak()) speak(`¡Hora de la ${pending[0].title.toLowerCase()}${who ? `, ${who.name}` : ''}!`);
      }
    }
    if (!locked && a.dailySummary && boot.settings.modules.assistant && due(hm, a.summaryTime) && !firedToday('summary', day)) {
      wake();
      setSummary(true);
    }
  }, [now, Boolean(routines), a, isHome, locked]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!summary) return;
    const t = setTimeout(() => setSummary(false), 15 * 60_000);
    return () => clearTimeout(t);
  }, [summary]);

  if (!summary || !boot) return null;
  return <SummarySheet speakIt={boot.settings.automations.summarySpeak} onClose={() => setSummary(false)} />;
}

function SummarySheet({ speakIt, onClose }: { speakIt: boolean; onClose: () => void }) {
  const boot = useStore((s) => s.boot)!;
  const day = localDate(new Date(), boot.settings.timeZone);
  const s = useDaySummary(day);
  useEffect(() => {
    if (speakIt && canSpeak()) {
      const t = setTimeout(() => !getLock().locked && speak(`Buen día. ${s.title}. ${s.speech}`), 1200);
      return () => clearTimeout(t);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Sheet
      open
      onClose={onClose}
      wide
      title={`☀️ ${s.title}`}
      footer={
        <>
          {canSpeak() && (
            <Button kind="ghost" onClick={() => speak(`${s.title}. ${s.speech}`)}>
              <Volume2 size={20} /> Escuchar
            </Button>
          )}
          <Button kind="primary" onClick={onClose}>¡Gracias!</Button>
        </>
      }
    >
      <ul className="space-y-2">
        {s.lines.map((l, i) => (
          <li key={i} className={`flex items-start gap-3 text-2xl ${l.tone === 'warn' ? 'font-bold text-danger' : ''}`}>
            <span className="w-9 shrink-0 text-center" aria-hidden>{l.icon}</span>
            <span>{l.text}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
