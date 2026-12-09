// frontend/js/profile.js

document.addEventListener('DOMContentLoaded', () => {
  loadProfile();
  setupToggles();
});

async function loadProfile() {
  const saved = JSON.parse(localStorage.getItem('amg_user') || 'null');
  let user = saved;
  try {
    const res = await fetch(`${API_BASE}/profile/me`, {
      headers: { 'Authorization': 'Bearer ' + localStorage.getItem('amg_token') }
    });
    if (res.ok) user = await res.json();
  } catch(e) {}
  if (!user) return;

  const name = user.fullName || user.name || 'Kofi Mensah';
  const initials = name.split(' ').map(w => w[0]).join('').slice(0,2).toUpperCase();
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  set('profileName', name);
  set('profileAvatar', initials);
  set('infoName', name);
  set('infoEmail', user.email || 'kofi@gmail.com');
  set('infoPhone', user.phone || '+233 55 123 4567');
  set('profileId', 'AMG ID: ' + (user.amgId || 'AMG202600023'));
  const mini = document.getElementById('miniAvatar'); if (mini) mini.textContent = initials;
  if (user.balance !== undefined) set('walletBalance', `GH₵${Number(user.balance).toFixed(2)}`);
}

function setupToggles() {
  document.querySelectorAll('.switch input').forEach(input => {
    input.addEventListener('change', () => {
      const label = input.closest('.security')?.querySelector('strong')?.textContent || 'pref';
      localStorage.setItem('amg_pref_' + label, input.checked);
    });
  });
}

function showNotification() { alert("You have 1 new AMG notification."); }

function openLogout() {
  const modal = document.getElementById("logoutModal");
  if (modal) modal.style.display = "flex";
}

const logoutBtn = document.querySelector(".logout-button");
const modal = document.getElementById("logoutModal");
const cancelBtn = document.querySelector(".cancel-btn");
const confirmBtn = document.querySelector(".confirm-btn");
if (logoutBtn) logoutBtn.onclick = openLogout;
if (cancelBtn) cancelBtn.onclick = () => { modal.style.display = "none"; };
if (confirmBtn) confirmBtn.onclick = () => {
  localStorage.removeItem('amg_token');
  localStorage.removeItem('amg_user');
  window.location.href = "index.html";
};
window.onclick = (e) => { if (e.target == modal) modal.style.display = "none"; };

document.querySelector(".edit-btn")?.addEventListener('click', () => {
  const newName = prompt('Enter new full name:', document.getElementById('infoName')?.textContent || '');
  if (!newName) return;
  const user = JSON.parse(localStorage.getItem('amg_user') || '{}');
  user.fullName = newName;
  localStorage.setItem('amg_user', JSON.stringify(user));
  loadProfile();
  alert('Profile updated!');
});

document.querySelectorAll('.security button').forEach(btn => {
  btn.addEventListener('click', () => {
    const label = btn.closest('.security').querySelector('strong').textContent;
    alert(label + ' will open change form. Backend route /api/profile/change-' + label.toLowerCase().replace(' ','-'));
  });
});

document.querySelectorAll(".support-btn").forEach(btn => {
  btn.addEventListener('click', () => {
    const text = btn.textContent.trim();
    if (text.includes('WhatsApp')) window.open("https://wa.me/233000000000", "_blank");
    else alert(text + ' - coming soon');
  });
});