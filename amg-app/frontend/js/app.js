// js/app.js - ONLY job: login / signup / page logic for index.html
document.addEventListener('DOMContentLoaded', async () => {
  // Validate token with backend BEFORE auto-login
  // Old dead token from old DB will fail here, then we delete it and stay on login - no loop
  const token = localStorage.getItem('amg_token');
  const user = getUser();
  if(token && user && !isDemoUser(user)){
    try{
      const me = await apiGet('/auth/me');
      if(me.user && !isDemoUser(me.user)){
        localStorage.setItem('amg_user', JSON.stringify(me.user));
        window.location.href = 'dashboard.html';
        return;
      }
    }catch(e){
      // Token dead - delete it once, stay on login
      if(e.message === 'UNAUTHORIZED'){
        localStorage.removeItem('amg_token');
        localStorage.removeItem('amg_user');
      }
    }
  } else if(token && isDemoUser(user)){
    localStorage.removeItem('amg_token');
    localStorage.removeItem('amg_user');
  }
});

function showSignupForm(){
  document.getElementById('loginCard').style.display = 'none';
  document.getElementById('signupCard').style.display = 'block';
}
function showLoginForm(){
  document.getElementById('signupCard').style.display = 'none';
  document.getElementById('loginCard').style.display = 'block';
}

function togglePassword(inputId, btn){
  const input = document.getElementById(inputId);
  const icon = btn.querySelector('i');
  if(input.type === 'password'){
    input.type = 'text';
    icon.className = 'fa-regular fa-eye-slash';
  } else {
    input.type = 'password';
    icon.className = 'fa-regular fa-eye';
  }
}

function forgotPassword(){
  alert('Forgot password coming soon. Please contact AMG support on WhatsApp.');
}

function openQuickPurchase(service){
  window.location.href = 'quick-purchase.html?service=' + (service || 'data');
}

async function handleLogin(event){
  event.preventDefault();
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const password = document.getElementById('loginPassword').value;
  const btn = event.target.querySelector('.signin-btn');
  if(!email || !password){ alert('Please enter email and password'); return; }
  const oldText = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Signing in...';
  try{
    const data = await apiPost('/auth/login', { email, password }, false);
    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user));
    window.location.href = 'dashboard.html';
  }catch(e){
    alert(e.message === 'UNAUTHORIZED' ? 'Wrong email or password' : e.message);
    btn.disabled = false; btn.innerHTML = oldText;
  }
}

async function handleSignup(event){
  event.preventDefault();
  const fullName = document.getElementById('signupName').value.trim();
  const email = document.getElementById('signupEmail').value.trim().toLowerCase();
  const phone = document.getElementById('signupPhone').value.trim();
  const password = document.getElementById('signupPassword').value;
  const btn = event.target.querySelector('.signin-btn');
  if(!fullName || !email || !phone || !password){ alert('All fields are required'); return; }
  if(password.length < 6){ alert('Password must be at least 6 characters'); return; }
  const oldText = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Creating account...';
  try{
    const data = await apiPost('/auth/register', { fullName, email, phone, password }, false);
    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user));
    window.location.href = 'dashboard.html';
  }catch(e){
    alert(e.message);
    btn.disabled = false; btn.innerHTML = oldText;
  }
}