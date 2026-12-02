const scope = new URL(self.registration.scope);
const prefix = `river-room-shell:${scope.pathname}:`;
const cacheName = `${prefix}table-1.6.0`;
const manifest = new URL("offline.json", scope).href;
const home = new URL("index.html", scope).href;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const response = await fetch(manifest, { cache: "reload" });
    if (!response.ok) throw new Error("Offline asset list unavailable");
    const requests = (await response.json()).map(path => new Request(new URL(path, scope), { cache: "reload" }));
    // Bound parallel downloads on phones while a previous shell is still serving.
    for (let i = 0; i < requests.length; i += 8) await cache.addAll(requests.slice(i, i + 8));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== scope.origin || request.headers.has("Authorization") || request.headers.has("Range")) return;
  const key = url.pathname === scope.pathname ? home : url.origin + url.pathname;
  if (!url.pathname.startsWith(scope.pathname) || url.pathname.includes("/api/")) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(key);
    if (!cached) return fetch(request);
    // Portraits and emblems are installed as one versioned set with the app shell.
    if (url.pathname.startsWith(scope.pathname + "art/")) return cached;
    try {
      const response = await fetch(request);
      if (response.ok && !response.redirected && [...url.searchParams.keys()].every(param => param === "v")) {
        // The same release asset may also be requested with a cache-busting version.
        await cache.put(key, response.clone()).catch(() => {});
      }
      if (response.status >= 500) return cached;
      return response;
    } catch {
      return cached;
    }
  })());
});
