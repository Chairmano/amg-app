/*
 * AMG brand mark and responsive header adapter.
 * The official logo carries the AMG name; adjacent labels describe the page,
 * and shared customer-menu branding stays consistent across the app.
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

  const normalizeBrandCopy = () => {
    const rawTitle = String(document.title || "Dashboard").split("|")[0].trim();
    const pageLabel = rawTitle.toUpperCase().startsWith("AMG ")
      ? rawTitle.slice(4).trim()
      : rawTitle || "Dashboard";

    document.querySelectorAll(".header-brand-name").forEach((node) => {
      node.textContent = pageLabel;
      node.setAttribute("aria-label", pageLabel);
    });

    document.querySelectorAll(".brand-info h2, .sidebar-brand h3").forEach((node) => {
      const label = String(node.textContent || "").toUpperCase();
      if (label.includes("AMG") || label.includes("MULTI-DIGITAL") || label.includes("CUSTOMER SERVICES")) {
        node.textContent = "Dashboard";
      }
    });

    document.querySelectorAll(".brand-info p, .sidebar-brand p").forEach((node) => {
      const label = String(node.textContent || "").toUpperCase();
      if (label.includes("SERVICE") || label.includes("AMG")) {
        node.textContent = "CUSTOMER MENU";
      }
    });

    document.querySelectorAll(".brand h1").forEach((node) => {
      if (String(node.textContent || "").trim().toUpperCase().startsWith("AMG ")) {
        node.textContent = pageLabel;
      }
    });
  };

  const installBrandLayoutStyles = () => {
    if (document.getElementById("amg-brand-layout-fix")) return;

    const style = document.createElement("style");
    style.id = "amg-brand-layout-fix";
    style.textContent = `
      .topbar-left {
        flex: 1 1 auto;
        min-width: 0;
      }
      .topbar .header-brand {
        flex: 1 1 auto;
        min-width: 0;
      }
      .topbar .header-brand-name {
        display: block;
        min-width: 0;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .topbar .topbar-actions {
        flex: 0 0 auto;
      }
      .brand-info,
      .sidebar-brand,
      .sidebar-brand > div:last-child {
        min-width: 0;
      }
      .brand-info h2,
      .sidebar-brand h3 {
        line-height: 1.25;
        white-space: nowrap;
      }
      .brand-info p,
      .sidebar-brand p {
        white-space: nowrap;
      }
      .top-left .brand-icon.amg-brand-mark-host {
        width: 42px;
        height: 42px;
        flex: 0 0 42px;
      }
      .sidebar-brand .brand-shield.amg-brand-mark-host {
        width: 36px;
        height: 36px;
        flex: 0 0 36px;
      }
      @media (max-width: 760px) {
        .topbar .header-brand-name {
          font-size: clamp(10px, 2.6vw, 12px);
          letter-spacing: .2px;
        }
      }
    `;
    document.head.appendChild(style);
  };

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
    normalizeBrandCopy();
    installBrandLayoutStyles();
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
