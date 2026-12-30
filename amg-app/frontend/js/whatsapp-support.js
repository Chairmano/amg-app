/*
 * AMG shared WhatsApp support control.
 * One compact floating control, anchored consistently above the mobile navigation.
 * It replaces older page-specific controls so they cannot drift apart.
 */
(() => {
  "use strict";

  const PHONE = "233241895999";
  const SUPPORT_MESSAGE = "Hello AMG Support, I need assistance with my AMG account. Please help me."; 
  const WHATSAPP_URL = `https://wa.me/${PHONE}?text=${encodeURIComponent(SUPPORT_MESSAGE)}`;
  const BUTTON_ID = "amgWhatsAppFloating";
  const BUTTON_SIZE = 46;

  const addStyles = () => {
    if (document.getElementById("amgWhatsAppFloatingStyles")) return;
    const style = document.createElement("style");
    style.id = "amgWhatsAppFloatingStyles";
    style.textContent = `
      #${BUTTON_ID} {
        box-sizing: border-box;
        position: fixed;
        left: auto;
        top: auto;
        right: 16px;
        bottom: var(--amg-floating-controls-bottom, 24px);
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
        z-index: 1248;
        cursor: pointer;
        touch-action: none;
        -webkit-user-drag: none;
        -webkit-tap-highlight-color: transparent;
        transition: box-shadow .16s ease, background-color .16s ease;
      }
      #${BUTTON_ID}::before {
        content:"";position:absolute;inset:-5px;border:1.5px solid rgba(37,211,102,.62);
        border-radius:inherit;pointer-events:none;animation:amgWhatsAppPulse 2.35s ease-out infinite;
      }
      @keyframes amgWhatsAppPulse {
        0% { transform:scale(.92);opacity:.72; }
        100% { transform:scale(1.5);opacity:0; }
      }
      @keyframes amgWhatsAppGlow {
        0%,100% { box-shadow: 0 0 0 1px rgba(37,211,102,.14), 0 0 11px rgba(37,211,102,.3), 0 0 22px rgba(37,211,102,.15), 0 7px 20px rgba(0,0,0,.22); }
        50% { box-shadow: 0 0 0 2px rgba(37,211,102,.22), 0 0 22px rgba(37,211,102,.62), 0 0 38px rgba(37,211,102,.25), 0 7px 20px rgba(0,0,0,.22); }
      }
      #${BUTTON_ID}.dragging { cursor: grabbing; transition: none; }
      #${BUTTON_ID}:hover {
        background: #11784c;
        box-shadow: 0 9px 24px rgba(0,0,0,.27);
      }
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
        #${BUTTON_ID}::before { animation: none; }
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
    button.setAttribute("title", "Drag to move · Tap to contact AMG Support");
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
    button.draggable = false;

    const POSITION_KEY = "amg_floating_whatsapp_v1";
    let drag = null;
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const readSavedPosition = () => {
      try {
        const value = JSON.parse(localStorage.getItem(POSITION_KEY) || "null");
        return value && Number.isFinite(value.x) && Number.isFinite(value.y) ? value : null;
      } catch (_) { return null; }
    };
    const applyPosition = (left, top) => {
      const maxX = Math.max(0, window.innerWidth - button.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - button.offsetHeight);
      button.style.left = clamp(left, 8, Math.max(8, maxX - 8)) + "px";
      button.style.top = clamp(top, 8, Math.max(8, maxY - 8)) + "px";
      button.style.right = "auto";
      button.style.bottom = "auto";
    };
    const savePosition = () => {
      const maxX = Math.max(0, window.innerWidth - button.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - button.offsetHeight);
      const rect = button.getBoundingClientRect();
      try {
        localStorage.setItem(POSITION_KEY, JSON.stringify({
          x: maxX ? clamp(rect.left / maxX, 0, 1) : 1,
          y: maxY ? clamp(rect.top / maxY, 0, 1) : 1
        }));
      } catch (_) {}
    };
    const updateFloatingPosition = () => {
      const bottomNavigation = document.querySelector(
        ".mobile-nav, .mobile-bottom-nav, .admin-bottom-nav"
      );
      const visible = Boolean(
        bottomNavigation &&
        window.getComputedStyle(bottomNavigation).display !== "none" &&
        bottomNavigation.getBoundingClientRect().height > 0
      );
      const offset = visible
        ? Math.ceil(bottomNavigation.getBoundingClientRect().height) + 12
        : 24;
      document.documentElement.style.setProperty(
        "--amg-floating-controls-bottom",
        `${offset}px`
      );
      const saved = readSavedPosition();
      const maxX = Math.max(0, window.innerWidth - button.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - button.offsetHeight);
      applyPosition(
        saved ? saved.x * maxX : maxX - 16,
        saved ? saved.y * maxY : window.innerHeight - offset - button.offsetHeight
      );
    };

    button.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const rect = button.getBoundingClientRect();
      drag = {
        id: event.pointerId, x: event.clientX, y: event.clientY,
        left: rect.left, top: rect.top, moved: false
      };
      try { button.setPointerCapture(event.pointerId); } catch (_) {}
    });
    button.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 7) return;
      drag.moved = true;
      event.preventDefault();
      button.classList.add("dragging");
      applyPosition(drag.left + dx, drag.top + dy);
    });
    const finishDrag = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const moved = drag.moved;
      drag = null;
      button.classList.remove("dragging");
      if (moved) {
        savePosition();
        button.dataset.dragged = "true";
        window.setTimeout(() => { delete button.dataset.dragged; }, 450);
      }
    };
    button.addEventListener("pointerup", finishDrag);
    button.addEventListener("pointercancel", finishDrag);
    button.addEventListener("click", event => {
      if (button.dataset.dragged === "true") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    });

    updateFloatingPosition();
    window.addEventListener("resize", updateFloatingPosition, { passive: true });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
