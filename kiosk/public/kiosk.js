// Customer self-order kiosk.
import { $, api, applyBranding, ensureLogin, esc, keepAwake, loadPublic, money } from '/common.js';

const IDLE_MS = 90_000; // back to the welcome screen after this long without a touch
const POLL_MS = 1200; // how often to check a card payment
const THANKS_MS = 12_000;

let cfg = null;
let cart = []; // { key, item, qty, optionIds, unitCents, label }
let tipIndex = null;
let order = null;
let pollTimer = null;
let idleTimer = null;
let resetTimer = null;
let editing = null; // { item, qty, picked: Map<groupId, Set<optionId>> }

const screens = ['welcome', 'order', 'pay', 'paying', 'thanks'];
function show(id) {
  for (const s of screens) $(`#${s}`).classList.toggle('hidden', s !== id);
  $('#itemModal').classList.add('hidden');
}
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), 3500);
}

// ---------- start ----------
async function boot() {
  keepAwake();
  await ensureLogin('staff', 'Set up this kiosk', 'Enter the staff PIN once. This tablet stays logged in.');
  await refresh();
  show('welcome');
  document.addEventListener('pointerdown', bumpIdle, { passive: true });
}

async function refresh() {
  try {
    cfg = await loadPublic();
  } catch (e) {
    if (!cfg) { $('#offline').classList.remove('hidden'); setTimeout(refresh, 10_000); return; }
  }
  applyBranding(cfg.branding);
  $('#offline').classList.toggle('hidden', !cfg.offline);
  $('#logo').src = cfg.branding.logo || cfg.branding.mascot || '';
  $('#logo').classList.toggle('hidden', !(cfg.branding.logo || cfg.branding.mascot));
  $('#welcomeName').textContent = cfg.branding.logo ? '' : cfg.branding.name;
  $('#mascot').src = cfg.branding.mascot || cfg.branding.logo || '';
  $('#truckName').textContent = cfg.branding.name;
  $('#simulate').classList.toggle('hidden', !cfg.testMode);
  $('#payCash').classList.toggle('hidden', !cfg.cashEnabled);
  renderMenu();
}

function bumpIdle() {
  clearTimeout(idleTimer);
  const onIdleScreen = !$('#order').classList.contains('hidden') || !$('#pay').classList.contains('hidden');
  if (onIdleScreen) idleTimer = setTimeout(reset, IDLE_MS);
}

function reset() {
  clearTimeout(resetTimer);
  clearInterval(pollTimer);
  cart = [];
  tipIndex = null;
  order = null;
  renderCart();
  show('welcome');
  refresh();
}

// ---------- menu ----------
const group = (id) => cfg.menu.groups.find((g) => g.id === id);

function renderMenu() {
  $('#menu').innerHTML = cfg.menu.items.map((i) => `
    <button class="item ${i.soldOut ? 'soldout' : ''}" data-id="${esc(i.id)}" ${i.soldOut ? 'aria-disabled="true"' : ''}>
      <div class="item-pic" style="${i.color ? `background:${esc(i.color)}` : ''}">
        ${i.image ? `<img src="${esc(i.image)}" alt="">` : '<span aria-hidden="true">🍧</span>'}
      </div>
      <div class="item-body">
        <span class="item-name">${esc(i.name)}</span>
        ${i.desc ? `<span class="item-desc">${esc(i.desc)}</span>` : ''}
        <span class="item-price">${money(i.priceCents)}</span>
      </div>
    </button>`).join('');
}

$('#menu').addEventListener('click', (e) => {
  const el = e.target.closest('.item');
  if (!el) return;
  const item = cfg.menu.items.find((i) => i.id === el.dataset.id);
  if (!item || item.soldOut) return;
  const groups = item.groupIds.map(group).filter(Boolean);
  if (groups.length === 0) return addToCart(item, 1, []);
  openItem(item);
});

function openItem(item) {
  editing = { item, qty: 1, picked: new Map(item.groupIds.map((g) => [g, new Set()])) };
  $('#itemTitle').textContent = item.name;
  $('#itemDesc').textContent = item.desc || '';
  renderItem();
  $('#itemModal').classList.remove('hidden');
}

function pickNote(g) {
  if (g.min === g.max) return `pick ${g.max}`;
  if (g.min === 0) return `pick up to ${g.max}`;
  return `pick ${g.min} to ${g.max}`;
}

