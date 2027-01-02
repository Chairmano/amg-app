// frontend/js/services.js - AMG Services

function goTo(page) { window.location.href = page; }

function openService(service) {
  const map = {
    data: 'data', airtime: 'airtime', electricity: 'electricity',
    results: 'checker', checker: 'checker', tv: 'tv',
    internet: 'mashup', mashup: 'mashup',
    water: 'electricity', education: 'checker'
  };
  const key = map[service] || 'data';
  if (service === 'water' || service === 'education') {
    alert(service + ' is coming soon. For now, showing available services.');
  }
  window.location.href = `quick-purchase.html?service=${key}`;
}

function filterServices(category, button) {
  const cards = document.querySelectorAll(".service-card");
  const buttons = document.querySelectorAll(".filter-btn");
  buttons.forEach(btn => btn.classList.remove("active"));
  button.classList.add("active");
  let visibleCount = 0;
  cards.forEach(card => {
    const cardCategory = card.dataset.category;
    if (category === "all" || cardCategory === category) {
      card.style.display = "block"; visibleCount++;
    } else {
      card.style.display = "none";
    }
  });
  document.getElementById("serviceCount").textContent = visibleCount + " Services";
}

function searchServices() {
  const searchInput = document.getElementById("serviceSearch").value.toLowerCase();
  const cards = document.querySelectorAll(".service-card");
  let visibleCount = 0;
  cards.forEach(card => {
    const serviceName = card.dataset.name.toLowerCase();
    if (serviceName.includes(searchInput)) {
      card.style.display = "block"; visibleCount++;
    } else {
      card.style.display = "none";
    }
  });
  document.getElementById("serviceCount").textContent = visibleCount + " Services";
}

function showNotification() { if (window.AMGNotifications) window.AMGNotifications.open(); }
function openWhatsApp() { window.open("https://whatsapp.com/channel/0029VbB34lt47XeGmG2Oof0m", "_blank"); }
function logout() {
  if (confirm("Are you sure you want to logout?")) {
    localStorage.removeItem('amg_token');
    localStorage.removeItem('amg_user');
    window.location.href = "index.html";
  }
}