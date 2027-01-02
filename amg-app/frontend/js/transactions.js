// frontend/js/transactions.js - AMG Transactions

document.addEventListener('DOMContentLoaded', loadTransactions);

async function loadTransactions() {
  try {
    const res = await fetch(`${API_BASE}/transactions/me`, {
      headers: { 'Authorization': 'Bearer ' + localStorage.getItem('amg_token') }
    });
    const data = await res.json();
    if (data.summary) {
      const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
      set('summaryIn', `GH₵ ${Number(data.summary.totalIn).toFixed(2)}`);
      set('summaryOut', `GH₵ ${Number(data.summary.totalOut).toFixed(2)}`);
      set('summaryCount', data.summary.count);
    }
    if (data.transactions?.length) renderTransactions(data.transactions);
  } catch(e) { /* keep 7 hardcoded demo rows */ }
}

function renderTransactions(list) {
  const tbody = document.getElementById('transactionBody');
  if (!tbody) return;
  const iconMap = {
    deposit: ['arrow-down', 'deposit'],
    data: ['database', 'data'],
    airtime: ['phone', 'airtime'],
    electricity: ['bolt', 'electricity'],
    results: ['graduation-cap', 'results'],
    checker: ['graduation-cap', 'results'],
  };
  tbody.innerHTML = list.map(t => {
    const [icon, cls] = iconMap[t.type] || ['database', 'data'];
    const isPositive = t.amount > 0;
    const label = t.status === 'success' ? 'Successful' : t.status;
    return `
    <tr class="transaction-row" data-type="${t.type}" data-status="${t.status}" data-date="${t.dateGroup || 'month'}">
      <td><div class="service-cell"><div class="service-icon ${cls}"><i class="fa-solid fa-${icon}"></i></div>
        <div class="service-name"><strong>${t.title}</strong><span>${t.subtitle || ''}</span></div></div></td>
      <td><span class="reference">${t.reference}</span></td>
      <td>${t.date}<br><span style="color:#77718f;font-size:7px;">${t.time || ''}</span></td>
      <td><span class="amount ${isPositive ? 'positive' : 'negative'}">${isPositive ? '+' : '-'}GH₵ ${Math.abs(t.amount).toFixed(2)}</span></td>
      <td><span class="status ${t.status}">${label}</span></td>
      <td><button class="details-button" onclick="openDetails('${t.title}','${t.subtitle || ''}','${t.reference}','${t.date} ${t.time || ''}','${isPositive ? '+' : '-'}GH₵ ${Math.abs(t.amount).toFixed(2)}','${label}')"><i class="fa-solid fa-eye"></i></button></td>
    </tr>`;
  }).join('');
  updateCount(list.length);
}

function updateCount(n) {
  const el = document.getElementById('resultCount');
  if (el) el.textContent = `Showing ${n} transaction${n !== 1 ? 's' : ''}`;
}

function goTo(page) { window.location.href = page; }

function filterTransactions() {
  const search = document.getElementById("searchInput").value.toLowerCase();
  const type = document.getElementById("typeFilter").value;
  const status = document.getElementById("statusFilter").value;
  const date = document.getElementById("dateFilter").value;
  const rows = document.querySelectorAll(".transaction-row");
  let visibleCount = 0;
  rows.forEach(row => {
    const text = row.innerText.toLowerCase();
    const visible = text.includes(search)
      && (type === "all" || row.dataset.type === type)
      && (status === "all" || row.dataset.status === status)
      && (date === "all" || row.dataset.date === date);
    row.style.display = visible ? "" : "none";
    if (visible) visibleCount++;
  });
  updateCount(visibleCount);
}

function openDetails(service, description, reference, date, amount, status) {
  document.getElementById("detailService").textContent = service;
  document.getElementById("detailDescription").textContent = description;
  document.getElementById("detailReference").textContent = reference;
  document.getElementById("detailDate").textContent = date;
  document.getElementById("detailAmount").textContent = amount;
  document.getElementById("detailStatus").textContent = status;
  document.getElementById("transactionModal").classList.add("show");
  window._currentReceipt = { service, description, reference, date, amount, status };
}

function closeDetails() { document.getElementById("transactionModal").classList.remove("show"); }

document.getElementById("transactionModal")?.addEventListener("click", function(event) {
  if (event.target === this) closeDetails();
});

function downloadReceipt() {
  const r = window._currentReceipt;
  if (!r) return;
  const text = `AMG MULTI-DIGITAL SERVICES\nRECEIPT\n------------------------\nService: ${r.service}\nDescription: ${r.description}\nReference: ${r.reference}\nDate: ${r.date}\nAmount: ${r.amount}\nStatus: ${r.status}\n------------------------\nThank you for using AMG!`;
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `AMG-Receipt-${r.reference}.txt`;
  a.click(); URL.revokeObjectURL(url);
}

function showNotification() { alert("You have 1 new AMG notification."); }
function openWhatsApp() { window.open("https://whatsapp.com/channel/0029VbB34lt47XeGmG2Oof0m", "_blank"); }
function logout() {
  if (confirm("Are you sure you want to logout?")) {
    localStorage.removeItem('amg_token');
    localStorage.removeItem('amg_user');
    window.location.href = "index.html";
  }
}