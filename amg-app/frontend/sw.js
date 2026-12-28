/*
 * AMG PWA service worker.
 *
 * Security boundaries:
 * - Navigation is network-only; user-specific HTML is never cached.
 * - API and cross-origin requests are never handled or cached.
 * - Only same-origin static assets are eligible for cache storage.
 * - Static assets are network-first so deployed fixes are not hidden by stale cache.
 */
const CACHE_NAME = "amg-pwa-shell-v7";
const PRECACHE_URLS = [
  "/offline.html",
  "/css/amg-reference-theme.css",
  "/icons/amg-mark.svg",
  "/icons/amg-networks.svg",
  "/manifest.webmanifest",
  "/pwa.js",
  "/js/whatsapp-support.js",
  "/icons/amg-logo-192.png",
  "/icons/amg-apple-touch-icon.png",
  "/icons/amg-app-icon.svg",
  "/icons/amg-app-icon-maskable.svg"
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
        keys
          .filter((key) => key.startsWith("amg-pwa-") && key !== CACHE_NAME)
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
    try {
      const response = await fetch(request, { cache: "no-cache" });
      if (response.ok && response.type === "basic") {
        await cache.put(request, response.clone());
      }
      return response;
    } catch (_) {
      const cached = await cache.match(request);
      return cached || new Response(
        "This AMG resource is unavailable offline.",
        { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
      );
    }
  })());
});
