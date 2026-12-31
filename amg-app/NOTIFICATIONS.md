# AMG mobile push notifications

AMG uses standards-based Web Push through its existing PWA service worker.

## Enable server delivery

1. In the backend directory, run `npm run generate:vapid` once.
2. Add the printed values to the Render backend service environment:
   - `VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY`
   - `VAPID_SUBJECT` (a `mailto:` address controlled by AMG)
3. Keep the private key only in Render environment variables. Never commit it, put it in frontend code, or rotate it after customers have subscribed unless you intend to ask them to subscribe again.
4. Deploy the backend and frontend changes together.

Until these variables are configured, in-app broadcasts continue to work and the push settings UI explains that server delivery is not configured.

## User setup

Customers and administrators sign in, open the Notifications area or admin menu, and tap **Enable mobile alerts**. They must grant the browser's notification permission.

Android supports push in compatible browsers and installed PWAs. On iPhone, users need a supported iOS version, must add AMG to the Home Screen, launch the installed app, and grant permission.

Subscriptions are tied to the authenticated account. Admin alerts are delivered only to subscriptions belonging to accounts whose database role is `admin`. Expired subscriptions are removed when push providers return 404 or 410.

## Current automatic events

- Customer: successful wallet deposit and completed wallet purchase.
- Admin: confirmed wallet deposit, completed wallet purchase, withdrawal request, and new customer complaint.
- Admin broadcasts: pushed to customer and agent devices, in addition to the existing in-app notification feed.
