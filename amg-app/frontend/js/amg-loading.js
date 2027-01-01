/* AMG launch and authentication loader. Load synchronously in <head>. */
(() => {
  "use strict";
  if (window.AMGLoading) return;

  const root = document.documentElement;
  const style = document.createElement("style");
  style.id = "amg-global-loading-styles";
  style.textContent = [
    "html.amg-loading-active{background:#071426!important;overflow:hidden!important}",
    "html.amg-loading-active body{visibility:hidden!important;pointer-events:none!important}",
    "html.amg-loading-active::before{content:attr(data-amg-loading-title) '\\A' attr(data-amg-loading-message);white-space:pre-wrap;overflow-wrap:anywhere;position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;width:100%;min-height:100vh;min-height:100dvh;box-sizing:border-box;padding:clamp(170px,30vh,260px) max(22px,6vw) 100px;text-align:center;color:#f5f7ff;background-color:#071426;background-image:radial-gradient(ellipse at 50% 28%,rgba(51,104,171,.28),transparent 52%),url('/icons/amg-mark.svg');background-repeat:no-repeat,no-repeat;background-position:center,center calc(50% - 92px);background-size:auto,clamp(104px,26vw,132px) auto;font:750 clamp(14px,3.8vw,17px)/1.5 Inter,system-ui,-apple-system,sans-serif;letter-spacing:.01em}",
    "html.amg-loading-active::after{content:'';position:fixed;z-index:2147483647;left:calc(50% - 18px);top:calc(50% + 104px);width:36px;height:36px;box-sizing:border-box;border:3px solid rgba(255,255,255,.14);border-top-color:#f5ce69;border-right-color:#70d9bf;border-radius:50%;animation:amgGlobalSpin .8s linear infinite}",
    "@media(max-width:420px){html.amg-loading-active::before{padding-left:18px;padding-right:18px;font-size:14px}html.amg-loading-active::after{top:calc(50% + 96px)}}",
    "@keyframes amgGlobalSpin{to{transform:rotate(360deg)}}",
    "@media(prefers-reduced-motion:reduce){html.amg-loading-active::after{animation-duration:2.4s}}"
  ].join("\n");
  document.head.appendChild(style);

  let startedAt = 0;
  let fallbackTimer = null;
  let hideTimer = null;
  let slowMessageTimer = null;

  function show(title, message, options) {
    const opts = options || {};
    startedAt = performance.now();
    root.dataset.amgLoadingTitle = String(title || "AMG");
    root.dataset.amgLoadingMessage = String(message || "Preparing your experience…");
    root.classList.add("amg-loading-active");
    root.setAttribute("aria-busy", "true");
    clearTimeout(fallbackTimer);
    clearTimeout(hideTimer);
    clearTimeout(slowMessageTimer);
    const slowAfter = Number(opts.slowAfterMs);
    if (opts.slowMessage && Number.isFinite(slowAfter) && slowAfter > 0) {
      slowMessageTimer = setTimeout(() => {
        if (root.classList.contains("amg-loading-active")) {
          root.dataset.amgLoadingMessage = String(opts.slowMessage);
        }
      }, slowAfter);
    }
    const timeout = Number(opts.timeoutMs);
    fallbackTimer = setTimeout(() => hide({ immediate: true }), Number.isFinite(timeout) && timeout > 0 ? timeout : 20000);
  }

  function hide(options) {
    const opts = options || {};
    clearTimeout(fallbackTimer);
    clearTimeout(slowMessageTimer);
    if (!opts.immediate) {
      const elapsed = performance.now() - startedAt;
      const remaining = Math.max(0, 260 - elapsed);
      if (remaining) {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => hide({ immediate: true }), remaining);
        return;
      }
    }
    root.classList.remove("amg-loading-active");
    root.removeAttribute("aria-busy");
    delete root.dataset.amgLoadingTitle;
    delete root.dataset.amgLoadingMessage;
  }

  window.AMGLoading = Object.freeze({ show, hide });

  // Wake the API in the background as the landing/login screen opens.
  // This never blocks the first paint or the user from editing the sign-in form.
  const pathname = String(location.pathname || "/").toLowerCase();
  if (pathname === "/" || pathname === "/index.html" || pathname === "/login.html") {
    window.AMGBackendWarmup = fetch("https://amg-app-1.onrender.com/health", {
      method: "GET",
      cache: "no-store",
      headers: { "Accept": "application/json" }
    }).then(response => response.ok).catch(() => false);
  }

  // Only the home-screen launch gets the startup overlay.
  // Sign-in and account creation call show() explicitly from their submit handlers.
  if (pathname === "/" || pathname === "/index.html") {
    show("AMG", "Loading your experience…", { timeoutMs: 18000 });
    window.addEventListener("load", () => hide(), { once: true });
    window.addEventListener("pageshow", event => {
      if (event.persisted) hide({ immediate: true });
    });
  }
})();