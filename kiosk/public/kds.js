// Trailer order screen: live orders, take cash, mark handed out, sold-out switches.
import { $, api, applyBranding, beep, ensureLogin, esc, keepAwake, liveOrders, loadPublic, money } from '/common.js';

const orders = new Map();

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), 3000);
}

function age(o) {
  const mins = Math.floor((Date.now() - Date.parse(o.paidAt || o.createdAt)) / 60000);
  return { text: mins < 1 ? 'now' : `${mins} min`, late: mins >= 5 };
}

function lines(o) {
  return `<ul>${o.lines.map((l) => `<li><strong>${l.qty} × ${esc(l.name)}</strong>${l.options.length ? `<small>${esc(l.options.map((x) => x.name).join(', '))}</small>` : ''}</li>`).join('')}</ul>`;
}

function ticket(o) {
  const a = age(o);
  let actions = '';
  if (o.status === 'cash_due') actions = `<p class="due">Collect ${money(o.totalCents)} cash${o.tipCents ? ` (incl. ${money(o.tipCents)} tip)` : ''}</p>
    <div class="row"><button class="btn good" data-act="paid" data-id="${o.id}">Got the cash</button><button class="btn ghost small" data-act="cancel" data-id="${o.id}">Cancel</button></div>`;
  else if (o.status === 'paid') actions = `<button class="btn good" data-act="done" data-id="${o.id}">Handed out ✓</button>`;
  else if (o.status === 'failed') actions = `<p class="muted">Card declined: ${esc(o.failure || '')}</p>`;
  else actions = `<p class="muted">Waiting for card…</p>`;
  return `<article class="ticket ${o.status}">
    <div class="top"><span class="num">#${o.number}</span><span class="age ${a.late ? 'late' : ''}">${a.text}</span></div>
    ${lines(o)}
    ${actions}
  </article>`;
}

function render() {
  const list = [...orders.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const by = (st) => list.filter((o) => st.includes(o.status));
  const fill = (id, arr, empty) => { $(id).innerHTML = arr.length ? arr.map(ticket).join('') : `<p class="empty">${empty}</p>`; };
  fill('#cashDue', by(['cash_due']), 'No cash orders waiting.');
  fill('#toMake', by(['paid']), 'Nothing to make. 🤙');
  fill('#paying', by(['paying', 'failed']), 'None.');
  const done = by(['done']).sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '')).slice(0, 10);
  $('#done').innerHTML = done.map((o) => `<button data-act="undo" data-id="${o.id}">#${o.number}</button>`).join('') || '<p class="empty">None yet.</p>';
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  b.disabled = true;
  try {
    const { order } = await api(`/orders/${b.dataset.id}/${b.dataset.act}`, { method: 'POST' });
    upsert(order, false);
  } catch (err) {
    toast(err.message);
    b.disabled = false;
  }
});

function upsert(o, fromFeed = true) {
  const before = orders.get(o.id);
  if (o.status === 'cancelled') orders.delete(o.id);
  else orders.set(o.id, o);
  // Beep when something new needs the crew: a fresh paid order or a cash order to collect.
  if (fromFeed && (o.status === 'paid' || o.status === 'cash_due') && before?.status !== o.status && before?.status !== 'cash_due') beep();
  render();
}

// ---------- sold out ----------
async function openSoldOut() {
  const cfg = await loadPublic();
  const box = (kind, x) => `<label><input type="checkbox" data-kind="${kind}" data-id="${esc(x.id)}" ${x.soldOut ? 'checked' : ''}> ${esc(x.name)}</label>`;
  $('#soldOutBody').innerHTML = `<h3>Menu</h3><div class="so-list">${cfg.menu.items.map((i) => box('item', i)).join('')}</div>` +
    cfg.menu.groups.map((g) => `<h3>${esc(g.name)}</h3><div class="so-list">${g.options.map((o) => box('option', o)).join('')}</div>`).join('');
  $('#soldOut').showModal();
}
$('#soldOutBtn').addEventListener('click', openSoldOut);
$('#soldOutClose').addEventListener('click', () => $('#soldOut').close());
$('#soldOutBody').addEventListener('change', async (e) => {
  const c = e.target;
  try { await api('/soldout', { method: 'POST', body: { kind: c.dataset.kind, id: c.dataset.id, soldOut: c.checked } }); }
  catch (err) { toast(err.message); c.checked = !c.checked; }
});

async function boot() {
  keepAwake();
  await ensureLogin('staff', 'Trailer screen', 'Enter the staff PIN once. This screen stays logged in.');
  try {
    const cfg = await loadPublic();
    applyBranding(cfg.branding);
    $('#title').textContent = `${cfg.branding.name} orders`;
  } catch { /* offline: keep defaults */ }
  liveOrders({
    onSnapshot(list) { orders.clear(); list.forEach((o) => orders.set(o.id, o)); render(); },
    onOrder: (o) => upsert(o),
    onStatus(on) { $('#conn').classList.toggle('on', on); $('#connText').textContent = on ? 'Live' : 'Reconnecting…'; },
  });
  const tick = () => { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  tick();
  setInterval(() => { tick(); render(); }, 30_000);
}

boot();
