import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { init, startDemo } from './lib/store';
import { setupPWA } from './lib/pwa';
import { setupDisplay } from './lib/display';
import { setupPushNavigation } from './lib/push';
import { setupLock } from './lib/lock';

// App instalada en iPhone/iPad (Agregar a inicio): ver la regla [data-ios-app] en index.css.
if ((navigator as Navigator & { standalone?: boolean }).standalone === true) document.documentElement.dataset.iosApp = '1';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
setupDisplay();
setupLock();
if (import.meta.env.VITE_PREVIEW === '1') {
  // Vista previa del diseño: solo modo demostración, sin servidor ni service worker.
  startDemo();
} else {
  init();
  setupPWA();
  setupPushNavigation();
}

// Recarga preventiva diaria de madrugada (4 a 5 h) para la tablet que queda siempre encendida:
// libera memoria acumulada después de días abierta. Solo si nadie está usando un formulario.
const bootedAt = Date.now();
setInterval(() => {
  const h = new Date().getHours();
  if (h === 4 && Date.now() - bootedAt > 6 * 3600_000 && !document.querySelector('[role=dialog]') && navigator.onLine) location.reload();
}, 5 * 60_000);
