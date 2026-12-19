/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from "workbox-precaching";

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
// Ignore all query parameters (e.g. ?shared=1 after an Android share) when matching the cache,
// so the app also opens offline.
precacheAndRoute(self.__WB_MANIFEST, { ignoreURLParametersMatching: [/.*/] });

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const SHARE_CACHE = "shared-backups";

// Android sharing: receive the files, put them in a local cache and open the app.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || !url.pathname.endsWith("/share-target")) return;
  event.respondWith((async () => {
    const form = await event.request.formData();
    const cache = await caches.open(SHARE_CACHE);
    for (const key of await cache.keys()) await cache.delete(key);
    let i = 0;
    for (const f of form.getAll("backups")) {
      if (!(f instanceof File)) continue;
      await cache.put(new URL(`./shared/${i++}`, self.registration.scope).href,
        new Response(f, { headers: { "x-file-name": encodeURIComponent(f.name) } }));
    }
    return Response.redirect(new URL("./?shared=1", self.registration.scope).href, 303);
  })());
});
