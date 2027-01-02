// AMG WebAuthn passkeys: the device performs biometrics; AMG stores only public keys.
(function () {
  const apiBase = 'https://amg-app-1.onrender.com/api';
  function webauthnClient() { return window.SimpleWebAuthnBrowser || null; }
  function supportMessage() {
    if (!window.isSecureContext) return 'Biometric sign-in requires the secure AMG HTTPS website.';
    if (!navigator.credentials || !window.PublicKeyCredential) return 'This browser does not expose passkey support. On iPhone, update iOS and use Safari or the installed AMG app.';
    const client = webauthnClient();
    if (!client || typeof client.browserSupportsWebAuthn !== 'function') return 'The AMG passkey component did not load. Refresh the page and try again.';
    if (!client.browserSupportsWebAuthn()) return 'This browser reports that WebAuthn passkeys are unavailable. Try the latest Safari or Chrome.';
    return '';
  }
  function supported() { return !supportMessage(); }

  async function request(path, options = {}, token = '') {
    const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
    const response = await fetch(apiBase + path, { ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || 'Passkey request failed.');
    return data;
  }

  async function list(token = localStorage.getItem('amg_token')) {
    const data = await request('/passkeys/credentials', { method: 'GET' }, token);
    return data.passkeys || [];
  }

  async function register(token = localStorage.getItem('amg_token')) {
    if (!supported()) throw new Error('This browser or device does not support biometric sign-in.');
    const setup = await request('/passkeys/registration-options', { method: 'POST', body: '{}' }, token);
    const response = await webauthnClient().startRegistration({ optionsJSON: setup.options });
    const verified = await request('/passkeys/registration-verify', {
      method: 'POST',
      body: JSON.stringify({
        challengeId: setup.challengeId,
        response,
        deviceName: 'This device'
      })
    }, token);
    if (!verified.verified) throw new Error('Your device could not verify the passkey.');
    return verified;
  }

  async function remove(credentialId, token = localStorage.getItem('amg_token')) {
    return request('/passkeys/credentials/' + encodeURIComponent(credentialId), { method: 'DELETE' }, token);
  }

  async function login(email, rememberMe) {
    if (!supported()) throw new Error('Biometric sign-in is not supported in this browser.');
    const setup = await request('/passkeys/authentication-options', {
      method: 'POST', body: JSON.stringify({ email })
    });
    const response = await webauthnClient().startAuthentication({ optionsJSON: setup.options });
    const data = await request('/passkeys/authentication-verify', {
      method: 'POST',
      body: JSON.stringify({ email, challengeId: setup.challengeId, response, rememberMe })
    });
    if (!data.token || !data.user) throw new Error('AMG did not return a valid sign-in session.');
    localStorage.setItem('amg_token', data.token);
    localStorage.setItem('amg_user', JSON.stringify(data.user));
    const destination = String(data.user.role || '').toLowerCase() === 'admin'
      ? 'admin/index.html' : 'dashboard.html';
    window.location.replace(destination);
  }

  window.AMGPasskeys = { supported, supportMessage, list, register, remove, login };

  document.addEventListener('DOMContentLoaded', async () => {
    const loginButton = document.getElementById('passkeyLoginBtn');
    if (loginButton) {
      if (!supported()) {
        loginButton.disabled = true;
        loginButton.title = supportMessage();
        const note = document.getElementById('passkeyLoginMessage');
        if (note) { note.textContent = supportMessage(); note.style.display = 'block'; }
      } else {
        loginButton.addEventListener('click', async () => {
          const email = document.getElementById('email')?.value.trim().toLowerCase();
          const rememberMe = document.getElementById('remember')?.checked === true;
          const message = document.getElementById('passkeyLoginMessage');
          if (!email) {
            if (message) { message.textContent = 'Enter your account email first.'; message.style.display = 'block'; }
            document.getElementById('email')?.focus();
            return;
          }
          loginButton.disabled = true;
          loginButton.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Waiting for device…';
          if (message) { message.textContent = 'Confirm using your fingerprint, Face ID or device screen lock.'; message.style.display = 'block'; }
          try {
            await login(email, rememberMe);
          } catch (error) {
            if (message) { message.textContent = error.message || 'Biometric sign-in failed. Use your password instead.'; message.style.display = 'block'; }
            loginButton.disabled = false;
            loginButton.innerHTML = '<i class="fa-solid fa-fingerprint"></i> Sign in with fingerprint / Face ID';
          }
        });
      }
    }

    const enableButton = document.getElementById('enablePasskeyBtn');
    const listHost = document.getElementById('passkeyList');
    if (enableButton && listHost) {
      if (!supported()) {
        enableButton.disabled = true;
        enableButton.textContent = 'Unavailable in this browser';
        listHost.textContent = supportMessage() + ' Your device biometric sensor may still work for other apps; AMG needs browser passkey support to use it.';
        return;
      }
      const renderList = async () => {
        const credentials = await list();
        listHost.replaceChildren();
        if (!credentials.length) {
          listHost.textContent = 'No biometric sign-in devices are registered yet.';
        }
        for (const item of credentials) {
          const row = document.createElement('div');
          row.className = 'sec-row';
          const info = document.createElement('div');
          const name = document.createElement('b');
          name.textContent = item.deviceName || 'Registered device';
          const detail = document.createElement('p');
          detail.textContent = item.lastUsedAt
            ? 'Last used ' + new Date(item.lastUsedAt).toLocaleDateString()
            : 'Added ' + new Date(item.createdAt).toLocaleDateString();
          info.append(name, detail);
          const removeButton = document.createElement('button');
          removeButton.type = 'button';
          removeButton.className = 'sec-btn';
          removeButton.textContent = 'Remove';
          removeButton.addEventListener('click', async () => {
            if (!confirm('Remove this device passkey from your AMG account?')) return;
            removeButton.disabled = true;
            try {
              await remove(item.id);
              await renderList();
            } catch (error) {
              showPasskeyMessage(error.message, 'error');
              removeButton.disabled = false;
            }
          });
          row.append(info, removeButton);
          listHost.append(row);
        }
        enableButton.textContent = credentials.length ? 'Add device' : 'Enable';
      };
      enableButton.addEventListener('click', async () => {
        enableButton.disabled = true;
        enableButton.textContent = 'Follow device prompt…';
        try {
          await register();
          showPasskeyMessage('Biometric sign-in is enabled on this device.', 'success');
          await renderList();
        } catch (error) {
          showPasskeyMessage(error.message || 'Could not enable biometric sign-in.', 'error');
        } finally {
          enableButton.disabled = false;
        }
      });
      try { await renderList(); }
      catch (error) { listHost.textContent = error.message || 'Could not load registered devices.'; }
    }
  });

  function showPasskeyMessage(message, type) {
    const host = document.getElementById('message');
    if (!host) { alert(message); return; }
    host.textContent = message;
    host.className = 'show ' + type;
  }
})();
