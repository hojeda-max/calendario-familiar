import { NAV } from '../components/Shell';

const TEXT: Record<string, string> = {
  '/tareas': 'Tareas del hogar con responsables, fechas, prioridades y repetición.',
  '/compras': 'Lista de supermercado compartida, con categorías y productos habituales.',
  '/menu': 'Menú semanal con desayuno, almuerzo, merienda y cena, y comidas frecuentes.',
  '/rutinas': 'Rutinas visuales para Magnolia, con estrellas y celebraciones.',
  '/fotos': 'Marco de fotos familiar que se activa solo cuando nadie usa la pantalla.',
};
const STAGE: Record<string, number> = { '/tareas': 2, '/compras': 2, '/menu': 2, '/fotos': 3, '/rutinas': 4 };

export function ComingSoon({ path }: { path: string }) {
  const item = NAV.find((n) => n.path === path);
  const Icon = item?.Icon;
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="max-w-md rounded-[2rem] bg-surface p-10 text-center shadow-soft">
        {Icon && <Icon size={72} strokeWidth={1.5} className="mx-auto text-accent" />}
        <h1 className="mt-4 text-3xl font-extrabold">{item?.label}</h1>
        <p className="mt-3 text-xl text-ink-2">{TEXT[path]}</p>
        <p className="mt-6 inline-block rounded-full bg-accent-soft px-4 py-2 font-bold text-accent">Próximamente · Etapa {STAGE[path]}</p>
      </div>
    </div>
  );
}
