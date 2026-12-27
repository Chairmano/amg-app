/*
 * AMG brand mark adapter.
 * It only changes decorative brand containers; navigation, forms, and API logic
 * are not touched. All pages point to the same vector asset.
 */
(() => {
  "use strict";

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
    image.src = "/icons/amg-mark.svg";
    image.alt = "AMG";
    image.width = 512;
    image.height = 512;
    image.decoding = "async";

    host.replaceChildren(image);
    host.classList.add("amg-brand-mark-host");
    host.dataset.amgMarkReady = "true";
    host.setAttribute("aria-label", "AMG");
  };

  const apply = () => {
    document.querySelectorAll(selectors.join(",")).forEach(installMark);

    // Use the same official vector mark as the browser-tab icon on every page.
    if (!document.querySelector('link[rel~="icon"][type="image/svg+xml"]')) {
      const favicon = document.createElement("link");
      favicon.rel = "icon";
      favicon.type = "image/svg+xml";
      favicon.href = "/icons/amg-mark.svg";
      document.head.appendChild(favicon);
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", apply, { once: true });
  } else {
    apply();
  }
})();