function renderItem() {
  const { item, qty, picked } = editing;
  $('#itemGroups').innerHTML = item.groupIds.map(group).filter(Boolean).map((g) => {
    const sel = picked.get(g.id);
    const full = sel.size >= g.max;
    return `<div class="group" data-group="${esc(g.id)}">
      <h3>${esc(g.name)} <small>(${pickNote(g)})</small></h3>
      <div class="choices">${g.options.map((o) => {
        const on = sel.has(o.id);
        const disabled = o.soldOut || (!on && full && g.max > 1);
        return `<button class="choice" data-opt="${esc(o.id)}" aria-pressed="${on}" ${o.soldOut ? 'disabled' : ''} ${disabled && !o.soldOut ? 'data-full="1"' : ''}>
          <span class="sw" style="background:${esc(o.color || '#ddd')}"></span>
          <span>${esc(o.name)}${o.soldOut ? ' (sold out)' : ''}${o.priceCents ? ` <small>+${money(o.priceCents)}</small>` : ''}</span>
        </button>`;
      }).join('')}</div>
    </div>`;
  }).join('');
  $('#qty').textContent = qty;
  const ready = item.groupIds.map(group).filter(Boolean).every((g) => picked.get(g.id).size >= g.min);
  $('#itemAdd').disabled = !ready;
  $('#itemAdd').textContent = `Add ${money(unitPrice(item, [...picked.values()].flatMap((s) => [...s])) * qty)}`;
}

$('#itemGroups').addEventListener('click', (e) => {
  const btn = e.target.closest('.choice');
  if (!btn || btn.disabled) return;
  const g = group(btn.closest('.group').dataset.group);
  const sel = editing.picked.get(g.id);
  const id = btn.dataset.opt;
  if (sel.has(id)) sel.delete(id);
  else if (g.max === 1) { sel.clear(); sel.add(id); }
  else if (sel.size < g.max) sel.add(id);
  else toast(`You can pick ${g.max}. Tap one to take it off.`);
  renderItem();
});
$('#qtyMinus').addEventListener('click', () => { editing.qty = Math.max(1, editing.qty - 1); renderItem(); });
$('#qtyPlus').addEventListener('click', () => { editing.qty = Math.min(20, editing.qty + 1); renderItem(); });
$('#itemCancel').addEventListener('click', () => $('#itemModal').classList.add('hidden'));
$('#itemAdd').addEventListener('click', () => {
  const ids = [...editing.picked.values()].flatMap((s) => [...s]);
  addToCart(editing.item, editing.qty, ids);
  $('#itemModal').classList.add('hidden');
});

function unitPrice(item, optionIds) {
  let c = item.priceCents;
  for (const gid of item.groupIds) for (const o of group(gid)?.options ?? []) if (optionIds.includes(o.id)) c += o.priceCents;
  return c;
}

// ---------- cart ----------
function addToCart(item, qty, optionIds) {
  const key = `${item.id}|${[...optionIds].sort().join(',')}`;
  const names = item.groupIds.flatMap((gid) => (group(gid)?.options ?? []).filter((o) => optionIds.includes(o.id)).map((o) => o.name));
  const existing = cart.find((l) => l.key === key);
  if (existing) existing.qty = Math.min(20, existing.qty + qty);
  else cart.push({ key, item, qty, optionIds, unitCents: unitPrice(item, optionIds), label: names.join(', ') });
  renderCart();
}

function totals() {
  const subtotal = cart.reduce((a, l) => a + l.unitCents * l.qty, 0);
  const rate = cfg.taxRateBps / 10000;
  const tax = cfg.taxIncluded ? 0 : Math.round(subtotal * rate);
  const choice = tipIndex != null ? cfg.tipChoices[tipIndex] : null;
  const tip = choice ? (choice.cents ?? Math.round((subtotal * (choice.percent ?? 0)) / 100)) : 0;
  return { subtotal, tax, tip, total: subtotal + tax + tip };
}

function renderCart() {
  $('#cartLines').innerHTML = cart.map((l, i) => `
    <li class="cart-line">
      <span><strong>${l.qty} × ${esc(l.item.name)}</strong>${l.label ? `<small>${esc(l.label)}</small>` : ''}</span>
      <span>${money(l.unitCents * l.qty)}</span>
      <button class="x" data-i="${i}" aria-label="Remove ${esc(l.item.name)}">×</button>
    </li>`).join('');
  $('#cartEmpty').classList.toggle('hidden', cart.length > 0);
  const t = totals();
  $('#cartTotal').textContent = money(t.subtotal + t.tax);
  $('#taxNote').textContent = cfg && cfg.taxRateBps && !cfg.taxIncluded ? `Includes ${money(t.tax)} tax` : '';
  $('#checkout').disabled = cart.length === 0;
}
$('#cartLines').addEventListener('click', (e) => {
  const x = e.target.closest('.x');
  if (!x) return;
  cart.splice(Number(x.dataset.i), 1);
  renderCart();
});

