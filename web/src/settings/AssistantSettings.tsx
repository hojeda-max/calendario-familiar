// Configuración de la etapa 4: rutinas y estrellas, IA y automatizaciones.
import { useState } from 'react';
import { Check } from 'lucide-react';
import { api } from '../lib/api';
import { toast, updateBootLocal, useStore } from '../lib/store';
import type { AutomationSettings, Settings, StarSettings } from '../lib/types';
import { Avatar, Button, inputCls, Toggle } from '../components/ui';
import { DAY_NAMES } from '../lib/routines';

const Card = ({ children }: { children: React.ReactNode }) => <div className="rounded-2xl border border-line bg-surface-2 p-4">{children}</div>;
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2">
      <div className="min-w-[12rem] flex-1">
        <div className="text-lg font-semibold">{label}</div>
        {hint && <div className="text-sm text-ink-3">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}
const timeCls = `${inputCls} !w-36 !min-h-12`;

const AI_TEXT: Record<string, string> = {
  ok: 'Activada con Claude Haiku: lee capturas, fotos de invitaciones y textos largos, y propone comidas. Cada consulta cuesta fracciones de centavo de dólar.',
  none: 'No activada (falta la variable ANTHROPIC_API_KEY en Railway). Las frases se siguen interpretando gratis en cada dispositivo.',
  invalid: 'La clave cargada en Railway no es válida. Creá una nueva en console.anthropic.com → API Keys y reemplazala en la variable ANTHROPIC_API_KEY.',
  unchecked: 'Configurada; se verifica al arrancar el servidor.',
  error: 'Configurada, pero no se pudo verificar al arrancar (sin conexión con el servicio). Se vuelve a intentar al usarla.',
};

const AUDIO_TEXT: Record<string, string> = {
  ok: 'Activados con OpenAI: en "Agendar con una frase" se puede elegir un audio, y en Android compartir una nota de voz de WhatsApp a la app. Cuesta ~0,003 USD por minuto de audio, con un tope de 100 audios por día.',
  unchecked: 'Configurados; se verifican al arrancar el servidor.',
  invalid: 'La clave de OpenAI no es válida. Creá una nueva en platform.openai.com → API keys y reemplazala en la variable OPENAI_API_KEY de Railway.',
  error: 'Configurados, pero no se pudo verificar la clave al arrancar (sin conexión con el servicio).',
  none: 'No activados (falta la variable OPENAI_API_KEY en Railway). El dictado en vivo sigue funcionando gratis.',
};

