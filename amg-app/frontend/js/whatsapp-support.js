/*
 * AMG shared WhatsApp support control.
 * One compact floating control, with a device-persisted position across pages.
 * It replaces the older page-specific controls so they cannot drift apart.
 */
(() => {
  "use strict";

  const PHONE = "233241895999";
  const SUPPORT_MESSAGE = "Hello AMG Support, I need assistance with my AMG account. Please help me."; 
  const WHATSAPP_URL = `https://wa.me/${PHONE}?text=${encodeURIComponent(SUPPORT_MESSAGE)}`;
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
        box-sizing: border-box;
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
        box-shadow: 0 0 0 1px rgba(37,211,102,.18), 0 0 14px rgba(37,211,102,.42), 0 0 28px rgba(37,211,102,.2), 0 7px 20px rgba(0,0,0,.22);
        animation: amgWhatsAppGlow 2.8s ease-in-out infinite;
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
      @keyframes amgWhatsAppGlow {
        0%,100% { box-shadow: 0 0 0 1px rgba(37,211,102,.14), 0 0 11px rgba(37,211,102,.3), 0 0 22px rgba(37,211,102,.15), 0 7px 20px rgba(0,0,0,.22); }
        50% { box-shadow: 0 0 0 2px rgba(37,211,102,.22), 0 0 22px rgba(37,211,102,.62), 0 0 38px rgba(37,211,102,.25), 0 7px 20px rgba(0,0,0,.22); }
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
      #${BUTTON_ID} svg { width: 23px; height: 23px; display: block; pointer-events: none; }
      @media (max-width: 420px) {
        #${BUTTON_ID} { width: 44px; height: 44px; font-size: 19px; }
      }
      @media (prefers-reduced-motion: reduce) {
        #${BUTTON_ID} { transition: none; animation: none; }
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
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    icon.innerHTML = '<path fill="currentColor" d="M20.52 3.48A11.82 11.82 0 0 0 12.1 0C5.55 0 .22 5.33.22 11.9c0 2.1.55 4.15 1.6 5.96L.12 24l6.3-1.65a11.92 11.92 0 0 0 5.68 1.45h.01c6.56 0 11.9-5.34 11.9-11.9 0-3.18-1.24-6.17-3.49-8.42ZM12.1 21.78h-.01a9.9 9.9 0 0 1-5.04-1.38l-.36-.21-3.74.98 1-3.65-.24-.38a9.86 9.86 0 0 1-1.52-5.24c0-5.46 4.45-9.9 9.92-9.9a9.84 9.84 0 0 1 7 2.9 9.84 9.84 0 0 1 2.9 7c0 5.46-4.45 9.9-9.91 9.9Zm5.43-7.42c-.3-.15-1.78-.88-2.06-.98-.28-.1-.48-.15-.68.15-.2.3-.78.98-.95 1.18-.18.2-.35.23-.65.08-.3-.15-1.26-.46-2.4-1.48-.89-.8-1.49-1.78-1.67-2.08-.17-.3-.02-.46.13-.6.13-.13.3-.35.45-.53.15-.18.2-.3.3-.5.1-.2.05-.38-.03-.53-.08-.15-.68-1.64-.93-2.24-.24-.58-.49-.5-.68-.51h-.58c-.2 0-.53.08-.8.38-.28.3-1.05 1.03-1.05 2.5s1.08 2.9 1.23 3.1c.15.2 2.12 3.24 5.14 4.55.72.31 1.28.5 1.72.63.72.23 1.37.2 1.88.12.57-.08 1.78-.73 2.03-1.43.25-.7.25-1.3.17-1.43-.08-.13-.28-.2-.58-.35Z"/>'; 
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
    const bottomNavigation = document.querySelector(
      ".mobile-nav, .mobile-bottom-nav, .admin-bottom-nav"
    );
    const hasVisibleBottomNavigation = Boolean(
      bottomNavigation &&
      window.getComputedStyle(bottomNavigation).display !== "none" &&
      bottomNavigation.getBoundingClientRect().height > 0
    );
    const bottomOffset = hasVisibleBottomNavigation ? 88 : 24;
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
        if (event.type === "pointerup") {
          suppressNextClick = true;
          window.setTimeout(() => { suppressNextClick = false; }, 0);
        }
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