// ---------- flow ----------
$('#start').addEventListener('click', () => { show('order'); bumpIdle(); });
$('#startOver').addEventListener('click', reset);
$('#checkout').addEventListener('click', () => { tipIndex = null; renderPay(); show('pay'); });
$('#payBack').addEventListener('click', () => show('order'));

function renderPay() {
  const choices = cfg.tipChoices ?? [];
  $('#tipBlock').classList.toggle('hidden', choices.length === 0);
  const { subtotal } = totals();
  $('#tips').innerHTML = [`<button class="tip" data-t="" aria-pressed="${tipIndex == null}">No tip</button>`]
    .concat(choices.map((c, i) => {
      const amt = c.cents ?? Math.round((subtotal * (c.percent ?? 0)) / 100);
      return `<button class="tip" data-t="${i}" aria-pressed="${tipIndex === i}">${esc(c.label)}<small>${money(amt)}</small></button>`;
    })).join('');
  $('#payTotal').textContent = money(totals().total);
}
$('#tips').addEventListener('click', (e) => {
  const b = e.target.closest('.tip');
  if (!b) return;
  tipIndex = b.dataset.t === '' ? null : Number(b.dataset.t);
  renderPay();
});

async function placeOrder(payWith) {
  for (const b of document.querySelectorAll('.pay-choice')) b.disabled = true;
  try {
    const body = { payWith, tipIndex, lines: cart.map((l) => ({ itemId: l.item.id, qty: l.qty, optionIds: l.optionIds })) };
    const res = await api('/orders', { method: 'POST', body });
    order = res.order;
    if (payWith === 'cash') return showThanks();
    startCard();
  } catch (e) {
    if (e.data?.order) { order = e.data.order; startCard(); return; }
    if (e.status === 0) toast('No internet right now. Please order at the window.');
    else toast(e.message);
    if (e.status === 400) refresh().then(() => show('order')); // menu changed (e.g. sold out)
  } finally {
    for (const b of document.querySelectorAll('.pay-choice')) b.disabled = false;
  }
}
$('#payCard').addEventListener('click', () => placeOrder('card'));
$('#payCash').addEventListener('click', () => placeOrder('cash'));

function startCard() {
  $('#payingTotal').textContent = money(order.totalCents);
  renderPaying();
  show('paying');
  clearInterval(pollTimer);
  pollTimer = setInterval(pollCard, POLL_MS);
}

function renderPaying() {
  const failed = order.status === 'failed';
  $('#payingTitle').textContent = failed ? 'That card didn’t go through' : 'Tap, insert or swipe your card on the reader';
  $('#payingFail').textContent = order.failure || '';
  $('#payingFail').classList.toggle('hidden', !failed);
  $('#retryCard').classList.toggle('hidden', !failed);
  $('#toCash').classList.toggle('hidden', !cfg.cashEnabled);
}

async function pollCard() {
  try {
    const res = await api(`/orders/${order.id}`);
    order = res.order;
    if (order.status === 'paid') { clearInterval(pollTimer); return showThanks(); }
    if (order.status === 'cancelled') { clearInterval(pollTimer); return reset(); }
    renderPaying();
  } catch { /* keep polling through blips */ }
}

async function orderAction(action) {
  try {
    const res = await api(`/orders/${order.id}/${action}`, { method: 'POST' });
    order = res.order;
    return true;
  } catch (e) {
    toast(e.message);
    return false;
  }
}
$('#retryCard').addEventListener('click', async () => { if (await orderAction('retry')) renderPaying(); });
$('#toCash').addEventListener('click', async () => {
  if (!(await orderAction('cash'))) return;
  clearInterval(pollTimer);
  showThanks();
});
$('#cancelPay').addEventListener('click', async () => {
  if (!(await orderAction('cancel'))) return;
  if (order.status === 'paid') return showThanks();
  clearInterval(pollTimer);
  reset();
});
$('#simulate').addEventListener('click', async () => { if (await orderAction('simulate')) pollCard(); });

function showThanks() {
  const cash = order.status === 'cash_due';
  $('#orderNumber').textContent = order.number;
  $('#thanksKicker').textContent = cash ? 'Almost done!' : 'Thank you!';
  $('#thanksNote').textContent = cash
    ? `Go to the window and pay ${money(order.totalCents)} in cash. We’ll make it right after.`
    : 'We’re making it now. Listen for your number!';
  show('thanks');
  clearTimeout(resetTimer);
  resetTimer = setTimeout(reset, cash ? THANKS_MS + 6000 : THANKS_MS);
}
$('#newOrder').addEventListener('click', reset);

boot();
