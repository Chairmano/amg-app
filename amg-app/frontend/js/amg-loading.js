/* AMG global startup and navigation loader. Load synchronously in <head>. */
(() => {
  "use strict";
  if (window.AMGLoading) return;

  const root = document.documentElement;
  const style = document.createElement("style");
  style.id = "amg-global-loading-styles";
  style.textContent = [
    "html.amg-loading-active{background:#071426!important;overflow:hidden!important}",
    "html.amg-loading-active body{visibility:hidden!important;pointer-events:none!important}",
    "html.amg-loading-active::before{content:attr(data-amg-loading-title) '\\A' attr(data-amg-loading-message);white-space:pre;position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:150px 24px 24px;text-align:center;color:#f5f7ff;background-color:#071426;background-image:radial-gradient(ellipse at 50% 25%,rgba(51,104,171,.32),transparent 55%),url('/icons/amg-mark.svg');background-repeat:no-repeat,no-repeat;background-position:center,center calc(50% - 76px);background-size:auto,148px auto;font:800 17px/1.55 Inter,system-ui,-apple-system,sans-serif;letter-spacing:.01em}",
    "html.amg-loading-active::after{content:'';position:fixed;z-index:2147483647;left:calc(50% - 22px);top:calc(50% + 74px);width:44px;height:44px;box-sizing:border-box;border:4px solid rgba(255,255,255,.14);border-top-color:#f5ce69;border-right-color:#70d9bf;border-radius:50%;animation:amgGlobalSpin .8s linear infinite}",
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

  // Show immediately as the HTML document starts parsing.
  show("AMG", "Loading your experience…", { timeoutMs: 18000 });

  window.addEventListener("load", () => hide(), { once: true });
  window.addEventListener("pageshow", event => {
    if (event.persisted) hide({ immediate: true });
  });

  // Show a brief transition only for same-origin, in-app page navigation.
  document.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const link = event.target && event.target.closest ? event.target.closest("a[href]") : null;
    if (link) {
      if (link.hasAttribute("download") || link.target === "_blank" || link.dataset.amgNoLoading === "true") return;
      const href = link.getAttribute("href");
      if (!href || href.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(href)) return;
      let target;
      try { target = new URL(link.href, location.href); } catch (_) { return; }
      if (target.origin !== location.origin) return;
      if (target.pathname === location.pathname && target.search === location.search) return;
      show("Opening page", "Please wait while AMG loads the next screen…", { timeoutMs: 15000 });
      return;
    }

    // Some dashboard/menu actions navigate through JavaScript instead of anchors.
    const action = event.target && event.target.closest ? event.target.closest("[onclick]") : null;
    const code = action ? String(action.getAttribute("onclick") || "") : "";
    if (code && /(navigateTo\\s*\\(|openQuickPurchase\\s*\\(|location\\.(href|assign|replace))/i.test(code)) {
      show("Opening page", "Please wait while AMG loads the next screen…", { timeoutMs: 15000 });
    }
  }, false);
})();