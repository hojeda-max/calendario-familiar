// Registro del service worker con actualización controlada:
// la nueva versión se descarga en segundo plano y se aplica cuando la persona toca
// "Actualizar", o sola de madrugada / tras un rato sin uso (para la tablet fija).
import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';

let updateReady = false;
let doUpdate: ((reload?: boolean) => Promise<void>) | null = null;
const ls = new Set<() => void>();
let lastInteraction = Date.now();
['pointerdown', 'keydown'].forEach((e) => window.addEventListener(e, () => (lastInteraction = Date.now()), { passive: true }));

export function setupPWA() {
  if (!('serviceWorker' in navigator)) return;
  doUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateReady = true;
      ls.forEach((l) => l());
    },
    onRegisteredSW(_url, reg) {
      // Buscar versiones nuevas cada hora.
      if (reg) setInterval(() => reg.update().catch(() => {}), 60 * 60_000);
    },
  });
  // Aplicación automática si hay una versión nueva y nadie usa la pantalla hace 10 minutos.
  setInterval(() => {
    if (updateReady && Date.now() - lastInteraction > 10 * 60_000 && !document.querySelector('[role=dialog]')) applyUpdate();
  }, 60_000);
}

export function applyUpdate() {
  doUpdate?.(true);
}

export function useUpdateAvailable() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => updateReady,
  );
}
