// frontend/js/dashboard.js - AMG Dashboard

let balanceVisible = true;
let realBalance = 250.00;

document.addEventListener('DOMContentLoaded', () => {
  // Render cached identity immediately; fetch independent dashboard data in parallel.
  loadUser();
  Promise.allSettled([loadWallet(), loadTransactions()]);
});

function loadUser() {
  const user = JSON.parse(localStorage.getItem('amg_user') || 'null');
  if (!user) return;
  const name = user.fullName || user.name || user.email?.split('@')[0] || 'Kwame';
  const h1 = document.getElementById('welcomeName');
  if (h1) h1.textContent = `Hello, ${name}! 👋`;
  const mini = document.getElementById('profileMini');
  if (mini) mini.textContent = name.split(' ').map(w => w[0]).join('').slice(0,2).toUpperCase();
}

async function loadWallet() {
  try {
    const res = await fetch(`${API_BASE}/wallet/me`, {
      headers: { 'Authorization': 'Bearer ' + localStorage.getItem('amg_token') }
    });
    const data = await res.json();
    if (data.balance !== undefined) {
      realBalance = Number(data.balance);
      if (balanceVisible) document.getElementById('walletBalance').textContent = `GH₵ ${realBalance.toFixed(2)}`;
    }
    if (data.totalSpent !== undefined) {
      const el = document.getElementById('statSpent');
      if (el) el.textContent = `GH₵ ${Number(data.totalSpent).toFixed(0)}`;
    }
  } catch(e) {}
}

async function loadTransactions() {
  try {
    const res = await fetch(`${API_BASE}/transactions/me`);
    const data = await res.json();
    if (!data.transactions?.length) return;
    const list = document.getElementById('transactionsList');
    list.innerHTML = data.transactions.slice(0,3).map(t => `
      <div class="transaction">
        <div class="transaction-icon"><i class="fa-solid fa-database"></i></div>
        <div class="transaction-info"><h4>${t.title}</h4><p>${t.date}</p></div>
        <div class="transaction-amount"><strong>- GH₵ ${t.amount}</strong><span>${t.status}</span></div>
      </div>
    `).join('');
    const stat = document.getElementById('statTxns');
    if (stat && data.summary) stat.textContent = data.summary.count;
  } catch(e) {}
}

function toggleBalance() {
  const balance = document.getElementById("walletBalance");
  const icon = document.getElementById("balanceEye");
  if (balanceVisible) {
    balance.textContent = "GH₵ ••••••";
    icon.className = "fa-solid fa-eye-slash";
    balanceVisible = false;
  } else {
    balance.textContent = `GH₵ ${realBalance.toFixed(2)}`;
    icon.className = "fa-solid fa-eye";
    balanceVisible = true;
  }
}

function addMoney() { window.location.href = 'wallet.html'; }
function withdrawMoney() { window.location.href = 'wallet.html'; }

function openService(service) {
  const map = {
    data: 'data', airtime: 'airtime', electricity: 'electricity',
    checker: 'checker', tv: 'tv', mashup: 'mashup',
    'Buy Data': 'data', 'Buy Airtime': 'airtime', 'Electricity': 'electricity',
    'Exam Results': 'checker', 'TV Subscription': 'tv', 'Internet': 'mashup'
  };
  const key = map[service] || 'data';
  window.location.href = `quick-purchase.html?service=${key}`;
}

function navigateTo(page) {
  const pages = {
    dashboard: 'dashboard.html',
    services: 'services.html',
    wallet: 'wallet.html',
    transactions: 'transactions.html',
    profile: 'profile.html',
    notifications: 'dashboard.html',
    support: 'https://whatsapp.com/channel/0029VbB34lt47XeGmG2Oof0m'
  };
  if (page === 'dashboard') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if (pages[page]) window.location.href = pages[page];
}

function showNotifications() { alert("You have 1 new AMG notification."); }

function logout() {
  if (confirm("Are you sure you want to logout?")) {
    localStorage.removeItem('amg_token');
    localStorage.removeItem('amg_user');
    window.location.href = "index.html";
  }
}