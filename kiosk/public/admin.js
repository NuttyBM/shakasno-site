// Owner page: sales report, menu editor, settings, screen links.
import { $, api, applyBranding, ensureLogin, esc, forget, money, slug } from '/common.js';

let data = null; // { settings, menu, slug, stripeReady }
let menu = null; // working copy for the editor

const owner = (path, opts = {}) => api(path, { ...opts, role: 'owner' });
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.add('hidden'), 3500);
}
const newId = (name) => `${String(name || 'x').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'x'}-${Math.random().toString(36).slice(2, 6)}`;
const dollars = (cents) => (cents / 100).toFixed(2);
const cents = (v) => Math.round(parseFloat(String(v).replace(/[$,]/g, '')) * 100);

// ---------- tabs ----------
document.querySelector('nav').addEventListener('click', (e) => {
  const tab = e.target.dataset?.tab;
  if (!tab) return;
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  for (const s of document.querySelectorAll('main > section')) s.classList.toggle('hidden', s.id !== `tab-${tab}`);
  if (tab === 'sales') renderSales();
});
$('#logout').addEventListener('click', () => { forget('owner'); location.reload(); });

// ---------- sales ----------
async function renderSales(params = {}) {
  const el = $('#tab-sales');
  const q = new URLSearchParams(params).toString();
  let r;
  try { r = await owner(`/report${q ? `?${q}` : ''}`); } catch (e) { el.innerHTML = `<p class="warnbox">${esc(e.message)}</p>`; return; }
  const today = r.day ?? '';
  el.innerHTML = `
    <h2>Sales ${r.event ? `for ${esc(r.event)}` : `on ${esc(r.day)}`}</h2>
    <div class="bar">
      <label class="inline">Day <input type="date" id="repDay" value="${esc(today)}"></label>
      <label class="inline">or event <select id="repEvent"><option value="">Pick an event</option>${r.events.map((e) => `<option ${e === r.event ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></label>
    </div>
    ${r.stillOpen ? `<p class="warnbox">${r.stillOpen} order(s) still open (cash not collected or card in progress). They aren't counted yet.</p>` : ''}
    <div class="stats">
      <div class="stat">Sales<b>${money(r.salesCents)}</b><span class="muted">${r.orders} orders</span></div>
      <div class="stat">Card<b>${money(r.card.totalCents)}</b><span class="muted">${r.card.orders} orders</span></div>
      <div class="stat">Cash<b>${money(r.cash.totalCents)}</b><span class="muted">${r.cash.orders} orders · count the drawer</span></div>
      <div class="stat">Tips<b>${money(r.tipsCents)}</b><span class="muted">card ${money(r.card.tipsCents)} · cash ${money(r.cash.tipsCents)}</span></div>
      <div class="stat">Sales tax<b>${money(r.taxCents)}</b></div>
      <div class="stat">Give-back (${r.donationPct}%)<b>${money(r.donationCents)}</b><span class="muted">of sales before tax and tips</span></div>
    </div>
    <div class="grid" style="margin-top:16px">
      <div><h3>Items</h3><table>${r.items.map(([n, c]) => `<tr><td>${esc(n)}</td><td class="num">${c}</td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</table></div>
      <div><h3>Choices (flavors)</h3><table>${r.options.map(([n, c]) => `<tr><td>${esc(n)}</td><td class="num">${c}</td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</table></div>
      <div><h3>Orders by hour</h3><table>${r.byHour.map(([h, c]) => `<tr><td>${esc(h)}</td><td class="num">${c}</td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</table></div>
    </div>
    <p class="muted">Card total is before Stripe's processing fee. Cancelled orders: ${r.cancelled}.</p>`;
  $('#repDay').addEventListener('change', (e) => renderSales({ day: e.target.value }));
  $('#repEvent').addEventListener('change', (e) => renderSales(e.target.value ? { event: e.target.value } : {}));
}

// ---------- menu editor ----------
function renderMenu() {
  const el = $('#tab-menu');
  el.innerHTML = `
    <h2>Menu</h2>
    <p class="muted">Changes show on the kiosk after you save. Sold out can also be switched from the trailer screen.</p>
    <h3>Items</h3>
    <div id="items">${menu.items.map((it, i) => `
      <div class="edit-card" data-i="${i}">
        <div class="edit-row item">
          <label>Name <input type="text" data-f="name" value="${esc(it.name)}"></label>
          <label>Price ($) <input type="text" inputmode="decimal" data-f="price" value="${dollars(it.priceCents)}"></label>
          <label>Color <input type="color" data-f="color" value="${esc(it.color || '#43b6b5')}"></label>
          <label class="inline"><input type="checkbox" data-f="soldOut" ${it.soldOut ? 'checked' : ''}> Sold out</label>
          <label class="inline"><input type="checkbox" data-f="hidden" ${it.hidden ? 'checked' : ''}> Hide</label>
          <span><button class="btn small ghost" data-up="${i}" title="Move up">↑</button> <button class="btn small ghost" data-del-item="${i}">Remove</button></span>
        </div>
        <label>Description <input type="text" data-f="desc" value="${esc(it.desc || '')}"></label>
        <label>Picture address (optional) <input type="text" data-f="image" value="${esc(it.image || '')}" placeholder="/brands/${esc(slug)}/rainbow.jpg"></label>
        <div class="checks"><span class="muted">Customer picks from:</span>${menu.groups.map((g) => `
          <label class="inline"><input type="checkbox" data-group="${esc(g.id)}" ${it.groupIds.includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('') || '<span class="muted">no choice lists yet</span>'}</div>
      </div>`).join('')}</div>
    <button class="btn small alt" id="addItem">+ Add item</button>
    <h3>Choice lists (flavors, toppings)</h3>
    <div id="groups">${menu.groups.map((g, gi) => `
      <div class="edit-card" data-gi="${gi}">
        <div class="edit-row">
          <label>List name <input type="text" data-g="name" value="${esc(g.name)}"></label>
          <label>Pick at least <input type="number" min="0" max="20" data-g="min" value="${g.min}"></label>
          <label>Pick at most <input type="number" min="1" max="20" data-g="max" value="${g.max}"></label>
          <span></span>
          <button class="btn small ghost" data-del-group="${gi}">Remove list</button>
        </div>
        ${g.options.map((o, oi) => `
          <div class="opt-row" data-oi="${oi}">
            <input type="text" data-o="name" value="${esc(o.name)}" aria-label="Choice name">
            <input type="text" inputmode="decimal" data-o="price" value="${dollars(o.priceCents)}" aria-label="Extra charge in dollars" title="Extra charge ($)">
            <input type="color" data-o="color" value="${esc(o.color || '#dddddd')}" aria-label="Color">
            <label class="inline"><input type="checkbox" data-o="soldOut" ${o.soldOut ? 'checked' : ''}> Sold out</label>
            <button class="btn small ghost" data-del-opt="${gi}:${oi}">×</button>
          </div>`).join('')}
        <button class="btn small ghost" data-add-opt="${gi}">+ Add choice</button>
      </div>`).join('')}</div>
    <button class="btn small alt" id="addGroup">+ Add choice list</button>
    <div class="save-bar"><button class="btn" id="saveMenu">Save menu</button><span class="muted" id="menuMsg"></span></div>`;
}

function readMenu() {
  // Pull every field from the form back into `menu`.
  document.querySelectorAll('#items .edit-card').forEach((card) => {
    const it = menu.items[Number(card.dataset.i)];
    const f = (n) => card.querySelector(`[data-f="${n}"]`);
    it.name = f('name').value.trim();
    it.priceCents = cents(f('price').value);
    it.color = f('color').value;
    it.desc = f('desc').value.trim() || undefined;
    it.image = f('image').value.trim() || undefined;
    it.soldOut = f('soldOut').checked;
    it.hidden = f('hidden').checked;
    it.groupIds = [...card.querySelectorAll('[data-group]')].filter((c) => c.checked).map((c) => c.dataset.group);
  });
  document.querySelectorAll('#groups .edit-card').forEach((card) => {
    const g = menu.groups[Number(card.dataset.gi)];
    g.name = card.querySelector('[data-g="name"]').value.trim();
    g.min = Number(card.querySelector('[data-g="min"]').value);
    g.max = Number(card.querySelector('[data-g="max"]').value);
    card.querySelectorAll('.opt-row').forEach((row) => {
      const o = g.options[Number(row.dataset.oi)];
      o.name = row.querySelector('[data-o="name"]').value.trim();
      o.priceCents = cents(row.querySelector('[data-o="price"]').value || '0');
      o.color = row.querySelector('[data-o="color"]').value;
      o.soldOut = row.querySelector('[data-o="soldOut"]').checked;
    });
  });
}

$('#tab-menu').addEventListener('click', async (e) => {
  const t = e.target;
  if (!(t instanceof HTMLButtonElement)) return;
  readMenu();
  if (t.id === 'addItem') menu.items.push({ id: newId('item'), name: '', priceCents: 0, groupIds: [] });
  else if (t.id === 'addGroup') menu.groups.push({ id: newId('choices'), name: 'Flavors', min: 1, max: 1, options: [] });
  else if (t.dataset.up) { const i = Number(t.dataset.up); if (i > 0) [menu.items[i - 1], menu.items[i]] = [menu.items[i], menu.items[i - 1]]; }
  else if (t.dataset.delItem) menu.items.splice(Number(t.dataset.delItem), 1);
  else if (t.dataset.delGroup) {
    const [g] = menu.groups.splice(Number(t.dataset.delGroup), 1);
    menu.items.forEach((it) => { it.groupIds = it.groupIds.filter((x) => x !== g.id); });
  } else if (t.dataset.addOpt) menu.groups[Number(t.dataset.addOpt)].options.push({ id: newId('opt'), name: '', priceCents: 0 });
  else if (t.dataset.delOpt) { const [gi, oi] = t.dataset.delOpt.split(':').map(Number); menu.groups[gi].options.splice(oi, 1); }
  else if (t.id === 'saveMenu') {
    try {
      await owner('/menu', { method: 'PUT', body: menu });
      toast('Menu saved');
    } catch (err) { $('#menuMsg').textContent = err.message; }
    return;
  } else return;
  renderMenu();
});

// ---------- settings ----------
function tipText(choices) { return choices.map((c) => (c.cents != null ? `$${dollars(c.cents)}` : `${c.percent}%`)).join(', '); }
function parseTips(text) {
  return text.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    if (s.endsWith('%')) { const p = parseFloat(s); return { label: `${p}%`, percent: p }; }
    const c = cents(s);
    return { label: `$${(c / 100) % 1 ? (c / 100).toFixed(2) : c / 100}`, cents: c };
  }).filter((c) => (c.percent ?? c.cents) > 0);
}

function renderSettings() {
  const s = data.settings;
  const b = s.branding;
  const p = s.payments;
  $('#tab-settings').innerHTML = `
    <h2>Event</h2>
    <div class="grid">
      <label>Current event (stamped on each order) <input type="text" id="sEvent" value="${esc(s.currentEvent)}" placeholder="Mills Elementary carnival"></label>
      <label>Give-back to school (%) <input type="number" min="0" max="100" step="0.5" id="sDonation" value="${s.donationPct}"></label>
    </div>
    <h2 style="margin-top:20px">Payments</h2>
    <p>Card payments: <strong>${p.mode === 'stripe' ? `Stripe reader ${esc(p.readerId || '')}` : 'Demo mode (no real charges)'}</strong>
    ${p.readerId ? `<label class="inline" style="margin-top:8px"><input type="checkbox" id="sDemo" ${p.mode === 'demo' ? 'checked' : ''}> Use demo mode (for practice)</label>` : '<span class="muted"> · the card reader is connected by Bright Lane during setup.</span>'}</p>
    <div class="grid">
      <label class="inline"><input type="checkbox" id="sCash" ${s.cashEnabled ? 'checked' : ''}> Take cash orders (pay at the window)</label>
      <label>Tip buttons (like <code>$1, $2, 15%</code>; empty = no tips) <input type="text" id="sTips" value="${esc(tipText(s.tipChoices))}"></label>
      <label>Sales tax rate (%) <input type="number" min="0" max="20" step="0.01" id="sTax" value="${s.taxRateBps / 100}"></label>
      <label class="inline"><input type="checkbox" id="sTaxIn" ${s.taxIncluded ? 'checked' : ''}> Menu prices already include tax</label>
      <label>Time zone <input type="text" id="sTz" value="${esc(s.timezone)}"></label>
    </div>
    <h2 style="margin-top:20px">Look</h2>
    <div class="grid">
      <label>Business name <input type="text" id="bName" value="${esc(b.name)}"></label>
      <label>Logo address <input type="text" id="bLogo" value="${esc(b.logo || '')}"></label>
      <label>Main color <input type="color" id="bPrimary" value="${esc(b.primary)}"></label>
      <label>Button color <input type="color" id="bAccent" value="${esc(b.accent)}"></label>
      <label>Background <input type="color" id="bBg" value="${esc(b.background)}"></label>
      <label>Text <input type="color" id="bText" value="${esc(b.text)}"></label>
    </div>
    <div class="save-bar"><button class="btn" id="saveSettings">Save settings</button></div>
    <h2 style="margin-top:20px">PINs</h2>
    <p class="muted">Staff PIN logs in the kiosk and trailer screens. Owner PIN opens this page. 4 to 8 digits.</p>
    <div class="grid">
      <label>New staff PIN <input type="text" inputmode="numeric" id="pStaff" autocomplete="off"></label>
      <label>New owner PIN <input type="text" inputmode="numeric" id="pOwner" autocomplete="off"></label>
    </div>
    <div class="bar"><button class="btn small alt" id="savePins">Change PINs</button></div>`;

  $('#saveSettings').addEventListener('click', async () => {
    const body = {
      currentEvent: $('#sEvent').value.trim(),
      donationPct: Number($('#sDonation').value),
      cashEnabled: $('#sCash').checked,
      tipChoices: parseTips($('#sTips').value),
      taxRateBps: Math.round(Number($('#sTax').value) * 100),
      taxIncluded: $('#sTaxIn').checked,
      timezone: $('#sTz').value.trim(),
      branding: { name: $('#bName').value.trim(), logo: $('#bLogo').value.trim() || undefined, primary: $('#bPrimary').value, accent: $('#bAccent').value, background: $('#bBg').value, text: $('#bText').value },
    };
    if ($('#sDemo')) body.payments = { mode: $('#sDemo').checked ? 'demo' : 'stripe' };
    try {
      const r = await owner('/settings', { method: 'PUT', body });
      data.settings = r.settings;
      applyBranding(r.settings.branding);
      renderSettings();
      toast('Settings saved');
    } catch (e) { toast(e.message); }
  });
  $('#savePins').addEventListener('click', async () => {
    const body = {};
    if ($('#pStaff').value) body.staffPin = $('#pStaff').value;
    if ($('#pOwner').value) body.ownerPin = $('#pOwner').value;
    if (!body.staffPin && !body.ownerPin) return toast('Type a new PIN first');
    try { await owner('/pins', { method: 'PUT', body }); toast('PINs changed. Screens stay logged in.'); $('#pStaff').value = $('#pOwner').value = ''; }
    catch (e) { toast(e.message); }
  });
}

// ---------- screens ----------
function renderDevices() {
  const base = `${location.origin}/t/${slug}`;
  $('#tab-devices').innerHTML = `
    <h2>Screens</h2>
    <p>Open each address once on its device, enter the staff PIN, and add it to the home screen. Each one stays logged in.</p>
    <ul class="links">
      <li><strong>Kiosk tablet</strong> (customers order): <a href="${base}/kiosk">${base}/kiosk</a></li>
      <li><strong>Trailer screen</strong> (crew sees orders, takes cash, marks handed out): <a href="${base}/kds">${base}/kds</a></li>
      <li><strong>Now serving TV</strong> (optional, shows ready numbers): <a href="${base}/board">${base}/board</a></li>
    </ul>
    <p class="muted">Tip: on Android, turn on screen pinning (Settings › Security › App pinning) so customers can't leave the kiosk.</p>`;
}

async function boot() {
  await ensureLogin('owner', 'Owner login', 'Enter the owner PIN.');
  try {
    data = await owner('/admin');
  } catch (e) {
    if (e.status === 401 || e.status === 403) { forget('owner'); location.reload(); return; }
    document.body.innerHTML = `<p class="warnbox" style="margin:20px">${esc(e.message)}</p>`;
    return;
  }
  menu = structuredClone(data.menu);
  applyBranding(data.settings.branding);
  $('#title').textContent = `${data.settings.branding.name}: owner`;
  renderSales();
  renderMenu();
  renderSettings();
  renderDevices();
}

boot();
