// Shared helpers for the kiosk, trailer screen, board and owner pages.

export const slug = location.pathname.split('/')[2] || '';
const tokenKey = (role) => `kiosk:${slug}:${role}`;

export const money = (cents) => `$${(cents / 100).toFixed(2)}`;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const $ = (sel, root = document) => root.querySelector(sel);

export function token(role) { return localStorage.getItem(tokenKey(role)); }
export function forget(role) { localStorage.removeItem(tokenKey(role)); }

export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data; }
}

/** Calls the truck API. role picks which saved login to use ('staff' or 'owner'). */
export async function api(path, { method = 'GET', body, role = 'staff', timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const headers = { 'content-type': 'application/json' };
    const t = token(role);
    if (t) headers.authorization = `Bearer ${t}`;
    const res = await fetch(`/api/t/${slug}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.error || `Error ${res.status}`, res.status, data);
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError('No connection', 0);
  } finally {
    clearTimeout(timer);
  }
}

/** Public truck info (branding + menu). Cached so a reload without internet still shows the menu. */
export async function loadPublic() {
  const key = `kiosk:${slug}:public`;
  try {
    const cfg = await api('/public');
    localStorage.setItem(key, JSON.stringify(cfg));
    return cfg;
  } catch (e) {
    const cached = localStorage.getItem(key);
    if (cached && e.status === 0) return { ...JSON.parse(cached), offline: true };
    throw e;
  }
}

export function applyBranding(b) {
  if (!b) return;
  const r = document.documentElement.style;
  r.setProperty('--brand', b.primary);
  r.setProperty('--accent', b.accent);
  r.setProperty('--bg', b.background);
  r.setProperty('--ink', b.text);
  document.title = `${b.name} · ${document.title.split('·').pop().trim()}`;
}

/** Full-screen PIN pad. Resolves once a login with the wanted role (or better) works. */
export function pinLogin({ role, title, note }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'pin-wrap';
    wrap.innerHTML = `
      <form class="pin-card" autocomplete="off">
        <h2>${esc(title)}</h2>
        <p class="muted">${esc(note)}</p>
        <input class="pin-input" inputmode="numeric" type="password" maxlength="8" aria-label="PIN" autofocus>
        <div class="pin-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '⌫', 0, 'OK'].map((k) => `<button type="button" data-k="${k}">${k}</button>`).join('')}</div>
        <p class="pin-err" role="alert"></p>
      </form>`;
    document.body.append(wrap);
    const input = $('.pin-input', wrap);
    const errEl = $('.pin-err', wrap);
    const submit = async () => {
      errEl.textContent = '';
      try {
        const res = await fetch(`/api/t/${slug}/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: input.value }) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Wrong PIN');
        if (role === 'owner' && data.role !== 'owner') throw new Error('That is the staff PIN. Use the owner PIN.');
        localStorage.setItem(tokenKey(role), data.token);
        wrap.remove();
        resolve(data);
      } catch (e) {
        errEl.textContent = e.message === 'Failed to fetch' ? 'No connection' : e.message;
        input.value = '';
      }
    };
    wrap.addEventListener('click', (e) => {
      const k = e.target.dataset?.k;
      if (k == null) return;
      if (k === '⌫') input.value = input.value.slice(0, -1);
      else if (k === 'OK') submit();
      else if (input.value.length < 8) input.value += k;
    });
    $('form', wrap).addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  });
}

/** Makes sure this device is logged in; shows the PIN pad if not. */
export async function ensureLogin(role, title, note) {
  if (!token(role)) await pinLogin({ role, title, note });
}

/** Live order feed over a WebSocket, with automatic reconnects and a polling fallback. */
export function liveOrders({ onSnapshot, onOrder, onMenu, onStatus }) {
  let ws, retry = 1000, pollTimer, alive = true;
  const poll = async () => {
    try { const { orders } = await api('/orders'); onSnapshot(orders); } catch { /* keep trying */ }
  };
  const connect = () => {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/api/t/${slug}/ws?token=${encodeURIComponent(token('staff') || token('owner') || '')}`);
    ws.onopen = () => { retry = 1000; onStatus(true); clearInterval(pollTimer); pollTimer = null; };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      const msg = JSON.parse(e.data);
      if (msg.type === 'snapshot') onSnapshot(msg.orders);
      else if (msg.type === 'order') onOrder(msg.order);
      else if (msg.type === 'menu') onMenu?.();
    };
    ws.onclose = () => {
      onStatus(false);
      if (!alive) return;
      if (!pollTimer) { poll(); pollTimer = setInterval(poll, 5000); }
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 15000);
    };
  };
  connect();
  setInterval(() => { if (ws?.readyState === 1) ws.send('ping'); }, 25000);
  return { close() { alive = false; ws?.close(); } };
}

export function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
  } catch { /* no audio */ }
}

export function keepAwake() {
  // Stops the tablet screen from dimming during an event (where the browser supports it).
  const lock = async () => { try { await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } };
  lock();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lock(); });
}
