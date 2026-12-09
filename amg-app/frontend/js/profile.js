// frontend/js/profile.js
// ONLY job: profile page logic - load real user, edit, password, logout
// No hardcoded names, emails, phones, or AMG IDs. Ever.

const API_BASE = 'https://amg-app-1.onrender.com/api';

document.addEventListener('DOMContentLoaded', () => {
  loadProfile();
  loadWalletSummary();
  setupToggles();
  setupLogoutModal();
  setupEditButton();
  setupSecurityButtons();
  setupSupportButtons();
});

// Demo only = demo@amg.com. Never check name - Kofi / Kwame are real names.
function isDemoUser(u){
  if(!u) return true;
  return String(u.email || '').toLowerCase() === 'demo@amg.com' || u.id === 'demo-user';
}

function getToken(){
  return localStorage.getItem('amg_token');
}

function getCachedUser(){
  try{ return JSON.parse(localStorage.getItem('amg_user') || 'null'); }
  catch(e){ return null; }
}

async function loadProfile(){
  if(!getToken()){
    window.location.href = 'index.html';
    return;
  }

  // 1. Show cached REAL user instantly
  const cached = getCachedUser();
  if(cached && !isDemoUser(cached)) renderProfile(cached);

  // 2. Refresh from Postgres - truth
  try{
    const res = await fetch(`${API_BASE}/profile/me`, {
      headers: { 'Authorization': 'Bearer ' + getToken() }
    });
    if(res.ok){
      const data = await res.json();
      const user = data.user || data; // backend returns { user: {...} }
      if(user && !isDemoUser(user)){
        localStorage.setItem('amg_user', JSON.stringify(user));
        renderProfile(user);
        return;
      }
    }
    if(res.status === 401){
      // Fallback to /auth/me
      const res2 = await fetch(`${API_BASE}/auth/me`, {
        headers: { 'Authorization': 'Bearer ' + getToken() }
      });
      if(res2.ok){
        const d2 = await res2.json();
        const user2 = d2.user || d2;
        if(user2 && !isDemoUser(user2)){
          localStorage.setItem('amg_user', JSON.stringify(user2));
          renderProfile(user2);
        }
      }
    }
  }catch(e){}
}

function renderProfile(user){
  if(!user || isDemoUser(user)) return;

  // No fallback to Kofi / kofi@gmail.com / fake phone / fake AMG ID
  // If backend didn't send it, show Loading... / --, never a fake person
  const name = String(user.fullName || user.full_name || user.name || '').trim();
  const email = String(user.email || '').trim();
  const phone = String(user.phone || '').trim();
  const amgId = String(user.amgId || user.amg_id || user.id || '').trim();

  const initials = name ? name.split(' ').map(w => w[0]).join('').slice(0,2).toUpperCase() : '--';
  const set = (id, val) => { const el = document.getElementById(id); if(el) el.textContent = val; };

  if(name) set('profileName', name);
  set('profileAvatar', initials);
  if(name) set('infoName', name);
  if(email) set('infoEmail', email);
  if(phone) set('infoPhone', phone);
  if(amgId) set('profileId', 'AMG ID: ' + amgId);

  const mini = document.getElementById('miniAvatar');
  if(mini) mini.textContent = initials;

  // Member since from real createdAt
  const since = user.createdAt || user.created_at;
  if(since){
    set('infoSince', new Date(since).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }));
    const passEl = document.getElementById('passUpdated');
    if(passEl) passEl.textContent = 'Since ' + new Date(since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // Fill edit form if it exists
  const editName = document.getElementById('editName');
  if(editName) editName.value = name;
  const editPhone = document.getElementById('editPhone');
  if(editPhone) editPhone.value = phone;
}

async function loadWalletSummary(){
  // Wallet - real numbers from /wallet/me, starts at 0.00
  try{
    const res = await fetch(`${API_BASE}/wallet/me`, {
      headers: { 'Authorization': 'Bearer ' + getToken() }
    });
    if(res.ok){
      const d = await res.json();
      const fmt = (n) => `GH₵ ${Number(n || 0).toFixed(2)}`;
      const set = (id, val) => { const el = document.getElementById(id); if(el) el.textContent = val; };
      set('walletBalance', fmt(d.balance));
      set('walletDeposits', fmt(d.totalDeposits));
      set('walletSpent', fmt(d.totalSpent));
    }
  }catch(e){}

  // Transactions count - real count from /transactions/me
  try{
    const res = await fetch(`${API_BASE}/transactions/me`, {
      headers: { 'Authorization': 'Bearer ' + getToken() }
    });
    if(res.ok){
      const d = await res.json();
      const list = d.transactions || [];
      const el = document.getElementById('walletTxns');
      if(el) el.textContent = String(list.length);
    }
  }catch(e){}
}

