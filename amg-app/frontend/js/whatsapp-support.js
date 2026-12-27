/*
 * AMG shared WhatsApp support control.
 * One compact floating control, with a device-persisted position across pages.
 * It replaces the older page-specific controls so they cannot drift apart.
 */
(() => {
  "use strict";

  const PHONE = "233241895999";
  const WHATSAPP_URL = `https://wa.me/${PHONE}`;
  const STORAGE_KEY = "amg_whatsapp_floating_position_v1";
  const BUTTON_ID = "amgWhatsAppFloating";
  const BUTTON_SIZE = 46;
  const EDGE_GAP = 12;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  const viewport = () => ({
    width: Math.max(document.documentElement.clientWidth, window.innerWidth || 0),
    height: Math.max(document.documentElement.clientHeight, window.innerHeight || 0)
  });

  const readPosition = () => {
    try {
      const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
      if (value && Number.isFinite(value.x) && Number.isFinite(value.y)) return value;
    } catch (_) {}
    return null;
  };

  const savePosition = (x, y) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ x, y }));
    } catch (_) {}
  };

  const addStyles = () => {
    if (document.getElementById("amgWhatsAppFloatingStyles")) return;
    const style = document.createElement("style");
    style.id = "amgWhatsAppFloatingStyles";
    style.textContent = `
      #${BUTTON_ID} {
        position: fixed;
        display: grid;
        place-items: center;
        width: ${BUTTON_SIZE}px;
        height: ${BUTTON_SIZE}px;
        padding: 0;
        border: 1px solid rgba(255,255,255,.24);
        border-radius: 50%;
        background: #168b58;
        color: #fff;
        box-shadow: 0 7px 20px rgba(0,0,0,.22);
        font-size: 20px;
        line-height: 1;
        text-decoration: none;
        z-index: 850;
        cursor: grab;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-tap-highlight-color: transparent;
        transition: box-shadow .16s ease, background-color .16s ease;
      }
      #${BUTTON_ID}:hover {
        background: #11784c;
        box-shadow: 0 9px 24px rgba(0,0,0,.27);
      }
      #${BUTTON_ID}:active { cursor: grabbing; }
      #${BUTTON_ID}:focus-visible {
        outline: 2px solid #c7fa87;
        outline-offset: 3px;
      }
      #${BUTTON_ID} i { pointer-events: none; }
      @media (max-width: 420px) {
        #${BUTTON_ID} { width: 44px; height: 44px; font-size: 19px; }
      }
      @media (prefers-reduced-motion: reduce) {
        #${BUTTON_ID} { transition: none; }
      }
    `;
    document.head.appendChild(style);
  };

  const removePageSpecificControls = () => {
    document.querySelectorAll(
      ".wa-btn, #waTopButton, #whatsappButton, a.whatsapp-button"
    ).forEach((element) => element.remove());
  };

  const createButton = () => {
    const button = document.createElement("a");
    button.id = BUTTON_ID;
    button.href = WHATSAPP_URL;
    button.target = "_blank";
    button.rel = "noopener noreferrer";
    button.setAttribute("aria-label", "Contact AMG Support on WhatsApp");
    button.setAttribute("title", "AMG WhatsApp Support");
    const icon = document.createElement("i");
    icon.className = "fa-brands fa-whatsapp";
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    document.body.appendChild(button);
    return button;
  };

  const init = () => {
    if (!document.body || document.getElementById(BUTTON_ID)) return;
    removePageSpecificControls();
    addStyles();
    const button = createButton();
    const screen = viewport();
    const hasBottomNavigation = Boolean(
      document.querySelector(".mobile-nav, .mobile-bottom-nav, .admin-bottom-nav")
    );
    const bottomOffset = hasBottomNavigation ? 88 : 24;
    const saved = readPosition();

    let x = saved ? saved.x : screen.width - BUTTON_SIZE - 16;
    let y = saved ? saved.y : screen.height - BUTTON_SIZE - bottomOffset;

    const constrainAndApply = () => {
      const bounds = viewport();
      const rect = button.getBoundingClientRect();
      const width = rect.width || BUTTON_SIZE;
      const height = rect.height || BUTTON_SIZE;
      x = clamp(x, EDGE_GAP, Math.max(EDGE_GAP, bounds.width - width - EDGE_GAP));
      y = clamp(y, EDGE_GAP, Math.max(EDGE_GAP, bounds.height - height - EDGE_GAP));
      button.style.left = `${x}px`;
      button.style.top = `${y}px`;
      button.style.right = "auto";
      button.style.bottom = "auto";
    };

    constrainAndApply();

    let pointer = null;
    let suppressNextClick = false;

    button.addEventListener("pointerdown", (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      if (event.isPrimary === false) return;
      pointer = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: x,
        originY: y,
        moved: false
      };
      try { button.setPointerCapture(event.pointerId); } catch (_) {}
    });

    button.addEventListener("pointermove", (event) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      const dx = event.clientX - pointer.startX;
      const dy = event.clientY - pointer.startY;
      if (!pointer.moved && Math.hypot(dx, dy) > 6) pointer.moved = true;
      if (!pointer.moved) return;
      event.preventDefault();
      x = pointer.originX + dx;
      y = pointer.originY + dy;
      constrainAndApply();
    });

    const finishPointer = (event) => {
      if (!pointer || event.pointerId !== pointer.id) return;
      if (pointer.moved) {
        savePosition(x, y);
        suppressNextClick = true;
      }
      try { button.releasePointerCapture(event.pointerId); } catch (_) {}
      pointer = null;
    };

    button.addEventListener("pointerup", finishPointer);
    button.addEventListener("pointercancel", finishPointer);
    button.addEventListener("click", (event) => {
      if (!suppressNextClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressNextClick = false;
    });
    button.addEventListener("contextmenu", (event) => event.preventDefault());

    window.addEventListener("resize", () => {
      constrainAndApply();
      savePosition(x, y);
    }, { passive: true });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
