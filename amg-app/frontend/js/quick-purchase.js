// frontend/js/quick-purchase.js - AMG Guest Checkout

/* YOUR SELLING PRICES - change in Admin later */
const AMG_PRICES = {
  data: {
    YELLO: { "1": 5.50, "2": 10.50, "5": 26.00, "10": 49.00, "15": 71.00, "20": 94.00 },
    TELECEL: { "1": 5.50, "2": 10.50, "5": 26.00, "10": 49.00 },
    AT_PREMIUM: { "1": 5.00, "2": 9.50, "5": 24.00, "10": 46.00 }
  },
  airtime: {
    YELLO: { "5": 5.25, "10": 10.50, "20": 21.00, "50": 52.50, "100": 105.00 },
    TELECEL: { "5": 5.25, "10": 10.50, "20": 21.00, "50": 52.50 },
    AT_PREMIUM: { "5": 5.25, "10": 10.50, "20": 21.00, "50": 52.50 }
  },
  checker: { WAEC: 20.00, BECE: 20.00 },
  mashup: [
    { comboCost: 10, price: 16.00, title: 'MashUp ₵10', detail: '0.5GB • 176 MTN mins • 22 Off-net • 45 SMS' },
    { comboCost: 20, price: 26.00, title: 'MashUp ₵20', detail: '1.1GB • 300 MTN mins • 40 Off-net • 80 SMS' },
    { comboCost: 40, price: 48.00, title: 'MashUp ₵40', detail: '1.8GB • 600 MTN mins • 80 Off-net • 150 SMS' },
    { comboCost: 50, price: 58.00, title: 'MashUp ₵50', detail: '1.2GB • 900 MTN mins • 120 Off-net • 200 SMS' },
    { comboCost: 100, price: 112.00, title: 'MashUp ₵100', detail: '7.9GB • 1500 MTN mins • 200 Off-net • 300 SMS' },
  ]
};

let selectedService = 'data';
let selectedBundle = null;
let selectedChecker = 'WAEC';

const bundleList = document.getElementById('bundleList');
const totalPriceEl = document.getElementById('totalPrice');
const statusMsg = document.getElementById('statusMsg');

function setService(service) {
  selectedService = service;
  selectedBundle = null;
  if (totalPriceEl) totalPriceEl.textContent = 'GH₵ 0.00';
  document.querySelectorAll('#serviceTabs button').forEach(b => {
    b.classList.toggle('active', b.dataset.service === service);
  });
  const isChecker = service === 'checker';
  document.getElementById('checkerGroup').style.display = isChecker ? 'block' : 'none';
  document.getElementById('networkGroup').style.display = isChecker ? 'none' : 'block';
  const titles = {
    data: ['Quick Purchase', 'No account needed. Pay & get it instantly.'],
    mashup: ['MTN MashUp', 'Data + Minutes + SMS, valid 30 days.'],
    checker: ['Exam Checker', 'WAEC / BECE checker - Serial + PIN delivered instantly.'],
    airtime: ['Buy Airtime', 'Instant top-up to any network.']
  };
  const t = titles[service] || titles.data;
  document.getElementById('qpTitle').textContent = t[0];
  document.getElementById('qpSubtitle').textContent = t[1];
  document.getElementById('bundleLabel').textContent = service === 'checker' ? 'Select Exam Type' : service === 'mashup' ? 'Select MashUp Package' : 'Select Bundle';
  document.getElementById('phoneHint').textContent = service === 'checker' ? 'Serial + PIN will be shown here + sent to this number.' : 'Enter the number to receive the bundle.';
  renderBundles();
}