export function AssistantSettings() {
  const boot = useStore((s) => s.boot)!;
  const demo = useStore((s) => s.demo);
  const [st, setSt] = useState<StarSettings>(boot.settings.stars);
  const [a, setA] = useState<AutomationSettings>(boot.settings.automations);
  const [busy, setBusy] = useState(false);
  const up = (p: Partial<AutomationSettings>) => setA((x) => ({ ...x, ...p }));
  const save = async () => {
    if (demo) return toast('En el modo demostración la configuración no se guarda');
    setBusy(true);
    try {
      const saved = await api<Settings>('/api/settings', { method: 'PUT', body: { ...boot.settings, stars: st, automations: a } });
      updateBootLocal({ settings: saved });
      toast('Configuración guardada', 'ok');
    } catch (e) {
      toast((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-2xl space-y-5">
      <h2 className="text-2xl font-extrabold">Rutinas y asistente</h2>

      <Card>
        <div className="mb-1 text-lg font-bold">Rutinas y estrellas</div>
        <Row label="Leer los pasos en voz alta" hint="Para quien todavía no lee: al tocar un paso, la tablet dice qué es y la felicita.">
          <Toggle checked={st.speak} onChange={(v) => setSt({ ...st, speak: v })} label="Leer en voz alta" />
        </Row>
        <div className="mt-2 text-base font-bold text-ink-2">Objetivo semanal de estrellas</div>
        <p className="mb-1 text-sm text-ink-3">Al llegar, se suma un premio extra. 0 = sin objetivo.</p>
        {boot.members.map((m) => (
          <Row key={m.id} label={m.name}>
            <Avatar member={m} size={32} />
            <input
              type="number"
              min={0}
              max={1000}
              inputMode="numeric"
              className={`${inputCls} !w-28 !min-h-12 text-center`}
              value={st.weeklyGoals[String(m.id)] ?? 0}
              aria-label={`Objetivo semanal de ${m.name}`}
              onChange={(e) => setSt({ ...st, weeklyGoals: { ...st.weeklyGoals, [String(m.id)]: Math.max(0, Math.min(1000, Number(e.target.value) || 0)) } })}
            />
            <span className="text-lg">⭐</span>
          </Row>
        ))}
        <Row label="Premio por cumplir el objetivo">
          <input type="number" min={0} max={100} className={`${inputCls} !w-28 !min-h-12 text-center`} value={st.goalBonus} aria-label="Premio por objetivo" onChange={(e) => setSt({ ...st, goalBonus: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} />
          <span className="text-lg">⭐</span>
        </Row>
      </Card>

      <Card>
        <div className="mb-1 text-lg font-bold">Inteligencia artificial</div>
        <p className={boot.aiStatus === 'invalid' ? 'font-bold text-danger' : 'text-ink-2'}>{AI_TEXT[boot.aiStatus ?? 'none']}</p>
        <div className="mb-1 mt-3 text-lg font-bold">Audios de voz</div>
        <p className={boot.transcribeStatus === 'invalid' ? 'font-bold text-danger' : 'text-ink-2'}>{AUDIO_TEXT[boot.transcribeStatus ?? 'none']}</p>
      </Card>

      <Card>
        <div className="mb-1 text-lg font-bold">Automatizaciones</div>
        <p className="mb-2 text-sm text-ink-3">Todas son gratuitas. Las de la tablet funcionan en los dispositivos vinculados con código.</p>
        <Row label="Abrir la rutina en la tablet" hint="A la hora indicada, si la rutina no está completa, la tablet la muestra y la anuncia.">
          <Toggle checked={a.routinePrompt} onChange={(v) => up({ routinePrompt: v })} label="Abrir la rutina" />
        </Row>
        {a.routinePrompt && (
          <Row label="Mañana y noche">
            <input type="time" className={timeCls} value={a.morningTime} aria-label="Rutina de la mañana" onChange={(e) => e.target.value && up({ morningTime: e.target.value })} />
            <input type="time" className={timeCls} value={a.nightTime} aria-label="Rutina de la noche" onChange={(e) => e.target.value && up({ nightTime: e.target.value })} />
          </Row>
        )}
        <Row label="Resumen del día en la tablet" hint="Eventos, clima, comidas, tareas y cumpleaños cercanos.">
          <Toggle checked={a.dailySummary} onChange={(v) => up({ dailySummary: v })} label="Resumen del día" />
        </Row>
        {a.dailySummary && (
          <Row label="Hora y voz">
            <input type="time" className={timeCls} value={a.summaryTime} aria-label="Hora del resumen" onChange={(e) => e.target.value && up({ summaryTime: e.target.value })} />
            <span className="text-base">Leerlo en voz alta</span>
            <Toggle checked={a.summarySpeak} onChange={(v) => up({ summarySpeak: v })} label="Leer el resumen" />
          </Row>
        )}
        <Row label="Lista del súper desde el menú" hint="Agrega a la lista los ingredientes de las comidas frecuentes planificadas para la semana siguiente.">
          <Toggle checked={a.shoppingFromMenu} onChange={(v) => up({ shoppingFromMenu: v })} label="Lista desde el menú" />
        </Row>
        {a.shoppingFromMenu && (
          <Row label="Cuándo">
            <select className={`${inputCls} !w-40 !min-h-12`} value={a.shoppingDay} aria-label="Día" onChange={(e) => up({ shoppingDay: Number(e.target.value) })}>
              {DAY_NAMES.map((d, i) => (
                <option key={d} value={i + 1}>{d[0].toUpperCase() + d.slice(1)}</option>
              ))}
            </select>
            <input type="time" className={timeCls} value={a.shoppingTime} aria-label="Hora" onChange={(e) => e.target.value && up({ shoppingTime: e.target.value })} />
          </Row>
        )}
        <Row label="Tarea de regalo antes de cada cumpleaños" hint="Usa los cumpleaños cargados en Fechas.">
          <Toggle checked={a.birthdayTasks} onChange={(v) => up({ birthdayTasks: v })} label="Tarea de regalo" />
        </Row>
        {a.birthdayTasks && (
          <Row label="Días antes">
            <input type="number" min={1} max={30} className={`${inputCls} !w-28 !min-h-12 text-center`} value={a.birthdayDays} aria-label="Días antes" onChange={(e) => up({ birthdayDays: Math.max(1, Math.min(30, Number(e.target.value) || 7)) })} />
          </Row>
        )}
        <Row label="Avisar superposiciones al agendar" hint="Al crear un evento con una frase, avisa si la persona ya tiene algo a esa hora.">
          <Toggle checked={a.overlapWarning} onChange={(v) => up({ overlapWarning: v })} label="Avisar superposiciones" />
        </Row>
      </Card>

      <Button kind="primary" onClick={save} disabled={busy}>
        <Check size={20} /> Guardar cambios
      </Button>
    </div>
  );
}
