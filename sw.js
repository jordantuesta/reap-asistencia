// Reemplaza al service worker de la app vieja en los celulares que la tenían instalada.
// Al activarse borra la copia guardada, se da de baja y recarga la pantalla: así la página
// de redirección lleva a la dirección nueva en vez de seguir mostrando la app vieja.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    try {
      var claves = await caches.keys();
      await Promise.all(claves.map(function (k) { return caches.delete(k); }));
    } catch (err) { /* sin caché que borrar */ }
    await self.registration.unregister();
    var ventanas = await self.clients.matchAll({ type: 'window' });
    ventanas.forEach(function (v) { v.navigate(v.url); });
  })());
});