function setupToggles(){
  document.querySelectorAll('.switch input').forEach(input => {
    // Restore saved preference
    const label = input.closest('.security')?.querySelector('strong')?.textContent || input.closest('.sec-row')?.querySelector('b')?.textContent || 'pref';
    const saved = localStorage.getItem('amg_pref_' + label);
    if(saved !== null) input.checked = saved === 'true';
    input.addEventListener('change', () => {
      localStorage.setItem('amg_pref_' + label, input.checked);
    });
  });
  // New toggle style (.toggle buttons)
  document.querySelectorAll('.toggle').forEach(btn => {
    btn.addEventListener('click', () => btn.classList.toggle('on'));
  });
}

function showNotification(){
  alert("You have 1 new AMG notification.");
}

function setupLogoutModal(){
  const logoutBtn = document.querySelector(".logout-button") || document.querySelector(".logout-btn");
  const modal = document.getElementById("logoutModal");
  const cancelBtn = document.querySelector(".cancel-btn");
  const confirmBtn = document.querySelector(".confirm-btn");

  if(logoutBtn){
    logoutBtn.onclick = () => {
      if(modal) modal.style.display = "flex";
      else doLogout();
    };
  }
  if(cancelBtn) cancelBtn.onclick = () => { if(modal) modal.style.display = "none"; };
  if(confirmBtn) confirmBtn.onclick = () => doLogout();
  window.addEventListener('click', (e) => { if(modal && e.target === modal) modal.style.display = "none"; });
}

function doLogout(){
  localStorage.removeItem('amg_token');
  localStorage.removeItem('amg_user');
  window.location.href = "index.html";
}

function setupEditButton(){
  const editBtn = document.querySelector(".edit-btn");
  if(!editBtn) return;

  // If page has inline edit form (new profile.html), toggle it
  // If page is old style (prompt), use real API update, not just localStorage
  editBtn.addEventListener('click', async () => {
    const form = document.getElementById('editForm');
    if(form){
      form.style.display = form.style.display === 'block' ? 'none' : 'block';
      return;
    }
    // Old style: prompt, but save to backend, not just localStorage
    const currentName = document.getElementById('infoName')?.textContent || '';
    const currentPhone = document.getElementById('infoPhone')?.textContent || '';
    const newName = prompt('Enter new full name:', currentName);
    if(!newName) return;
    const newPhone = prompt('Enter new phone number:', currentPhone);
    if(!newPhone) return;
    try{
      const res = await fetch(`${API_BASE}/profile/me`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
        body: JSON.stringify({ fullName: newName.trim(), phone: newPhone.trim() })
      });
      const data = await res.json();
      if(!res.ok) throw new Error(data.error || 'Update failed');
      if(data.user){
        localStorage.setItem('amg_user', JSON.stringify(data.user));
        renderProfile(data.user);
      }
      alert('Profile updated!');
    }catch(e){ alert(e.message); }
  });
}

function setupSecurityButtons(){
  // Password Change button - real form, not alert
  document.querySelectorAll('.security button, .sec-row button').forEach(btn => {
    const label = (btn.closest('.security')?.querySelector('strong')?.textContent || btn.closest('.sec-row')?.querySelector('b')?.textContent || '').trim();
    if(label.toLowerCase() === 'password'){
      btn.addEventListener('click', () => {
        const form = document.getElementById('passForm');
        if(form){
          form.style.display = form.style.display === 'block' ? 'none' : 'block';
          return;
        }
        // Fallback if no inline form: use prompts + real API
        changePasswordPrompt();
      });
    }
  });
}

async function changePasswordPrompt(){
  const currentPassword = prompt('Enter current password:');
  if(!currentPassword) return;
  const newPassword = prompt('Enter new password (min 6 chars):');
  if(!newPassword) return;
  const confirm = prompt('Confirm new password:');
  if(newPassword !== confirm){ alert('Passwords do not match'); return; }
  await doChangePassword(currentPassword, newPassword);
}

async function doChangePassword(currentPassword, newPassword){
  try{
    const res = await fetch(`${API_BASE}/profile/password`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
      body: JSON.stringify({ currentPassword, newPassword })
    });
    const data = await res.json();
    if(!res.ok) throw new Error(data.error || 'Failed');
    alert('Password changed! Please login again with new password.');
    doLogout();
  }catch(e){ alert(e.message); }
}

// For inline passForm in new profile.html
async function changePassword(){
  const cur = document.getElementById('curPass')?.value;
  const nw = document.getElementById('newPass')?.value;
  const conf = document.getElementById('confirmPass')?.value;
  if(!cur || !nw || !conf){ alert('Fill all 3 fields'); return; }
  if(nw.length < 6){ alert('New password must be at least 6 characters'); return; }
  if(nw !== conf){ alert('New passwords do not match'); return; }
  await doChangePassword(cur, nw);
}

function setupSupportButtons(){
  document.querySelectorAll(".support-btn").forEach(btn => {
    btn.addEventListener('click', () => {
      const text = btn.textContent.trim();
      if(text.toLowerCase().includes('whatsapp')) window.open("https://wa.me/233000000000", "_blank");
      else alert(text + ' - coming soon');
    });
  });
}

// Expose for inline onclick in HTML
window.changePassword = changePassword;
window.togglePassForm = function(){
  const f = document.getElementById('passForm');
  if(f) f.style.display = f.style.display === 'block' ? 'none' : 'block';
};
window.showNotification = showNotification;