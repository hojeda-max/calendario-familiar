import { useEffect } from 'react';
import { usePath } from './lib/router';
import { useStore } from './lib/store';
import { usePrefs } from './lib/prefs';
import { useMinute } from './lib/hooks';
import { Shell } from './components/Shell';
import { Toasts } from './components/ui';
import { CalendarScreen } from './calendar/CalendarScreen';
import { SettingsScreen } from './settings/SettingsScreen';
import { Login } from './screens/Login';
import { ComingSoon } from './screens/ComingSoon';
import { TasksScreen } from './screens/TasksScreen';
import { ShoppingScreen } from './screens/ShoppingScreen';
import { MealsScreen } from './screens/MealsScreen';
import { SpecialScreen } from './screens/SpecialScreen';
import { PhotosScreen } from './screens/PhotosScreen';
import { RoutinesScreen } from './screens/RoutinesScreen';
import { AssistantScreen } from './screens/AssistantScreen';
import { Automations } from './components/Automations';
import { DisplayLayer } from './components/Ambient';
import { isNightAt } from './lib/display';
import { LockScreen } from './components/LockScreen';

/** Aplica el tema (claro/oscuro) y el tamaño de texto de este dispositivo. */
function useTheme() {
  const prefs = usePrefs();
  const settings = useStore((s) => s.boot?.settings);
  const now = useMinute();
  useEffect(() => {
    let dark = false;
    if (prefs.theme === 'dark') dark = true;
    else if (prefs.theme === 'system') dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    else if (prefs.theme === 'auto' && settings) dark = isNightAt(now, settings, prefs);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#161412' : '#f6f1ea');
    document.documentElement.style.setProperty('--text-scale', String(prefs.textScale));
  }, [prefs, settings, now]);
}

export default function App() {
  const status = useStore((s) => s.status);
  const path = usePath();
  useTheme();

  if (status === 'loading') return <div className="h-full bg-bg" />;
  if (status === 'anon') {
    return (
      <>
        <Login />
        <Toasts />
      </>
    );
  }
  let content;
  if (path === '/') content = <CalendarScreen home />;
  else if (path.startsWith('/calendario')) content = <CalendarScreen />;
  else if (path.startsWith('/configuracion')) content = <SettingsScreen />;
  else if (path.startsWith('/tareas')) content = <TasksScreen />;
  else if (path.startsWith('/compras')) content = <ShoppingScreen />;
  else if (path.startsWith('/menu')) content = <MealsScreen />;
  else if (path.startsWith('/fechas')) content = <SpecialScreen />;
  else if (path.startsWith('/fotos')) content = <PhotosScreen />;
  else if (path.startsWith('/rutinas')) content = <RoutinesScreen />;
  else if (path.startsWith('/asistente')) content = <AssistantScreen />;
  else content = <ComingSoon path={path} />;
  return (
    <>
      <Shell>{content}</Shell>
      <DisplayLayer />
      <Automations />
      <Toasts />
      <LockScreen />
    </>
  );
}
