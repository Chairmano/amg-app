
// js/api.js - ONLY job: communicate with backend

const API_BASE = 'https://amg-app-1.onrender.com/api';

function getToken() {
  return localStorage.getItem('amg_token');
}

function getUser() {
  try {
    return JSON.parse(localStorage.getItem('amg_user') || 'null');
  } catch (e) {
    return null;
  }
}

function isDemoUser(user) {
  if (!user) return true;

  const email = String(user.email || '').toLowerCase().trim();

  return email === 'demo@amg.com' || user.id === 'demo-user';
}

async function apiGet(path) {
  const token = getToken();

  const headers = {};
  if (token) {
    headers.Authorization = 'Bearer ' + token;
  }

  const response = await fetch(API_BASE + path, { headers });

  const data = await response.json().catch(() => ({}));

  if (response.status === 401 || response.status === 403) {
    throw new Error('UNAUTHORIZED');
  }

  if (!response.ok) {
    throw new Error(data.message || data.error || 'Request failed');
  }

  return data;
}

async function apiPost(path, body, needAuth = false) {
  const headers = {
    'Content-Type': 'application/json'
  };

  if (needAuth && getToken()) {
    headers.Authorization = 'Bearer ' + getToken();
  }

  // Authentication must fail clearly instead of leaving the sign-in screen
  // spinning forever when the API is waking up or the connection is unstable.
  const isAuthenticationRequest = /^\/auth\/(login|register)$/.test(path);
  const controller = isAuthenticationRequest ? new AbortController() : null;
  const timeout = controller
    ? setTimeout(() => controller.abort(), 30000)
    : null;

  let response;
  try {
    response = await fetch(API_BASE + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {})
    });
  } catch (error) {
    if (controller && error && error.name === 'AbortError') {
      throw new Error('AMG is taking longer than expected to respond. Please try again.');
    }
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }

  const data = await response.json().catch(() => ({}));

  if (response.status === 401 || response.status === 403) {
    throw new Error('UNAUTHORIZED');
  }

  if (!response.ok) {
    throw new Error(data.message || data.error || 'Request failed');
  }

  return data;
}
