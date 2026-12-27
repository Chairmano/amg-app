/*
 * AMG PWA service worker.
 * Does not cache navigation HTML, API traffic, payment responses or customer data.
 */
const CACHE_NAME = "amg-pwa-shell-v1";
const PRECACHE_URLS = [
  "/offline.html", "/manifest.webmanifest", "/pwa.js",
  "/icons/amg-192.png", "/icons/amg-512.png",
  "/icons/amg-maskable-512.png", "/icons/amg-180.png"
];
const STATIC_ASSET_PATTERN = /\.(?:css|js|png|jpe?g|webp|svg|ico|woff2?)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("amg-pwa-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      // Network-only page navigation: never cache user-specific HTML or financial state.
      fetch(request, { cache: "no-store" }).catch(async () => {
        const offlinePage = await caches.match("/offline.html");
        return offlinePage || new Response(
          "AMG is offline. Connect to the internet and try again.",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
        );
      })
    );
    return;
  }

  if (!STATIC_ASSET_PATTERN.test(url.pathname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      event.waitUntil(
        fetch(request).then((response) => {
          if (response.ok && response.type === "basic") return cache.put(request, response.clone());
          return undefined;
        }).catch(() => undefined)
      );
      return cached;
    }
    const response = await fetch(request);
    if (response.ok && response.type === "basic") await cache.put(request, response.clone());
    return response;
  })());
});
