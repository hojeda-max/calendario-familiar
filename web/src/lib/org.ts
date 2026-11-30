// Datos de la etapa 2 (tareas, compras, menú, fechas): caché en memoria + IndexedDB para verlos sin
// conexión, y recarga automática cuando otro dispositivo cambia algo (orgVersion en /api/status).
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { idbGet, idbSet } from './idb';
import { apiMutate, getState, newClientId, useStore } from './store';
import { demoOrg } from './demoOrg';

const cache = new Map<string, unknown>();
const fetchedAt = new Map<string, string>(); // versión con la que se leyó cada recurso
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const inflight = new Map<string, Promise<void>>();

export function setOrgData<T>(key: string, data: T) {
  cache.set(key, data);
  emit();
  if (!getState().demo) idbSet('org:' + key, data);
}
export function getOrgData<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}
/** Aplica un cambio local (optimista) a un recurso en caché. */
export function patchOrg<T>(key: string, fn: (d: T) => T) {
  const cur = cache.get(key) as T | undefined;
  if (cur !== undefined) setOrgData(key, fn(cur));
}

async function load(key: string, path: string, version: string) {
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const data = await api(path);
      // Si quedaron cambios sin enviar, no se pisan con lo del servidor (se releerá al enviarlos).
      if (getState().outbox.some((o) => o.type === 'api')) return;
      fetchedAt.set(key, version);
      setOrgData(key, data);
    } catch {
      /* sin conexión: seguimos mostrando la caché */
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/** Lee un recurso (`key` identifica la caché, `path` la URL). Se refresca solo. */
/** `extra` fuerza una relectura cuando cambia (por ejemplo, el día). */
export function useOrg<T>(key: string, path: string, enabled = true, extra = ''): T | undefined {
  const demo = useStore((s) => s.demo);
  // Las fechas especiales incluyen feriados que vienen de Google: también se releen cuando cambian los calendarios.
  const orgVersion = useStore((s) => s.orgVersion);
  const calVersion = useStore((s) => (key === 'special' ? (s.boot?.version ?? 0) : 0));
  // Las fotos tienen su propio contador (subir una foto no hace releer las tareas).
  const photoVersion = useStore((s) => (key === 'photos' ? s.photoVersion : 0));
  const version = key === 'photos' ? `p${photoVersion}` : `${orgVersion}:${calVersion}${extra ? ':' + extra : ''}`;
  const data = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => cache.get(key) as T | undefined,
  );
  useEffect(() => {
    if (!enabled) return;
    if (demo) {
      if (!cache.has(key)) setOrgData(key, demoOrg(key));
      return;
    }
    let alive = true;
    if (!cache.has(key)) {
      idbGet<T>('org:' + key).then((d) => {
        if (alive && d !== undefined && !cache.has(key)) setOrgData(key, d);
      });
    }
    if (fetchedAt.get(key) !== version || !cache.has(key)) load(key, path, version);
    return () => {
      alive = false;
    };
  }, [key, path, version, demo, enabled]);
  return data;
}

/** Id para elementos nuevos (se genera en el dispositivo para poder crear sin conexión). */
export const uid = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : newClientId());

/** Cambio con actualización optimista sobre el recurso `key`. */
export function orgChange<T>(key: string, method: string, path: string, body: unknown, label: string, fn: (d: T) => T) {
  return apiMutate(method, path, body, label, () => patchOrg<T>(key, fn));
}
