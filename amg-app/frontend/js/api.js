// js/api.js - ONLY job: talk to backend
const API_BASE = 'https://amg-app-1.onrender.com/api';

function getToken() {
  return localStorage.getItem('amg_token');
}

function getUser() {
  try { return JSON.parse(localStorage.getItem('amg_user') || 'null'); }
  catch(e){ return null; }
}

// Only demo@amg.com is demo. Never check name.
// Kofi, Kwame, John - all real if email is real.
function isDemoUser(u){
  if(!u) return true;
  const email = String(u.email || '').toLowerCase().trim();
  return email === 'demo@amg.com' || u.id === 'demo-user';
}

async function apiGet(path) {
  const res = await fetch(API_BASE + path, {
    headers: { 'Authorization': 'Bearer ' + getToken() }
  });
  const data = await res.json().catch(()=>({}));
  if(res.status === 401) throw new Error('UNAUTHORIZED');
  if(!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function apiPost(path, body, needAuth = false) {
  const headers = { 'Content-Type': 'application/json' };
  if(needAuth) headers['Authorization'] = 'Bearer ' + getToken();
  const res = await fetch(API_BASE + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(()=>({}));
  if(res.status === 401) throw new Error('UNAUTHORIZED');
  if(!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}