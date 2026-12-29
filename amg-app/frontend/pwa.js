/*
 * AMG PWA bootstrap: root-scoped service worker and install guidance.
 * Stores only a prompt-dismissal preference, never account or financial data.
 */
(() => {
  "use strict";

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" })
        .then((registration) => {
          // Pick up offline-shell improvements without waiting for a browser restart.
          registration.update().catch(() => {});
        })
        .catch((error) => console.warn("AMG service worker registration failed:", error));
    }, { once: true });
  }

  // A small, accessible connection indicator. This is informational only:
  // financial actions still require a live server response.
  const installNetworkStatus = () => {
    if (!document.body || document.getElementById("amg-network-status")) return;
    const status = document.createElement("div");
    status.id = "amg-network-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.style.cssText = "position:fixed;z-index:9998;left:50%;top:max(8px,env(safe-area-inset-top));transform:translateX(-50%);padding:7px 12px;border:1px solid rgba(255,255,255,.14);border-radius:999px;background:#172238;color:#f4f7ff;box-shadow:0 8px 24px rgba(0,0,0,.18);font:700 11px/1.2 system-ui,sans-serif;letter-spacing:.02em;pointer-events:none;opacity:0;transition:opacity .18s ease;white-space:nowrap";
    document.body.appendChild(status);
    const update = () => {
      const online = navigator.onLine !== false;
      status.textContent = online ? "● Back online" : "● Offline · Games and saved app pages remain available";
      status.style.background = online ? "#14532d" : "#7f1d1d";
      status.style.opacity = online ? "1" : "1";
      status.style.display = "block";
      if (online) {
        window.clearTimeout(status._hideTimer);
        status._hideTimer = window.setTimeout(() => { status.style.opacity = "0"; }, 2400);
      } else {
        window.clearTimeout(status._hideTimer);
      }
    };
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installNetworkStatus, { once: true });
  } else {
    installNetworkStatus();
  }

  const isStandalone = () =>
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const isIOS = () =>
    /iphone|ipad|ipod/i.test(window.navigator.userAgent) ||
    (window.navigator.platform === "MacIntel" && window.navigator.maxTouchPoints > 1);

  const DISMISS_KEY = "amg_pwa_install_prompt_dismissed";
  const wasDismissed = () => {
    try { return window.localStorage.getItem(DISMISS_KEY) === "1"; }
    catch (_) { return false; }
  };
  const rememberDismissal = () => {
    try { window.localStorage.setItem(DISMISS_KEY, "1"); } catch (_) {}
  };

  if (isStandalone() || wasDismissed()) return;

  let deferredInstallPrompt = null;
  let promptElement = null;

  const dismissPrompt = (remember = true) => {
    if (remember) rememberDismissal();
    if (promptElement) promptElement.remove();
    promptElement = null;
  };

  const showPrompt = (mode) => {
    if (promptElement || isStandalone() || wasDismissed() || !document.body) return;

    if (!document.getElementById("amg-pwa-prompt-style")) {
      const style = document.createElement("style");
      style.id = "amg-pwa-prompt-style";
      style.textContent = `
        .amg-pwa-prompt {
          position:fixed; z-index:10000; left:50%;
          bottom:max(16px, env(safe-area-inset-bottom));
          transform:translateX(-50%); width:min(430px,calc(100vw - 28px));
          display:flex; align-items:center; gap:12px; padding:12px 13px;
          border:1px solid rgba(234,179,8,.35); border-radius:16px;
          color:#f4f7ff; background:#111a2b;
          box-shadow:0 14px 40px rgba(0,0,0,.34);
          font:500 13px/1.4 system-ui,sans-serif;
        }
        .amg-pwa-prompt__copy{flex:1;min-width:0}
        .amg-pwa-prompt__title{display:block;font-weight:800;margin-bottom:2px}
        .amg-pwa-prompt__action{
          flex:0 0 auto;border:0;border-radius:10px;padding:10px 12px;
          background:#eab308;color:#172238;font:800 12px system-ui,sans-serif;cursor:pointer
        }
        .amg-pwa-prompt__close{
          flex:0 0 auto;border:0;background:transparent;color:#c5cddd;
          font:700 20px/1 system-ui,sans-serif;padding:4px;cursor:pointer
        }
      `;
      document.head.appendChild(style);
    }

    const banner = document.createElement("aside");
    banner.className = "amg-pwa-prompt";
    banner.setAttribute("role", "region");
    banner.setAttribute("aria-label", "Install AMG application");

    const copy = document.createElement("div");
    copy.className = "amg-pwa-prompt__copy";
    const title = document.createElement("span");
    title.className = "amg-pwa-prompt__title";
    title.textContent = "Install AMG";
    const description = document.createElement("span");
    description.textContent = mode === "ios"
      ? "Add AMG to your Home Screen for app-like access."
      : "Install AMG on this device for quick access.";
    copy.append(title, description);

    const action = document.createElement("button");
    action.className = "amg-pwa-prompt__action";
    action.type = "button";
    action.textContent = mode === "ios" ? "How to" : "Install";

    const close = document.createElement("button");
    close.className = "amg-pwa-prompt__close";
    close.type = "button";
    close.setAttribute("aria-label", "Dismiss install suggestion");
    close.textContent = "×";
    close.addEventListener("click", () => dismissPrompt(true));

    action.addEventListener("click", async () => {
      if (mode === "ios") {
        window.alert(
          "To install AMG on iPhone or iPad:\n\n" +
          "1. Open AMG in Safari.\n" +
          "2. Tap the Share button.\n" +
          "3. Choose “Add to Home Screen”.\n" +
          "4. Tap “Add”."
        );
        return;
      }
      if (!deferredInstallPrompt) return;
      action.disabled = true;
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === "accepted") dismissPrompt(true);
        else action.disabled = false;
      } catch (error) {
        console.warn("AMG installation prompt could not be opened:", error);
        action.disabled = false;
      } finally {
        deferredInstallPrompt = null;
      }
    });

    banner.append(copy, action, close);
    document.body.appendChild(banner);
    promptElement = banner;
  };

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    showPrompt("browser");
  });
  window.addEventListener("appinstalled", () => dismissPrompt(true));

  if (isIOS()) {
    const showIOSHelp = () => showPrompt("ios");
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", showIOSHelp, { once: true });
    } else {
      showIOSHelp();
    }
  }
})();
