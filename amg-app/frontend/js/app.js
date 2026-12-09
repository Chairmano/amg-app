// frontend/js/app.js - AMG V2

/* LOGIN / SIGNUP TOGGLE - V2: two cards, not tabs */
function showSignupForm() {
  document.getElementById('loginCard').style.display = 'none';
  document.getElementById('signupCard').style.display = 'block';
}
function showLoginForm() {
  document.getElementById('signupCard').style.display = 'none';
  document.getElementById('loginCard').style.display = 'block';
}
// Keep old names working
function showLogin() { showLoginForm(); }
function showSignup() { showSignupForm(); }

function togglePassword(inputId, button) {
  const input = document.getElementById(inputId);
  const icon = button.querySelector("i");
  if (input.type === "password") {
    input.type = "text";
    icon.classList.remove("fa-eye"); icon.classList.add("fa-eye-slash");
  } else {
    input.type = "password";
    icon.classList.remove("fa-eye-slash"); icon.classList.add("fa-eye");
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const email = document.getElementById("loginEmail").value;
  const password = document.getElementById("loginPassword").value;
  try {
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || 'Login failed');
    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user || { email }));
  } catch(e) {
    localStorage.setItem('amg_token', 'demo-token');
    localStorage.setItem('amg_user', JSON.stringify({ email, fullName: email.split('@')[0] }));
  }
  window.location.href = 'dashboard.html';
}

async function handleSignup(event) {
  event.preventDefault();
  const body = {
    fullName: document.getElementById('signupName').value,
    email: document.getElementById('signupEmail').value,
    phone: document.getElementById('signupPhone').value,
    password: document.getElementById('signupPassword').value
  };
  try {
    const res = await fetch(`${API_BASE}/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) return alert(data.error || 'Signup failed');
    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user || body));
  } catch(e) {
    localStorage.setItem('amg_token', 'demo-token');
    localStorage.setItem('amg_user', JSON.stringify(body));
  }
  window.location.href = 'dashboard.html';
}

function forgotPassword() { alert("Password recovery will be connected to backend."); }
function biometricLogin() { alert("Fingerprint login will use device biometrics. For now, sign in with password."); }
function openQuickPurchase(service) { window.location.href = `quick-purchase.html?service=${service}`; }

document.getElementById("themeButton")?.addEventListener("click", function() {
  alert("AMG Light/Dark theme switching will be enabled here.");
});

/* ============ DRAGGABLE WHATSAPP ============ */
(function() {
  const drag = document.getElementById('waDrag');
  const link = document.getElementById('waLink');
  if (!drag) return;

  // Restore last position
  const saved = JSON.parse(localStorage.getItem('amg_wa_pos') || 'null');
  if (saved) { drag.style.left = saved.x + 'px'; drag.style.top = saved.y + 'px'; }

  let isDragging = false, moved = false;
  let startX = 0, startY = 0, origX = 0, origY = 0;

  function getXY(e) {
    const t = e.touches ? e.touches[0] : e;
    return { x: t.clientX, y: t.clientY };
  }

  function onStart(e) {
    isDragging = true; moved = false;
    const p = getXY(e);
    startX = p.x; startY = p.y;
    origX = drag.offsetLeft; origY = drag.offsetTop;
    drag.style.transition = 'none';
  }
  function onMove(e) {
    if (!isDragging) return;
    const p = getXY(e);
    const dx = p.x - startX, dy = p.y - startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true;
    if (!moved) return;
    e.preventDefault();
    let nx = origX + dx, ny = origY + dy;
    // Keep inside screen
    nx = Math.max(8, Math.min(window.innerWidth - 70, nx));
    ny = Math.max(8, Math.min(window.innerHeight - 70, ny));
    drag.style.left = nx + 'px'; drag.style.top = ny + 'px';
  }
  function onEnd(e) {
    if (!isDragging) return;
    isDragging = false;
    drag.style.transition = '';
    // If it was a drag, don't open WhatsApp
    if (moved) {
      e.preventDefault();
      localStorage.setItem('amg_wa_pos', JSON.stringify({ x: drag.offsetLeft, y: drag.offsetTop }));
      // Snap to nearest side
      const mid = window.innerWidth / 2;
      const targetX = drag.offsetLeft < mid ? 14 : window.innerWidth - 76;
      drag.style.transition = 'left 0.25s ease';
      drag.style.left = targetX + 'px';
      localStorage.setItem('amg_wa_pos', JSON.stringify({ x: targetX, y: drag.offsetTop }));
      setTimeout(() => drag.style.transition = '', 300);
    }
  }

  // Touch
  drag.addEventListener('touchstart', onStart, { passive: true });
  drag.addEventListener('touchmove', onMove, { passive: false });
  drag.addEventListener('touchend', onEnd);
  // Mouse (desktop test)
  drag.addEventListener('mousedown', onStart);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onEnd);
  // Block click if dragged
  link.addEventListener('click', (e) => { if (moved) { e.preventDefault(); moved = false; } });
})();