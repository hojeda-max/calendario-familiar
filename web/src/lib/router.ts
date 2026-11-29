import { useSyncExternalStore } from 'react';

const ls = new Set<() => void>();
window.addEventListener('popstate', () => ls.forEach((l) => l()));

// En la vista previa (archivo único, sin servidor) la ruta vive en memoria.
const PREVIEW = import.meta.env.VITE_PREVIEW === '1';
let memPath = '/';

export function navigate(path: string, replace = false) {
  if (PREVIEW) {
    memPath = path.split('?')[0];
    ls.forEach((l) => l());
    return;
  }
  if (path === location.pathname + location.search) return;
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  ls.forEach((l) => l());
}
export function usePath() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => (PREVIEW ? memPath : location.pathname),
  );
}
