// Avisos al celular (Web Push). En iPhone/iPad solo funcionan con la app instalada ("Agregar a inicio")
// y desde iOS 16.4. El permiso se pide únicamente cuando la persona toca "Activar avisos".
import { api } from './api';
import { navigate } from './router';
import { isStandalone } from './kiosk';

export type PushSupport = 'ok' | 'install' | 'old-ios' | 'unsupported';

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function pushSupport(): PushSupport {
  const hasApi = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIOS()) {
    if (!isStandalone()) return 'install';
    if (!hasApi) return 'old-ios';
  }
  return hasApi ? 'ok' : 'unsupported';
}

export const permission = (): NotificationPermission | 'unsupported' => ('Notification' in window ? Notification.permission : 'unsupported');

async function registration() {
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), 10_000)),
  ]);
  if (!reg) throw new Error('La app todavía se está preparando. Probá de nuevo en unos segundos.');
  return reg;
}

function keyBytes(b64: string) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export async function currentEndpoint() {
  if (pushSupport() !== 'ok' || permission() !== 'granted') return null;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub?.endpoint ?? null;
}

/** Pide permiso (tiene que llamarse directo desde un toque) y suscribe este dispositivo. */
export async function enablePush(publicKey: string) {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    throw new Error(
      perm === 'denied'
        ? 'El permiso de avisos está bloqueado. Habilitalo en Ajustes del iPhone/iPad → Notificaciones → Calendario.'
        : 'No se dio el permiso para los avisos.',
    );
  }
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  // Si la clave del servidor cambió, la suscripción vieja no sirve.
  const key = keyBytes(publicKey);
  const old = sub?.options?.applicationServerKey;
  if (sub && old && !sameKey(new Uint8Array(old), key)) {
    await sub.unsubscribe().catch(() => {});
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('/api/notifications/subscribe', { method: 'POST', body: sub.toJSON() });
  return sub.endpoint;
}

const sameKey = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/api/notifications/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
}

/** Al abrir la app: si este dispositivo ya tenía avisos, se lo recuerda al servidor (por si cambió algo). */
let resynced = false;
export async function resyncPush(kind: 'user' | 'device') {
  if (resynced || kind !== 'user' || pushSupport() !== 'ok' || permission() !== 'granted') return;
  resynced = true;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await api('/api/notifications/subscribe', { method: 'POST', body: sub.toJSON() });
  } catch {
    resynced = false;
  }
}

/** Tocar un aviso con la app abierta la lleva a la pantalla correspondiente. */
export function setupPushNavigation() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'navigate' || typeof e.data.url !== 'string') return;
    const u = new URL(e.data.url, location.origin);
    if (u.origin === location.origin) navigate(u.pathname + u.search);
  });
}