function renderBundles() {
  if (!bundleList) return;
  bundleList.innerHTML = '';
  const network = document.getElementById('network').value;

  if (selectedService === 'checker') {
    ['WAEC', 'BECE'].forEach(type => {
      const div = document.createElement('div');
      div.className = 'bundle-item' + (type === selectedChecker ? ' selected' : '');
      div.innerHTML = `<div class="bundle-main"><b>${type} Result Checker</b><span>Serial + PIN • Instant</span></div><span class="bundle-price">GH₵ ${AMG_PRICES.checker[type].toFixed(2)}</span>`;
      div.onclick = () => { selectedChecker = type; selectedBundle = { type, price: AMG_PRICES.checker[type] }; selectUI(div); };
      bundleList.appendChild(div);
    });
    // Auto-select WAEC
    if (!selectedBundle) { selectedBundle = { type: selectedChecker, price: AMG_PRICES.checker[selectedChecker] }; if (totalPriceEl) totalPriceEl.textContent = `GH₵ ${selectedBundle.price.toFixed(2)}`; }
    return;
  }

  if (selectedService === 'mashup') {
    AMG_PRICES.mashup.forEach(pkg => {
      const div = document.createElement('div');
      div.className = 'bundle-item';
      div.innerHTML = `<div class="bundle-main"><b>${pkg.title}</b><span>${pkg.detail} • 30 days</span></div><span class="bundle-price">GH₵ ${pkg.price.toFixed(2)}</span>`;
      div.onclick = () => { selectedBundle = { comboCost: pkg.comboCost, price: pkg.price, title: pkg.title }; selectUI(div); };
      bundleList.appendChild(div);
    });
    return;
  }

  const prices = AMG_PRICES[selectedService]?.[network] || {};
  const label = selectedService === 'airtime' ? 'Airtime' : 'GB';
  Object.entries(prices).forEach(([val, price]) => {
    const div = document.createElement('div');
    div.className = 'bundle-item';
    const name = selectedService === 'airtime' ? `GH₵ ${val} Airtime` : `${val}GB - ${network}`;
    const sub = selectedService === 'airtime' ? `${network} • Instant` : `${network} • No Expiry / Standard`;
    div.innerHTML = `<div class="bundle-main"><b>${name}</b><span>${sub}</span></div><span class="bundle-price">GH₵ ${price.toFixed(2)}</span>`;
    div.onclick = () => {
      selectedBundle = selectedService === 'airtime' ? { airtimeAmount: val, price } : { capacity: val, price };
      selectUI(div);
    };
    bundleList.appendChild(div);
  });
}

function selectUI(el) {
  document.querySelectorAll('.bundle-item').forEach(i => i.classList.remove('selected'));
  el.classList.add('selected');
  if (totalPriceEl && selectedBundle) totalPriceEl.textContent = `GH₵ ${selectedBundle.price.toFixed(2)}`;
}

// Tabs
document.querySelectorAll('#serviceTabs button').forEach(btn => {
  btn.onclick = () => setService(btn.dataset.service);
});

// Checker toggle
document.querySelectorAll('.checker-toggle button').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.checker-toggle button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedChecker = btn.dataset.checker;
    selectedBundle = { type: selectedChecker, price: AMG_PRICES.checker[selectedChecker] };
    renderBundles();
  };
});

document.getElementById('network')?.addEventListener('change', renderBundles);

// Init from URL: ?service=data / mashup / checker / airtime
const urlService = new URLSearchParams(location.search).get('service');
if (urlService && ['data','mashup','checker','airtime'].includes(urlService)) {
  setService(urlService);
} else {
  setService('data');
}

// Pay
document.getElementById('payBtn')?.addEventListener('click', async () => {
  const phone = document.getElementById('phone').value.trim();
  if (!phone || phone.length !== 10 || !phone.startsWith('0')) { statusMsg.textContent = 'Enter valid 10-digit number starting with 0'; return; }
  if (!selectedBundle) { statusMsg.textContent = 'Select a bundle first'; return; }
  statusMsg.textContent = 'Opening Paystack...';
  const btn = document.getElementById('payBtn'); btn.disabled = true;
  try {
    const res = await fetch(`${API_BASE}/paystack/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, bundle: selectedBundle, service: selectedService, network: document.getElementById('network').value })
    });
    const data = await res.json();
    if (data.authorization_url) { window.location.href = data.authorization_url; return; }
    // Demo fallback: simulate success so you can test UI without backend
    statusMsg.textContent = 'Demo: Paystack would open for GH₵ ' + selectedBundle.price.toFixed(2);
    // In production, after Paystack verify, backend calls /api/buy-data etc. and returns serial/pin
    // showResult({ reference: 'AMG-DEMO-123', serialNumber: 'WEC2024ABC123', pin: '1234567890' });
  } catch(e) {
    statusMsg.textContent = 'Could not start payment. Check backend is running.';
  } finally { btn.disabled = false; }
});

function showResult(data) {
  document.getElementById('resultCard').style.display = 'block';
  document.getElementById('resultRef').textContent = data.reference || '-';
  if (data.serialNumber) {
    document.getElementById('checkerResult').style.display = 'block';
    document.getElementById('resultSerial').textContent = data.serialNumber;
    document.getElementById('resultPin').textContent = data.pin;
    document.getElementById('resultText').textContent = 'Your Exam Checker is ready. Save your Serial + PIN.';
  } else {
    document.getElementById('resultText').textContent = 'Your bundle has been delivered to ' + document.getElementById('phone').value;
  }
  document.getElementById('resultCard').scrollIntoView({ behavior: 'smooth' });
}

function copyChecker() {
  const text = `Serial: ${document.getElementById('resultSerial').textContent}\nPIN: ${document.getElementById('resultPin').textContent}`;
  navigator.clipboard?.writeText(text).then(() => alert('Copied!'));
}