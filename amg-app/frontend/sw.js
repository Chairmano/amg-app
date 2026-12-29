/*
 * AMG offline-first app shell.
 *
 * SECURITY / FINANCIAL BOUNDARIES:
 * - Never intercept or cache API requests, POST/PUT/PATCH/DELETE, payment
 *   redirects, or cross-origin requests.
 * - No background sync and no queued transactions: purchases and payments
 *   must reach the live backend and provider while online.
 * - Cache only same-origin static app shells and assets. Account data remains
 *   fetched from the authenticated API and is never stored by this worker.
 */
const CACHE_NAME = "amg-pwa-shell-v8";
const APP_SHELL = [
  "/offline.html",
  "/index.html",
  "/login.html",
  "/games.html",
  "/snake.html",
  "/sokoban.html",
  "/ludo.html",
  "/tetris.html",
  "/zuma.html",
  "/tic-tac-toe.html",
  "/memory-match.html",
  "/whack-a-mole.html",
  "/dashboard.html",
  "/services.html",
  "/profile.html",
  "/transactions.html",
  "/wallet.html",
  "/quick-purchase.html",
  "/track-order.html",
  "/css/amg-reference-theme.css",
  "/css/amg-design-system.css",
  "/css/amg-games.css",
  "/css/pwa-mobile.css",
  "/icons/amg-mark.svg",
  "/icons/amg-mark-light.svg",
  "/icons/amg-networks.svg",
  "/manifest.webmanifest",
  "/pwa.js",
  "/js/amg-brand.js",
  "/js/amg-game-page.js",
  "/js/amg-game-sounds.js",
  "/js/snake.js",
  "/js/sokoban.js",
  "/js/ludo.js",
  "/js/tetris.js",
  "/js/zuma.js",
  "/js/tic-tac-toe.js",
  "/js/memory-match.js",
  "/js/whack-a-mole.js",
  "/js/whatsapp-support.js",
  "/icons/amg-logo-192.png",
  "/icons/amg-apple-touch-icon.png",
  "/icons/amg-app-icon.svg",
  "/icons/amg-app-icon-maskable.svg"
];
const STATIC_ASSET_PATTERN = /\.(?:css|js|png|jpe?g|webp|svg|ico|woff2?)$/i;
const APP_DOCUMENTS = new Set([
  "/offline.html", "/index.html", "/login.html", "/games.html", "/snake.html", "/sokoban.html",
  "/ludo.html", "/tetris.html", "/zuma.html", "/tic-tac-toe.html",
  "/memory-match.html", "/whack-a-mole.html", "/dashboard.html",
  "/services.html", "/profile.html", "/transactions.html", "/wallet.html",
  "/quick-purchase.html", "/track-order.html"
]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // One unavailable optional icon/font must not prevent the worker installing.
    await Promise.all(APP_SHELL.map(async (url) => {
      try {
        const response = await fetch(url, { cache: "reload" });
        if (response.ok && response.type === "basic") await cache.put(url, response);
      } catch (_) {}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith("amg-pwa-") && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Financial/account APIs are online-only and never enter Cache Storage.
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/payment/")) return;

  if (request.mode === "navigate") {
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    // Only known static game/login/offline documents may be served from cache.
    // Other pages get a safe offline screen rather than stale account content.
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: "no-store" });
        if (response.ok && APP_DOCUMENTS.has(path)) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(path, response.clone());
        }
        return response;
      } catch (_) {
        const cached = APP_DOCUMENTS.has(path) ? await caches.match(path) : null;
        if (cached) return cached;
        const offlinePage = await caches.match("/offline.html");
        return offlinePage || new Response(
          "AMG is offline. Connect to the internet and try again.",
          { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
        );
      }
    })());
    return;
  }

  if (!STATIC_ASSET_PATTERN.test(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request);
    // Cached-first makes the app shell and game controls responsive offline.
    if (cached) {
      fetch(request, { cache: "no-cache" }).then((response) => {
        if (response.ok && response.type === "basic") cache.put(request, response);
      }).catch(() => {});
      return cached;
    }
    try {
      const response = await fetch(request, { cache: "no-cache" });
      if (response.ok && response.type === "basic") await cache.put(request, response.clone());
      return response;
    } catch (_) {
      return new Response("This AMG resource is unavailable offline.", {
        status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" }
      });
    }
  })());
});
