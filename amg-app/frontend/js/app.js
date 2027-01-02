
// js/app.js - Login, signup and page logic for index.html

function showSignupForm() {
  document.getElementById('loginCard').style.display = 'none';
  document.getElementById('signupCard').style.display = 'block';
}

function showLoginForm() {
  document.getElementById('signupCard').style.display = 'none';
  document.getElementById('loginCard').style.display = 'block';
}

function togglePassword(inputId, btn) {
  const input = document.getElementById(inputId);
  const icon = btn.querySelector('i');

  if (input.type === 'password') {
    input.type = 'text';
    icon.className = 'fa-regular fa-eye-slash';
  } else {
    input.type = 'password';
    icon.className = 'fa-regular fa-eye';
  }
}

function forgotPassword() {
  const message = encodeURIComponent(
    'Hello AMG Support, I need help recovering access to my account.'
  );
  window.open(
    `mailto:amgappgh@gmail.com?subject=AMG%20Account%20Recovery&body=${message}`,
    '_blank',
    'noopener,noreferrer'
  );
}

function openQuickPurchase(service) {
  window.location.href =
    'quick-purchase.html?service=' + encodeURIComponent(service || 'data');
}

function getSubmitButton(form) {
  return (
    form.querySelector('button[type="submit"]') ||
    form.querySelector('.signin-btn') ||
    form.querySelector('.btn')
  );
}

async function handleLogin(event) {
  event.preventDefault();

  const emailInput = document.getElementById('loginEmail');
  const passwordInput = document.getElementById('loginPassword');

  const email = emailInput.value.trim().toLowerCase();
  const password = passwordInput.value;

  const form = event.currentTarget;
  const btn = getSubmitButton(form);

  if (!email || !password) {
    alert('Please enter your email or phone number and password.');
    return;
  }

  const oldText = btn ? btn.innerHTML : '';

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Signing in...';
  }
  window.AMGLoading?.show(
    'Signing you in',
    'Connecting securely and opening your AMG account…',
    { timeoutMs: 78000, slowAfterMs: 8000, slowMessage: 'Waking up AMG secure services. The first connection after inactivity can take a little longer…' }
  );

  try {
    const rememberMe = document.getElementById('rememberLogin')?.checked === true;
    const data = await apiPost('/auth/login', {
      email,
      password,
      rememberMe
    });

    if (!data.token || !data.user) {
      throw new Error('The server did not return valid login details.');
    }

    // Save the newly authenticated account.
    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user));

    // Remember me controls session duration as well as saved email.
    // Passwords are never stored.
    if (rememberMe) {
      localStorage.setItem('amg_saved_email', email);
    } else {
      localStorage.removeItem('amg_saved_email');
    }

    const destination =
      String(data.user.role || '').toLowerCase() === 'admin'
        ? 'admin/index.html'
        : 'dashboard.html';

    window.location.replace(destination);

  } catch (error) {
    window.AMGLoading?.hide({ immediate: true });
    if (error.message === 'UNAUTHORIZED') {
      alert('Incorrect email/phone number or password.');
    } else {
      alert(error.message || 'Unable to sign in. Please try again.');
    }

    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldText;
    }
  }
}

async function handleSignup(event) {
  event.preventDefault();

  const fullName = document.getElementById('signupName').value.trim();
  const email = document.getElementById('signupEmail').value.trim().toLowerCase();
  const phone = document.getElementById('signupPhone').value.trim();
  const password = document.getElementById('signupPassword').value;

  const form = event.currentTarget;
  const btn = getSubmitButton(form);

  if (!fullName || !email || !phone || !password) {
    alert('All fields are required.');
    return;
  }

  if (password.length < 6) {
    alert('Password must be at least 6 characters.');
    return;
  }

  const oldText = btn ? btn.innerHTML : '';

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Creating account...';
  }
  window.AMGLoading?.show(
    'Creating your AMG account',
    'Securing your details and setting up your account…',
    { timeoutMs: 78000, slowAfterMs: 8000, slowMessage: 'Waking up AMG secure services. The first connection after inactivity can take a little longer…' }
  );

  try {
    const data = await apiPost('/auth/register', {
      fullName,
      email,
      phone,
      password
    });

    if (!data.token || !data.user) {
      throw new Error('The server did not return valid account details.');
    }

    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user));
    localStorage.setItem('amg_saved_email', email);

    const destination =
      String(data.user.role || '').toLowerCase() === 'admin'
        ? 'admin/index.html'
        : 'dashboard.html';

    window.location.replace(destination);

  } catch (error) {
    window.AMGLoading?.hide({ immediate: true });
    alert(error.message || 'Unable to create your account.');

    if (btn) {
      btn.disabled = false;
      btn.innerHTML = oldText;
    }
  }
}

(async function verifyEmailLink(){const params=new URLSearchParams(location.search);const token=params.get('verifyEmail');if(!token)return;try{const result=await apiPost('/auth/verify-email',{token});const ok=document.getElementById('loginSuccess');if(ok){ok.textContent=result.message||'Email verified. You can sign in.';ok.style.display='block';}showLoginForm();}catch(error){alert(error.message||'Verification link expired. Request another email.');showSignupForm();}finally{params.delete('verifyEmail');history.replaceState({},'',location.pathname+(params.toString()?'?'+params.toString():''));}})();
async function resendAMGVerification(){const email=document.getElementById('loginEmail')?.value.trim().toLowerCase()||document.getElementById('signupEmail')?.value.trim().toLowerCase();if(!email){alert('Enter your account email address first.');return;}try{const result=await apiPost('/auth/resend-verification',{email});alert(result.message||'If verification is needed, a new link will be sent.');}catch(error){alert(error.message||'Could not resend verification email.');}}
