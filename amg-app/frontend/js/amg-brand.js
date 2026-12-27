/*
 * AMG brand mark adapter.
 * It only changes decorative brand containers; navigation, forms, and API logic
 * are not touched. All pages point to the same vector asset.
 */
(() => {
  "use strict";

  // Resolve the logo relative to this script so both Vercel and SPCK's local
  // preview server can load it (root-relative URLs fail in some local previews).
  const scriptUrl = document.currentScript && document.currentScript.src
    ? document.currentScript.src
    : new URL("js/amg-brand.js", document.baseURI).href;
  const logoUrl = new URL("../icons/amg-mark.svg", scriptUrl).href;
  const lightLogoUrl = new URL("../icons/amg-mark-light.svg", scriptUrl).href;

  const selectors = [
    ".logo-box",
    ".brand-orb",
    ".header-logo",
    ".brand-shield",
    ".sidebar-brand-icon",
    ".header .brand-icon",
    ".top-left > .brand-icon",
    ".brand > .brand-icon",
    ".logo"
  ];

  const installMark = (host) => {
    if (!host || host.dataset.amgMarkReady === "true") return;

    // Restrict generic .logo nodes to the known AMG text brand placeholder.
    if (host.classList.contains("logo") &&
        !/^AMG$/i.test((host.textContent || "").trim())) return;

    const image = document.createElement("img");
    image.className = "amg-brand-mark-image";
    image.src = logoUrl;
    image.alt = "AMG";
    image.width = 512;
    image.height = 512;
    image.decoding = "async";

    host.replaceChildren(image);
    host.classList.add("amg-brand-mark-host");
    host.dataset.amgMarkReady = "true";
    host.setAttribute("aria-label", "AMG");
  };

  const syncLogoTheme = () => {
    const lightMode = document.body.classList.contains("light");
    const selectedLogo = lightMode ? lightLogoUrl : logoUrl;
    const selectedMode = lightMode ? "light" : "dark";

    document.querySelectorAll(".amg-brand-mark-image").forEach((image) => {
      if (image.dataset.amgLogoMode === selectedMode) return;
      image.src = selectedLogo;
      image.dataset.amgLogoMode = selectedMode;
    });
  };

  const apply = () => {
    document.querySelectorAll(selectors.join(",")).forEach(installMark);
    syncLogoTheme();

    // Keep the standalone brand mark in sync when the user changes theme.
    if (document.body && !document.body.dataset.amgLogoThemeObserver) {
      const observer = new MutationObserver(syncLogoTheme);
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: ["class"]
      });
      document.body.dataset.amgLogoThemeObserver = "true";
    }

    // Use the official mark as the browser-tab icon.
    if (!document.querySelector('link[rel~="icon"][type="image/svg+xml"]')) {
      const favicon = document.createElement("link");
      favicon.rel = "icon";
      favicon.type = "image/svg+xml";
      favicon.href = logoUrl;
      document.head.appendChild(favicon);
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  } else {
    apply();
  }
})();
