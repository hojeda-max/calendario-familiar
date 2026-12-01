// Notificaciones de novedades (Web Push). Se carga dentro del service worker de la app.
self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch (e) {
    d = { title: 'Calendario familiar', body: event.data ? event.data.text() : '' };
  }
  // iPhone/iPad exigen mostrar siempre un aviso por cada push recibido.
  event.waitUntil(
    self.registration.showNotification(d.title || 'Calendario familiar', {
      body: d.body || '',
      tag: d.tag || undefined,
      renotify: Boolean(d.tag),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      lang: 'es-AR',
      data: { url: d.url || '/' },
    }),
  );
});

// Al tocar el aviso se abre la app en la pantalla que corresponde.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of all) {
        if (new URL(c.url).origin !== self.location.origin) continue;
        await c.focus();
        try {
          c.postMessage({ type: 'navigate', url });
        } catch (e) {
          /* nada */
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
