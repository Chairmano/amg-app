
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

  const response = await fetch(API_BASE + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });

  const data = await response.json().catch(() => ({}));

  if (response.status === 401 || response.status === 403) {
    throw new Error('UNAUTHORIZED');
  }

  if (!response.ok) {
    throw new Error(data.message || data.error || 'Request failed');
  }

  return data;
}
