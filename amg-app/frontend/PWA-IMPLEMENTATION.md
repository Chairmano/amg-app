# AMG PWA foundation

This branch adds the first Progressive Web App layer to the existing static frontend.

## Files

- `manifest.webmanifest`: installation metadata, app icons and shortcuts.
- `sw.js`: root-scoped service worker.
- `pwa.js`: service-worker registration and browser installation guidance.
- `offline.html`: safe offline fallback.
- `icons/`: PNG launcher icons for browsers and Apple Home Screen.

## Cache and financial safety

The service worker does not cache navigation HTML or API traffic. It bypasses cross-origin requests and same-origin `/api/` requests. Only same-origin static assets (CSS, JavaScript, image, icon and font files) are eligible for caching.

Wallet balances, authentication responses, Paystack activity, DataMart purchases, transaction histories and withdrawal actions must remain online and must never be inferred from cached content. This PWA foundation does not queue or replay transactions.

## Deployment note

The static frontend must be hosted at the domain root over HTTPS for the current absolute paths and root-scoped service worker to apply. Verify the Vercel project's Root Directory is `amg-app/frontend` (or update paths and scope if its deployment root differs).

## Verification checklist

1. Confirm the manifest, service worker, bootstrap script, offline page and icon URLs return HTTP 200 from the deployed frontend.
2. Run a production Lighthouse PWA audit.
3. Install from Chrome on Android and Safari on iOS/iPadOS using Share > Add to Home Screen.
4. Confirm the app opens in standalone mode.
5. Disable the network: navigation should show the offline fallback.
6. Verify wallet, authentication, payment, purchase and transaction requests never receive cached responses.
7. Test service-worker update and cache cleanup before production rollout.


## Preview testing safety

The Vercel preview validates the frontend and PWA shell; it is **not** a separate payment sandbox. The current frontend API configuration points to the existing AMG Render API. Until a dedicated staging backend is configured, do not submit real Quick Purchase orders, wallet deposits, withdrawals or Paystack payments from the preview.

Safe Phase 2 checks are limited to opening pages, checking responsive layout, verifying the install prompt, installing/removing the preview app, and testing offline navigation. Authenticated page viewing may still use production customer records, so use the preview carefully.

## Phase 2 mobile accessibility

All frontend HTML pages use a zoom-enabled viewport with `viewport-fit=cover` and load `css/pwa-mobile.css`. This shared stylesheet adds safe-area spacing, 44px minimum button targets, and mobile form font sizing to reduce iOS focus zoom.

Static assets use network-first caching so updated CSS and JavaScript are fetched while online. Navigation remains network-only and API requests are excluded from the service worker.
