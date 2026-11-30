// Recibe lo que se comparte desde otra app (Android: "Compartir" → Calendario), por ejemplo una nota de
// voz de WhatsApp, una captura o un texto. Lo guarda un momento en el dispositivo y abre el Asistente,
// que lo convierte en un borrador de evento para confirmar. Nada se guarda en el servidor.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.origin !== self.location.origin || url.pathname !== '/compartir') return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const cache = await caches.open('compartido');
        const file = form.getAll('file').find((f) => f && typeof f === 'object' && f.size > 0);
        const text = [form.get('title'), form.get('text'), form.get('url')].filter((x) => typeof x === 'string' && x.trim()).join('\n');
        await cache.put('/__compartido/meta', new Response(JSON.stringify({ text, name: file ? file.name : null, type: file ? file.type : null, at: Date.now() })));
        if (file) await cache.put('/__compartido/archivo', new Response(file));
        else await cache.delete('/__compartido/archivo');
      } catch (e) {
        /* si falla, se abre el Asistente igual */
      }
      return Response.redirect('/asistente?compartir=1', 303);
    })(),
  );
});
