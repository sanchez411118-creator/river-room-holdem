const scope = new URL(self.registration.scope);
const prefix = `river-room-shell:${scope.pathname}:`;
const cacheName = `${prefix}table-1.4.0`;
const fileNames = [
  "index.html", "room.css", "skins.css", "motion.css", "journal.css", "journal.mjs",
  "room.mjs", "poker.mjs", "setup.mjs", "motion.mjs", "skins.mjs", "online.mjs", "direct.mjs", "rooms.mjs",
  "art/sakura.webp", "art/moon.webp", "art/ember.webp",
  "art/sakura.svg", "art/moon.svg", "art/ember.svg", "art/CREDITS.txt",
  "art/ellen.webp", "art/miyabi.webp", "art/qingyi.webp",
  "art/ellen.svg", "art/miyabi.svg", "art/qingyi.svg",
];
const files = new Set(fileNames.map(name => new URL(name, scope).href));
const home = new URL("index.html", scope).href;

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const requests = [...files].map(url => new Request(url, { cache: "reload" }));
    await cache.addAll(requests);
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
  if (!files.has(key)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(request);
      if (response.ok && !response.redirected && [...url.searchParams.keys()].every(param => param === "v")) {
        // The same release asset may also be requested with a cache-busting version.
        await cache.put(key, response.clone()).catch(() => {});
      }
      if (response.status >= 500) return await cache.match(key) || response;
      return response;
    } catch {
      return await cache.match(key) || Response.error();
    }
  })());
});
