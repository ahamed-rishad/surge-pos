/* Shop Suite front end: one rail, an edit column and a result column. */
const state = {
  me: null,
  scope: null,
  settings: {},
  tenant: null,
  apps: [],
  fields: [],
  types: [],
  bill: null,
  original: null,
  posTab: 'sell',
  returnBill: null,
  exchangeBill: null,
  exchangeOriginal: null,
  users: [],
  stockRows: [],
  selectedStock: null,
  selectedMoves: [],
  labelRows: [],
  labelShow: {},
  tenants: [],
  editTenant: null,
  platformApps: [],
  view: '',
  invTab: 'products',
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function money(cents) {
  const cur = state.settings.currency || 'Rs.';
  const n = (Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cur + ' ' + n;
}

function plain(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

function esc(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(text, bad = false) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'toast' + (bad ? ' bad' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), bad ? 5000 : 2500);
}

async function api(path, options = {}) {
  const res = await fetch('/api' + path, {
    method: options.method || (options.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed (' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  return data;
}

async function platformApi(path, options = {}) {
  const res = await fetch('/api/platform' + path, {
    method: options.method || (options.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed (' + res.status + ')');
    err.status = res.status;
    throw err;
  }
  return data;
}

/* --------------------------------- icons --------------------------------- */

const ICONS = {
  inventory: '<svg viewBox="0 0 24 24"><path d="M21 8 12 3 3 8v8l9 5 9-5V8Z"/><path d="M3 8l9 5 9-5"/><path d="M12 13v8"/></svg>',
  pos: '<svg viewBox="0 0 24 24"><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M3 4h2l2.4 11h11.2l2-8H6"/></svg>',
  labels: '<svg viewBox="0 0 24 24"><path d="M20.6 13.2 12 21.8 2.2 12V2.2H12l8.6 8.6a2 2 0 0 1 0 2.4Z"/><circle cx="7" cy="7" r="1.2"/></svg>',
  reports: '<svg viewBox="0 0 24 24"><path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 16v-5"/><path d="M13 16V8"/><path d="M18 16v-9"/></svg>',
  admin: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 0 3 1.7 1.7 0 0 0 1.2 2.9 2 2 0 1 1 0 4 1.7 1.7 0 0 0-1.5.5Z"/></svg>',
  platform: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 5 3.4 8.4 8 9.5 4.6-1.1 8-4.5 8-9.5V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
};

const NAV = {
  inventory: { label: 'Inventory', icon: ICONS.inventory },
  pos: { label: 'Sell', icon: ICONS.pos },
  labels: { label: 'Labels', icon: ICONS.labels },
  reports: { label: 'Reports', icon: ICONS.reports },
  admin: { label: 'Shop settings', icon: ICONS.admin },
  platform: { label: 'Tenants', icon: ICONS.platform },
};

/* ------------------------------- boot ------------------------------------ */

async function boot() {
  let data = null;
  try {
    data = await api('/bootstrap');
  } catch {
    data = null;
  }
  if (data && data.user) {
    if (data.scope === 'platform') return startPlatform(data.user);
    return startTenant(data);
  }
  try {
    const p = await platformApi('/me');
    return startPlatform(p.user);
  } catch {
    /* not logged in */
  }
  $('#login').classList.remove('hidden');
  $('#shell').classList.add('hidden');
}

function startTenant(data) {
  if (data.tenant && data.tenant.status === 'suspended') {
    $('#login').classList.remove('hidden');
    $('#shell').classList.add('hidden');
    $('#login-error').textContent = 'This business is suspended. Ask the platform admin to turn it on.';
    return;
  }
  state.me = data.user;
  state.scope = 'tenant';
  state.settings = data.settings || {};
  state.tenant = data.tenant || null;
  state.apps = data.apps || [];
  state.fields = data.fields || [];
  state.types = data.item_types || [];
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  $('#rail-title').textContent = 'Shop Suite';
  $('#rail-sub').textContent = (state.tenant?.name || 'Shop') + (state.tenant?.code ? ' · ' + state.tenant.code : '');
  setPosTitle();
  buildRail();
  fillTypes();
  renderCustomFields();
  $('#report-date').value = new Date().toISOString().slice(0, 10);
  $('#bill-discount').value = state.settings.default_discount || 20;
  const first = state.apps.includes('pos') ? 'pos' : state.apps.includes('inventory') ? 'inventory' : state.apps.includes('labels') ? 'labels' : 'reports';
  showView(first);
}

// The super admin sets this title for the tenant. The default is used when empty.
function setPosTitle() {
  const title = String(state.tenant?.pos_title || '').trim() || 'Surge Point of Sales';
  const el = $('#pos-title');
  if (el) el.textContent = title;
  document.title = title;
}

function startPlatform(user) {
  state.me = user;
  state.scope = 'platform';
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  $('#rail-title').textContent = 'Shop Suite';
  $('#rail-sub').textContent = 'Platform console';
  buildRail();
  showView('platform');
}

function availableViews() {
  if (state.scope === 'platform') return ['platform'];
  const out = [];
  if (state.apps.includes('pos')) out.push('pos');
  if (state.apps.includes('inventory')) out.push('inventory');
  if (state.apps.includes('labels')) out.push('labels');
  if (state.apps.includes('pos')) out.push('reports');
  if (state.me?.role === 'admin') out.push('admin');
  return out;
}

function buildRail() {
  const views = availableViews();
  const rail = $('#rail');
  const savedRail = localStorage.getItem('rail');
  if (savedRail === '1' || (savedRail !== '0' && window.innerWidth >= 1000)) rail.classList.add('open');
  $('#app-nav').innerHTML = views
    .map(
      (key) =>
        `<button class="rail-btn" data-view="${key}" title="${NAV[key].label}"><span class="ico">${NAV[key].icon}</span><span class="lbl">${NAV[key].label}</span></button>`
    )
    .join('');
  $$('#app-nav .rail-btn').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
}

function showView(key) {
  const views = availableViews();
  if (!views.includes(key)) key = views[0];
  if (!key) return;
  state.view = key;
  $$('#app-nav .rail-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === key));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + key));
  $('#detail').innerHTML = '';
  if (key === 'pos') {
    $('#pos-device').textContent = 'Device ' + (state.settings.device_code || 'A');
    showPosTab(state.posTab || 'sell');
    refreshHeld();
  }
  if (key === 'inventory') {
    renderInventoryDetail();
    loadStock($('#stock-search')?.value || '');
    showInvTab(state.invTab || 'products');
  }
  if (key === 'labels') {
    renderLabelsDetail();
    renderLabelFields();
    updateLabelPreview();
  }
  if (key === 'reports') {
    renderReportsDetail();
    runReport();
  }
  if (key === 'admin') {
    renderAdminDetail();
    loadAdmin();
  }
  if (key === 'platform') {
    renderPlatformDetail();
    loadTenants();
  }
}

/* ------------------------------- login ----------------------------------- */

$('#login-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const username = form.get('username');
  const pin = form.get('pin');
  $('#login-error').textContent = '';
  try {
    await api('/login', { body: { username, pin } });
    e.target.reset();
    return boot();
  } catch (err) {
    try {
      await platformApi('/login', { body: { username, pin } });
      e.target.reset();
      return boot();
    } catch (err2) {
      $('#login-error').textContent = err2.status === 401 ? 'Wrong username or PIN.' : err2.message;
    }
  }
});

$('#logout')?.addEventListener('click', async () => {
  await api('/logout', { body: {} }).catch(() => {});
  await platformApi('/logout', { body: {} }).catch(() => {});
  location.reload();
});

$('#rail-toggle')?.addEventListener('click', () => {
  const rail = $('#rail');
  rail.classList.toggle('open');
  localStorage.setItem('rail', rail.classList.contains('open') ? '1' : '0');
});

/* ------------------------------- profile --------------------------------- */

$('#profile-btn')?.addEventListener('click', () => {
  const dialog = $('#profile-dialog');
  $('#profile-form').classList.toggle('hidden', state.scope === 'platform');
  $('#profile-form').elements.name.value = state.me?.name || '';
  $('#profile-msg').textContent = '';
  $('#password-msg').textContent = '';
  $('#password-form').reset();
  dialog.showModal();
});

$('#profile-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/users/me/profile', { body: { name: new FormData(e.target).get('name') } });
    state.me = res.user;
    $('#profile-msg').textContent = 'Saved.';
    toast('Name saved.');
  } catch (err) {
    $('#profile-msg').textContent = err.message;
  }
});

$('#password-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const body = { current_pin: data.get('current_pin'), pin: data.get('pin') };
  try {
    if (state.scope === 'platform') await platformApi('/me/pin', { body });
    else await api('/users/me/pin', { body });
    $('#password-msg').textContent = 'PIN changed.';
    e.target.reset();
  } catch (err) {
    $('#password-msg').textContent = err.message;
  }
});

/* -------------------------------- POS ------------------------------------ */

function currentPosBill() {
  return state.posTab === 'exchanges' ? state.exchangeBill : state.bill;
}

function moneyToCents(text) {
  const num = Number(String(text || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function moneyInput(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

// A small popup that replaces window.prompt and window.confirm.
function openAsk({ title, html = '', okText = 'OK', cancelText = 'Cancel', validate = null }) {
  return new Promise((resolve) => {
    const dlg = $('#ask-dialog');
    $('#ask-title').textContent = title;
    $('#ask-body').innerHTML = html;
    $('#ask-ok').textContent = okText;
    $('#ask-cancel').textContent = cancelText;
    $('#ask-msg').textContent = '';
    const read = () => {
      const out = {};
      $$('#ask-body [data-field]').forEach((el) => {
        out[el.dataset.field] = el.type === 'checkbox' ? el.checked : el.value;
      });
      return out;
    };
    const finish = (value) => {
      $('#ask-ok').removeEventListener('click', onOk);
      $('#ask-cancel').removeEventListener('click', onCancel);
      dlg.removeEventListener('cancel', onEsc);
      if (dlg.open) dlg.close();
      resolve(value);
    };
    const onOk = () => {
      const values = read();
      const bad = validate ? validate(values) : '';
      if (bad) {
        $('#ask-msg').textContent = bad;
        return;
      }
      finish(values);
    };
    const onCancel = () => finish(null);
    const onEsc = (e) => {
      e.preventDefault();
      finish(null);
    };
    $('#ask-ok').addEventListener('click', onOk);
    $('#ask-cancel').addEventListener('click', onCancel);
    dlg.addEventListener('cancel', onEsc);
    dlg.showModal();
    setTimeout(() => $('#ask-body input, #ask-body textarea, #ask-body select')?.focus(), 30);
  });
}

function showResult({ title, html, printUrl = '' }) {
  const dlg = $('#result-dialog');
  $('#result-title').textContent = title;
  $('#result-body').innerHTML = html || '';
  const printBtn = $('#result-print');
  printBtn.classList.toggle('hidden', !printUrl);
  printBtn.onclick = () => {
    if (printUrl) window.open(printUrl, '_blank', 'width=380,height=680');
  };
  $('#result-close').onclick = () => dlg.close();
  dlg.showModal();
}

/* ------------------------------ bill lines -------------------------------- */

function linesTableHtml(bill) {
  if (!bill || !(bill.lines || []).length) return '<tr><td colspan="6" class="muted">No items yet.</td></tr>';
  return bill.lines
    .map(
      (l) => `<tr class="${l.kind !== 'sale' ? 'credit-row' : ''}">
        <td>${esc(l.description)}</td>
        <td class="num">${l.marked_price ? plain(l.marked_price) : '—'}</td>
        <td class="num">${
          l.kind === 'sale'
            ? `<input class="line-price" data-id="${l.id}" inputmode="decimal" value="${moneyInput(l.selling_price)}" />`
            : plain(l.selling_price)
        }</td>
        <td class="num"><input class="line-qty" data-id="${l.id}" type="number" min="1" value="${l.qty}" /></td>
        <td class="num">${plain(l.selling_price * l.qty)}</td>
        <td class="num row-actions"><button class="ghost danger-text line-del" data-id="${l.id}">Remove</button></td>
      </tr>`
    )
    .join('');
}

function bindLineRows(tbody, bill) {
  if (!tbody) return;
  tbody.querySelectorAll('.line-del').forEach((b) => b.addEventListener('click', () => removeLine(bill, b.dataset.id)));
  tbody.querySelectorAll('.line-qty').forEach((b) =>
    b.addEventListener('change', () => changeLine(bill, b.dataset.id, { qty: Math.max(1, Number(b.value) || 1) }))
  );
  tbody.querySelectorAll('.line-price').forEach((b) => {
    const commit = () => changeLine(bill, b.dataset.id, { selling_price: b.value });
    b.addEventListener('change', commit);
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        b.blur();
      }
    });
  });
}

function setBill(bill) {
  if (state.bill && state.bill.id === bill.id) state.bill = bill;
  if (state.returnBill && state.returnBill.id === bill.id) state.returnBill = bill;
  if (state.exchangeBill && state.exchangeBill.id === bill.id) state.exchangeBill = bill;
}

async function changeLine(bill, lineId, body) {
  if (!bill) return;
  try {
    const updated = await api('/bills/' + bill.id + '/lines/' + lineId, { method: 'PATCH', body });
    setBill(updated);
    refreshBillViews();
  } catch (err) {
    toast(err.message, true);
    refreshBillViews();
  }
}

async function removeLine(bill, lineId) {
  if (!bill) return;
  try {
    const updated = await api('/bills/' + bill.id + '/lines/' + lineId, { method: 'DELETE' });
    setBill(updated);
    refreshBillViews();
  } catch (err) {
    toast(err.message, true);
  }
}

function refreshBillViews() {
  if (state.posTab === 'exchanges') renderExchangePanel();
  else renderBill();
  paintTotals();
}

/* -------------------------------- sell ------------------------------------ */

function renderBill() {
  const tbody = $('#bill-lines');
  if (!tbody) return;
  const bill = state.bill;
  if (!bill) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted">Scan an item to start a bill.</td></tr>';
    $('#bill-label').textContent = 'New bill';
    $('#bill-kind').textContent = '';
    $('#pos-sub').textContent = 'Scan an item to start a bill.';
    paintTotals();
    return;
  }
  $('#bill-label').textContent = bill.label || 'Current bill';
  $('#bill-kind').textContent = 'Sale';
  $('#pos-sub').textContent = (bill.lines || []).length + ' line(s) on this bill.';
  const disc = $('#bill-discount');
  if (disc && document.activeElement !== disc) disc.value = bill.discount_pct ?? 0;
  tbody.innerHTML = linesTableHtml(bill);
  bindLineRows(tbody, bill);
  paintTotals();
}

async function ensureBill() {
  if (state.bill && state.bill.status === 'open') return state.bill;
  const bill = await api('/bills', { body: {} });
  state.bill = bill;
  renderBill();
  return bill;
}

async function addByCode(code) {
  const value = String(code || '').trim();
  if (!value) return;
  const qty = Math.max(1, Number($('#scan-qty')?.value) || 1);
  try {
    const bill = await ensureBill();
    const data = await api('/bills/' + bill.id + '/scan', { body: { code: value.toUpperCase(), qty } });
    state.bill = data.bill;
    if ($('#scan')) $('#scan').value = '';
    if ($('#scan-qty')) $('#scan-qty').value = 1;
    $('#sell-msg').textContent = '';
    $('#sell-msg').className = 'msg';
    renderBill();
    paintPayment();
    $('#scan')?.focus();
  } catch (err) {
    $('#sell-msg').textContent = err.message;
    $('#sell-msg').className = 'msg error';
    $('#scan')?.select();
  }
}

// The scan box is also a search box. It searches names, SKU codes and barcodes.
function attachScanSearch(inputEl, resultsEl, onPick) {
  if (!inputEl || !resultsEl) return;
  let rows = [];
  let index = -1;
  let timer = null;
  const hide = () => {
    resultsEl.classList.add('hidden');
    resultsEl.innerHTML = '';
    index = -1;
  };
  const paint = () => {
    resultsEl.innerHTML = rows
      .map(
        (r, i) => `<button type="button" class="scan-item ${i === index ? 'active' : ''}" data-i="${i}">
          <span class="si-name">${esc(r.custom_name)}${r.brand ? ' · ' + esc(r.brand) : ''}</span>
          <span class="si-meta">${esc(r.item_type)} · size ${esc(r.size)} · ${esc(r.code)} · ${money(r.marked_price)} · ${r.qty} in stock</span>
        </button>`
      )
      .join('');
    resultsEl.classList.toggle('hidden', !rows.length);
    resultsEl.querySelectorAll('.scan-item').forEach((b) =>
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const row = rows[Number(b.dataset.i)];
        rows = [];
        hide();
        if (row) onPick(row);
      })
    );
  };
  const run = async (q) => {
    try {
      rows = (await api('/skus?q=' + encodeURIComponent(q))).slice(0, 8);
    } catch {
      rows = [];
    }
    index = rows.length ? 0 : -1;
    paint();
  };
  inputEl.addEventListener('input', () => {
    const q = inputEl.value.trim();
    clearTimeout(timer);
    if (!q) {
      rows = [];
      hide();
      return;
    }
    timer = setTimeout(() => run(q), 180);
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && rows.length) {
      e.preventDefault();
      index = (index + 1) % rows.length;
      paint();
    } else if (e.key === 'ArrowUp' && rows.length) {
      e.preventDefault();
      index = (index - 1 + rows.length) % rows.length;
      paint();
    } else if (e.key === 'Escape') {
      rows = [];
      hide();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (rows[index]) {
        const row = rows[index];
        rows = [];
        hide();
        onPick(row);
      } else {
        onPick({ code: inputEl.value.trim() });
      }
    }
  });
  inputEl.addEventListener('blur', () => setTimeout(hide, 160));
}

/* ------------------------------- payment ---------------------------------- */

function paymentAmounts() {
  const bill = currentPosBill();
  const total = bill ? bill.total : 0;
  const cash = moneyToCents($('#pay-cash')?.value);
  const card = moneyToCents($('#pay-card')?.value);
  return { total, cash, card, tendered: cash + card, change: cash + card - total };
}

function paintPayment() {
  const info = $('#pay-info');
  if (!info) return;
  const { total, cash, card, tendered, change } = paymentAmounts();
  if (total < 0) {
    info.innerHTML = `<div class="pay-line ok"><span>Refund due</span><strong>${plain(-total)}</strong></div>`;
    return;
  }
  if (!cash && !card) {
    info.innerHTML = '<p class="muted small">Type the cash received and press Enter. Add a card amount for a split payment.</p>';
    return;
  }
  let html = '';
  if (tendered < total) {
    html += `<div class="pay-line"><span>Still to pay</span><strong>${plain(total - tendered)}</strong></div>`;
  } else {
    html += `<div class="pay-line ok"><span>Change due</span><strong>${plain(change)}</strong></div>`;
  }
  if (cash && card) html += `<div class="muted small">Split payment: ${plain(cash)} cash and ${plain(card)} card.</div>`;
  info.innerHTML = html;
}

function clearPayment() {
  if ($('#pay-cash')) $('#pay-cash').value = '';
  if ($('#pay-card')) $('#pay-card').value = '';
  paintPayment();
}

function applyCash() {
  const cash = $('#pay-cash');
  if (cash && cash.value.trim()) cash.value = moneyInput(moneyToCents(cash.value));
  const card = $('#pay-card');
  if (card && card.value.trim()) card.value = moneyInput(moneyToCents(card.value));
  paintPayment();
}

function paintTotals() {
  const bill = currentPosBill();
  const sub = $('#t-sub');
  if (!sub) return;
  const credits = bill
    ? (bill.lines || []).filter((l) => l.kind === 'credit').reduce((s, l) => s + l.selling_price * l.qty, 0)
    : 0;
  sub.textContent = plain(bill ? bill.subtotal : 0);
  $('#t-disc').textContent = plain(bill ? bill.discount_total : 0);
  $('#t-credit').textContent = plain(credits);
  $('#t-total').textContent = plain(bill ? bill.total : 0);
  paintPayment();
}

async function closeBill() {
  const bill = currentPosBill();
  if (!bill) return toast('There is no bill to close.', true);
  if (!(bill.lines || []).length) return toast('The bill has no items.', true);
  const { total, cash, card, tendered } = paymentAmounts();
  let payments;
  if (total < 0) {
    if (cash || card) return toast('This bill gives money back. Leave both payment boxes empty.', true);
    payments = [{ method: 'cash', amount: Number((total / 100).toFixed(2)) }];
  } else if (!cash && !card) {
    payments = [{ method: 'cash', amount: Number((total / 100).toFixed(2)) }];
  } else {
    if (tendered < total) return toast('Payment is less than the total.', true);
    payments = [];
    if (cash) payments.push({ method: 'cash', amount: Number((cash / 100).toFixed(2)) });
    if (card) payments.push({ method: 'card', amount: Number((card / 100).toFixed(2)) });
  }
  const paid = payments.reduce((s, p) => s + Math.round(p.amount * 100), 0);
  const change = paid - total;
  const rows = payments
    .map((p) => `<div><span class="muted">${p.method === 'card' ? 'Card' : 'Cash'}</span><strong>${money(Math.round(p.amount * 100))}</strong></div>`)
    .join('');
  const summary = `<div class="totals">
    <div><span class="muted">Payable</span><strong>${money(total)}</strong></div>
    ${rows}
    <div class="grand"><span>${total < 0 ? 'Refund due' : 'Change due'}</span><strong>${money(Math.abs(total < 0 ? total : change))}</strong></div>
  </div>`;
  const go = await openAsk({
    title: bill.kind === 'return' ? 'Complete this exchange?' : 'Take payment',
    html: summary,
    okText: bill.kind === 'return' ? 'Complete' : 'Close bill',
  });
  if (!go) return;
  try {
    const data = await api('/bills/' + bill.id + '/close', { body: { payments } });
    const wasExchange = bill.kind === 'return';
    if (wasExchange) {
      state.exchangeBill = null;
      state.exchangeOriginal = null;
    } else {
      state.bill = null;
    }
    clearPayment();
    if (wasExchange) renderExchangePanel();
    else renderBill();
    paintTotals();
    const changeLine =
      data.change > 0 ? `<div class="grand"><span>Change due</span><strong>${money(data.change)}</strong></div>` : '';
    const loyaltyLine =
      data.loyalty > 0
        ? `<p class="muted small">Loyalty credit for the next visit: ${money(data.loyalty)}. It prints on the receipt.</p>`
        : '';
    showResult({
      title: wasExchange ? 'Exchange complete' : 'Bill closed',
      html: `<div class="totals">
          <div><span class="muted">Bill</span><strong>${esc(data.bill.number)}</strong></div>
          <div><span class="muted">Payable</span><strong>${money(data.bill.total)}</strong></div>
          ${changeLine}
        </div>${loyaltyLine}`,
      printUrl: '/receipt.html?id=' + encodeURIComponent(data.bill.id) + '&print=1',
    });
    $('#scan')?.focus();
  } catch (err) {
    toast(err.message, true);
  }
}

/* -------------------------------- detail ---------------------------------- */

function returnDetailHtml() {
  const bill = state.returnBill;
  const credit = bill ? -bill.total : 0;
  return `
    <div class="panel detail-panel">
      <h3>Return summary</h3>
      ${
        bill
          ? `<div class="totals">
              <div><span class="muted">Pieces back</span><strong>${(bill.lines || [])
                .filter((l) => l.kind === 'return')
                .reduce((s, l) => s + l.qty, 0)}</strong></div>
              <div class="grand"><span>Value</span><strong>${plain(credit)}</strong></div>
            </div>
            <button id="return-voucher" class="primary big" ${credit <= 0 ? 'disabled' : ''}>Issue voucher</button>
            <p class="muted small">A voucher is single use and has no expiry.</p>`
          : '<p class="empty-tip">Find a bill in the Returns tab.</p>'
      }
    </div>`;
}

function posDetailHtml() {
  if (state.posTab === 'returns') return returnDetailHtml();
  if (state.posTab === 'held') {
    return `<div class="panel detail-panel"><h3>Held bills</h3><p class="muted small">A held bill keeps its items. Pick Resume to load it back into Sell.</p></div>`;
  }
  const heading = state.posTab === 'exchanges' ? 'Exchange balance' : 'Payment';
  return `
    <div class="panel detail-panel">
      <h3>${heading}</h3>
      <div class="totals">
        <div><span class="muted">Marked total</span><strong id="t-sub">0.00</strong></div>
        <div><span class="muted">Discount</span><strong id="t-disc">0.00</strong></div>
        <div><span class="muted">Voucher / credit</span><strong id="t-credit">0.00</strong></div>
        <div class="grand"><span>Payable</span><strong id="t-total">0.00</strong></div>
      </div>
      <div class="pay-grid">
        <label>Cash received <input id="pay-cash" inputmode="decimal" autocomplete="off" placeholder="0.00" /></label>
        <label>Card <input id="pay-card" inputmode="decimal" autocomplete="off" placeholder="0.00" /></label>
      </div>
      <div id="pay-info" class="pay-info"></div>
      <div class="pay-buttons">
        <button id="pay-apply" class="ghost">Apply cash</button>
        <button id="pay-clear" class="ghost">Clear</button>
      </div>
      <button id="pay-close" class="primary big">${state.posTab === 'exchanges' ? 'Complete exchange' : 'Take payment'}</button>
      <hr />
      <h3>Voucher or loyalty credit</h3>
      <p class="muted small">One code per bill. Codes cannot be stacked.</p>
      <div class="row">
        <input id="redeem-code" placeholder="Voucher or credit code" />
        <button id="redeem-btn" class="ghost">Apply</button>
      </div>
      <div id="bill-credits" class="small muted"></div>
    </div>`;
}

function renderPosDetail() {
  $('#detail').innerHTML = posDetailHtml();
  if (state.posTab === 'returns') {
    $('#return-voucher')?.addEventListener('click', issueVoucher);
    return;
  }
  if (state.posTab === 'held') return;
  $('#pay-close')?.addEventListener('click', closeBill);
  $('#redeem-btn')?.addEventListener('click', redeemCode);
  $('#redeem-code')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      redeemCode();
    }
  });
  $('#pay-apply')?.addEventListener('click', applyCash);
  $('#pay-clear')?.addEventListener('click', clearPayment);
  ['#pay-cash', '#pay-card'].forEach((sel) => {
    const el = $(sel);
    el?.addEventListener('input', paintPayment);
    el?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyCash();
      }
    });
  });
  paintTotals();
}

function showPosTab(tab) {
  state.posTab = tab;
  $$('#pos-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['sell', 'returns', 'exchanges', 'held'].forEach((key) => $('#tab-' + key)?.classList.toggle('hidden', key !== tab));
  renderPosDetail();
  if (tab === 'sell') {
    renderBill();
    setTimeout(() => $('#scan')?.focus(), 0);
  }
  if (tab === 'returns') renderReturnPanel();
  if (tab === 'exchanges') renderExchangePanel();
  if (tab === 'held') refreshHeld();
  paintTotals();
}

/* ------------------------------- credits ---------------------------------- */

async function redeemCode() {
  const code = $('#redeem-code').value.trim();
  if (!code) return;
  try {
    const bill = state.posTab === 'exchanges' ? state.exchangeBill : await ensureBill();
    if (!bill) return toast('Find the original bill first.', true);
    const data = await api('/bills/' + bill.id + '/redeem', { body: { code } });
    setBill(data);
    $('#redeem-code').value = '';
    renderPosDetail();
    refreshBillViews();
  } catch (err) {
    toast(err.message, true);
  }
}

/* -------------------------------- held ------------------------------------ */

async function refreshHeld() {
  const el = $('#held-list');
  if (!el) return;
  let bills = [];
  try {
    bills = await api('/bills?status=held');
  } catch {
    bills = [];
  }
  const count = $('#held-count');
  if (count) count.textContent = bills.length ? String(bills.length) : '';
  el.innerHTML = bills.length
    ? bills
        .map(
          (b) => `<div class="held-item"><span>${esc(b.label || 'Bill')}<br><span class="muted small">${money(b.total)}</span></span>
        <button class="ghost" data-id="${b.id}">Resume</button></div>`
        )
        .join('')
    : '<p class="muted small">No held bills.</p>';
  $$('#held-list button').forEach((b) => b.addEventListener('click', () => resumeHeld(b.dataset.id)));
}

async function resumeHeld(id) {
  try {
    if (state.bill && (state.bill.lines || []).length) {
      const ok = await openAsk({
        title: 'Load the held bill?',
        html: '<p>The bill on screen is held first, so its items are kept.</p>',
        okText: 'Load held bill',
      });
      if (!ok) return;
      await api('/bills/' + state.bill.id + '/status', {
        body: { status: 'held', label: state.bill.label || 'Auto-held' },
      });
    }
    state.bill = await api('/bills/' + id);
    showPosTab('sell');
    renderBill();
    toast('Held bill loaded.');
    refreshHeld();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------- returns and exchanges -------------------------- */

async function findBill(kind) {
  const input = $(kind === 'return' ? '#return-bill' : '#exchange-bill');
  const number = input ? input.value.trim() : '';
  if (!number) return toast('Type the bill number first.', true);
  try {
    const data = await api('/returns', { body: { bill_number: number } });
    if (kind === 'return') {
      state.returnBill = data.bill;
      state.original = data.original;
    } else {
      state.exchangeBill = data.bill;
      state.exchangeOriginal = data.original;
    }
    if (kind === 'return') renderReturnPanel();
    else renderExchangePanel();
    renderPosDetail();
    paintTotals();
  } catch (err) {
    toast(err.message, true);
  }
}

function originalLinesHtml(original, bill, kind) {
  if (!original) return '';
  const rows = (original.lines || []).filter((l) => l.kind === 'sale');
  if (!rows.length) return '<p class="empty-tip">This bill has no sale lines.</p>';
  return `<div class="table-wrap"><table class="lines">
    <thead><tr><th>Item</th><th class="num">Paid</th><th class="num">Qty</th><th>State</th><th></th></tr></thead>
    <tbody>${rows
      .map((l) => {
        const onBill = (bill?.lines || []).some((x) => x.kind === 'return' && x.description === 'RETURN · ' + l.description);
        const returned = Number(l.returned_qty || 0);
        const gone = onBill || returned >= l.qty;
        const stateText = onBill ? 'On this bill' : returned > 0 ? 'Returned before' : '';
        return `<tr>
          <td>${esc(l.description)}</td>
          <td class="num">${plain(l.selling_price)}</td>
          <td class="num">${l.qty}</td>
          <td class="muted small">${stateText}</td>
          <td class="num"><button class="ghost return-line" data-id="${l.id}" ${gone ? 'disabled' : ''}>Return</button></td>
        </tr>`;
      })
      .join('')}</tbody>
  </table></div>`;
}

function renderReturnPanel() {
  const el = $('#return-panel');
  if (!el) return;
  const bill = state.returnBill;
  const original = state.original;
  if (!bill) {
    el.innerHTML = `
      <h2>Returns</h2>
      <p class="muted small">Find the original bill. Then mark the pieces that come back. A return with no new item gives a voucher.</p>
      <div class="row"><input id="return-bill" placeholder="Bill number" /><button id="return-find" class="primary">Find bill</button></div>
      <p class="msg" id="return-msg"></p>`;
    $('#return-find')?.addEventListener('click', () => findBill('return'));
    $('#return-bill')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') findBill('return');
    });
    return;
  }
  el.innerHTML = `
    <div class="row between">
      <h2>Return · ${esc(original?.number || '')}</h2>
      <button id="return-clear" class="ghost">Clear</button>
    </div>
    <p class="muted small">Choose the pieces that come back. Ask an Admin or Manager for the 6-digit approval code.</p>
    ${originalLinesHtml(original, bill, 'return')}
    <p class="msg" id="return-msg"></p>`;
  $('#return-clear')?.addEventListener('click', clearReturn);
  $$('#return-panel .return-line').forEach((b) => b.addEventListener('click', () => startReturnLine('return', b.dataset.id)));
  if (!$('#return-note')) el.insertAdjacentHTML('beforeend', '<p class="muted small" id="return-note"></p>');
}

function attachExchangeSearch() {
  attachScanSearch($('#ex-scan'), $('#ex-results'), (row) => addToExchange(row.code));
  $('#ex-add')?.addEventListener('click', () => addToExchange($('#ex-scan')?.value));
}

async function addToExchange(code) {
  const bill = state.exchangeBill;
  if (!bill) return toast('Find the original bill first.', true);
  const value = String(code || '').trim();
  if (!value) return;
  const qty = Math.max(1, Number($('#ex-qty')?.value) || 1);
  try {
    const data = await api('/bills/' + bill.id + '/scan', { body: { code: value.toUpperCase(), qty } });
    state.exchangeBill = data.bill;
    if ($('#ex-scan')) $('#ex-scan').value = '';
    if ($('#ex-qty')) $('#ex-qty').value = 1;
    renderExchangePanel();
    paintTotals();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderExchangePanel() {
  const el = $('#exchange-panel');
  if (!el) return;
  const bill = state.exchangeBill;
  const original = state.exchangeOriginal;
  if (!bill) {
    el.innerHTML = `
      <h2>Exchanges</h2>
      <p class="muted small">Find the original bill, take back the pieces, then add the new pieces. You can take or refund the difference.</p>
      <div class="row"><input id="exchange-bill" placeholder="Bill number" /><button id="exchange-find" class="primary">Find bill</button></div>`;
    $('#exchange-find')?.addEventListener('click', () => findBill('exchange'));
    $('#exchange-bill')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') findBill('exchange');
    });
    return;
  }
  el.innerHTML = `
    <div class="row between">
      <h2>Exchange · ${esc(original?.number || '')}</h2>
      <button id="exchange-clear" class="ghost">Clear</button>
    </div>
    <h3>Pieces that come back</h3>
    ${originalLinesHtml(original, bill, 'exchange')}
    <h3 style="margin-top:16px">New pieces</h3>
    <div class="scan-row">
      <div class="scan-wrap">
        <input id="ex-scan" class="scan" autocomplete="off" placeholder="Scan a barcode, or type a name or SKU code" />
        <div id="ex-results" class="scan-results hidden"></div>
      </div>
      <input id="ex-qty" class="qty" type="number" min="1" value="1" title="Quantity" />
      <button id="ex-add" class="primary">Add</button>
    </div>
    <div class="table-wrap">
      <table class="lines">
        <thead><tr><th>Item</th><th class="num">Marked</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th><th></th></tr></thead>
        <tbody id="ex-lines">${linesTableHtml(bill)}</tbody>
      </table>
    </div>
    <p class="muted small">The right column shows the difference to pay or refund.</p>`;
  $('#exchange-clear')?.addEventListener('click', clearExchange);
  $$('#exchange-panel .return-line').forEach((b) => b.addEventListener('click', () => startReturnLine('exchange', b.dataset.id)));
  bindLineRows($('#ex-lines'), bill);
  attachExchangeSearch();
}

async function startReturnLine(kind, lineId) {
  const bill = kind === 'return' ? state.returnBill : state.exchangeBill;
  if (!bill) return;
  const res = await openAsk({
    title: 'Approve this return',
    html: `<label class="check"><input type="checkbox" data-field="checklist" /> Hang tag is on, the item is not worn or washed, and it is not innerwear</label>
      <label>Approval code from an Admin or Manager
        <input data-field="approval" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="6-digit code" />
      </label>`,
    okText: 'Return item',
    validate: (v) => {
      if (!v.checklist) return 'Tick the checklist first.';
      if (!String(v.approval || '').trim()) return 'The approval code is needed.';
      return '';
    },
  });
  if (!res) return;
  try {
    const updated = await api('/bills/' + bill.id + '/return-line', {
      method: 'POST',
      body: { line_id: lineId, approval: String(res.approval).trim(), checklist_ok: true },
    });
    setBill(updated);
    if (kind === 'return') renderReturnPanel();
    else renderExchangePanel();
    renderPosDetail();
    paintTotals();
    toast('Returned piece added.');
  } catch (err) {
    toast(err.message, true);
  }
}

async function clearReturn() {
  if (state.returnBill) await api('/bills/' + state.returnBill.id + '/status', { body: { status: 'discarded' } }).catch(() => {});
  state.returnBill = null;
  state.original = null;
  renderReturnPanel();
  renderPosDetail();
  paintTotals();
}

async function clearExchange() {
  if (state.exchangeBill) await api('/bills/' + state.exchangeBill.id + '/status', { body: { status: 'discarded' } }).catch(() => {});
  state.exchangeBill = null;
  state.exchangeOriginal = null;
  renderExchangePanel();
  renderPosDetail();
  paintTotals();
}

async function issueVoucher() {
  const bill = state.returnBill;
  if (!bill) return;
  if (!(bill.lines || []).length) return toast('Add the returned pieces first.', true);
  const value = -bill.total;
  const go = await openAsk({
    title: 'Issue a voucher?',
    html: `<p>This closes the return and gives a voucher for ${money(value)}. The pieces go back into stock.</p>`,
    okText: 'Issue voucher',
  });
  if (!go) return;
  try {
    const data = await api('/bills/' + bill.id + '/voucher', { method: 'POST', body: {} });
    state.returnBill = null;
    state.original = null;
    renderReturnPanel();
    renderPosDetail();
    paintTotals();
    showResult({
      title: 'Voucher issued',
      html: `<div class="totals">
          <div><span class="muted">Code</span><strong class="mono">${esc(data.voucher.code)}</strong></div>
          <div class="grand"><span>Value</span><strong>${money(data.voucher.amount)}</strong></div>
        </div>
        <p class="muted small">Give the code to the customer. It is single use and cannot be stacked.</p>`,
      printUrl: '/receipt.html?code=' + encodeURIComponent(data.voucher.code) + '&print=1',
    });
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------ bindings ---------------------------------- */

$$('#pos-tabs .tab').forEach((b) => b.addEventListener('click', () => showPosTab(b.dataset.tab)));
$('#held-refresh')?.addEventListener('click', refreshHeld);
$('#scan-add')?.addEventListener('click', () => addByCode($('#scan')?.value));
attachScanSearch($('#scan'), $('#scan-results'), (row) => addByCode(row.code));

$('#bill-discount')?.addEventListener('change', async (e) => {
  try {
    const bill = await ensureBill();
    state.bill = await api('/bills/' + bill.id + '/discount', { body: { discount_pct: Number(e.target.value) } });
    renderBill();
    paintPayment();
  } catch (err) {
    toast(err.message, true);
  }
});

$('#bill-hold')?.addEventListener('click', async () => {
  try {
    const bill = await ensureBill();
    if (!(bill.lines || []).length) return toast('The bill is empty.', true);
    const res = await openAsk({
      title: 'Hold this bill',
      html: '<label>Name this bill<input data-field="label" placeholder="For example: blue shirt customer" /></label>',
      okText: 'Hold bill',
    });
    if (!res) return;
    await api('/bills/' + bill.id + '/status', { body: { status: 'held', label: String(res.label || '').trim() } });
    state.bill = null;
    renderBill();
    paintTotals();
    await refreshHeld();
    toast('Bill held.');
  } catch (err) {
    toast(err.message, true);
  }
});

$('#bill-clear')?.addEventListener('click', async () => {
  try {
    const bill = await ensureBill();
    if (!(bill.lines || []).length) {
      state.bill = null;
      renderBill();
      return;
    }
    const go = await openAsk({
      title: 'Discard this bill?',
      html: '<p>The items come off the bill and are not sold.</p>',
      okText: 'Discard bill',
    });
    if (!go) return;
    await api('/bills/' + bill.id + '/status', { body: { status: 'discarded' } });
    state.bill = null;
    renderBill();
    paintTotals();
    await refreshHeld();
  } catch (err) {
    toast(err.message, true);
  }
});

/* ----------------------------- inventory --------------------------------- */

function renderInventoryDetail() {
  const row = state.selectedStock;
  const d = $('#detail');
  if (!row) {
    d.innerHTML =
      '<div class="panel detail-panel"><h3>Item detail</h3><p class="empty-tip">Pick an item in the list to see its stock and moves.</p></div>' +
      inventoryCustomFieldsPanel();
    return;
  }
  const customRows = state.fields
    .filter((f) => f.app_key === 'inventory')
    .map((f) => {
      const value = row.custom?.[f.field_key];
      return value ? `<div><span class="muted small">${esc(f.label)}</span><br>${esc(value)}</div>` : '';
    })
    .filter(Boolean)
    .join('');
  const typeSizes = state.types.find((t) => t.id === row.item_type_id)?.sizes || [];
  const siblings = state.stockRows.filter((r) => r.product_id === row.product_id);
  const variantChips = (typeSizes.length ? typeSizes : [row.size])
    .map((size) => {
      const hit = siblings.find((r) => r.size === size);
      return `<button class="ghost size-chip" data-id="${hit ? esc(hit.id) : ''}" data-size="${esc(size)}">${esc(size)} · ${hit ? hit.qty : '—'}</button>`;
    })
    .join('');
  const moves = state.selectedMoves
    .slice(0, 8)
    .map(
      (m) =>
        `<tr><td>${esc((m.created_at || '').replace('T', ' ').slice(0, 16))}</td><td>${esc(m.kind)}</td><td class="num">${m.qty}</td></tr>`
    )
    .join('');
  d.innerHTML = `
    <div class="panel detail-panel">
      <div class="row between"><h3>${esc(row.custom_name)}</h3><span class="pill">${row.qty} in stock</span></div>
      <p class="muted small mono">${esc(row.code)} · ${esc(row.size)}</p>
      <div class="grid2" style="gap:8px">
        <div><span class="muted small">Marked price</span><br><strong>${plain(row.marked_price)}</strong></div>
        <div><span class="muted small">Cost code</span><br><strong class="mono">${esc(row.cost_code)}</strong></div>
        <div><span class="muted small">Item type</span><br>${esc(row.item_type)}</div>
        <div><span class="muted small">Brand</span><br>${esc(row.brand || '—')}</div>
      </div>
      ${customRows ? '<hr><div class="grid2" style="gap:8px">' + customRows + '</div>' : ''}
      <div style="margin-top:12px">
        <h3>Sizes</h3>
        <p class="muted small">Press a size to set its stock. A dash means no stock entry yet.</p>
        <div class="row wrap">${variantChips}</div>
      </div>
      <div class="row" style="margin-top:12px"><button id="adjust-btn" class="ghost">Adjust stock</button></div>
    </div>
    <div class="panel detail-panel">
      <h3>Last stock moves</h3>
      <table class="list"><thead><tr><th>When</th><th>Kind</th><th class="num">Qty</th></tr></thead><tbody>
        ${moves || '<tr><td colspan="3" class="muted">No moves yet.</td></tr>'}
      </tbody></table>
    </div>`;
  $('#adjust-btn')?.addEventListener('click', () => adjustStock());
  $$('#detail .size-chip').forEach((b) =>
    b.addEventListener('click', () => {
      const hit = state.stockRows.find((r) => r.id === b.dataset.id);
      adjustStock(
        hit || { product_id: row.product_id, size: b.dataset.size, qty: 0, custom_name: row.custom_name }
      );
    })
  );
}

function inventoryCustomFieldsPanel() {
  const defs = state.fields.filter((f) => f.app_key === 'inventory');
  if (!defs.length) return '';
  return (
    '<div class="panel detail-panel"><h3>Fields for this shop</h3><p class="muted small">The platform admin allows these fields.</p>' +
    defs.map((f) => `<div class="type-chip"><span>${esc(f.label)}</span><span class="muted">${esc(f.type)}</span></div>`).join('') +
    '</div>'
  );
}

async function loadStock(query) {
  try {
    const rows = await api('/skus?q=' + encodeURIComponent(query || ''));
    state.stockRows = rows;
    const tbody = $('#stock-table');
    $('#inv-count').textContent = rows.length + (rows.length === 1 ? ' line' : ' lines');
    tbody.innerHTML = rows.length
      ? rows
          .map(
            (r) => `<tr class="pick ${state.selectedStock?.id === r.id ? 'selected' : ''}" data-id="${r.id}">
        <td class="mono">${esc(r.code)}</td>
        <td>${esc(r.custom_name)}${r.brand ? ' · ' + esc(r.brand) : ''}</td>
        <td>${esc(r.size)}</td>
        <td class="num">${plain(r.marked_price)}</td>
        <td class="num mono">${esc(r.cost_code)}</td>
        <td class="num ${r.qty <= 0 ? 'low' : ''}">${r.qty}</td>
        <td class="num"><button class="ghost adjust-row" data-id="${r.id}">Adjust</button></td>
      </tr>`
          )
          .join('')
      : '<tr><td colspan="7" class="muted">No items.</td></tr>';
    $$('#stock-table tr.pick').forEach((tr) => tr.addEventListener('click', () => selectStock(tr.dataset.id)));
    $$('#stock-table .adjust-row').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectStock(b.dataset.id).then(adjustStock);
      })
    );
  } catch (err) {
    toast(err.message, true);
  }
}

async function selectStock(id) {
  const row = state.stockRows.find((r) => r.id === id);
  if (!row) return;
  state.selectedStock = row;
  $$('#stock-table tr.pick').forEach((tr) => tr.classList.toggle('selected', tr.dataset.id === id));
  state.selectedMoves = await api('/stock/moves?sku_id=' + encodeURIComponent(id)).catch(() => []);
  renderInventoryDetail();
}

const STOCK_REASONS = ['correction', 'received', 'damaged', 'lost', 'theft', 'found'];

// Stock is changed in a pop-up. The typed number becomes the new stock.
async function adjustStock(row) {
  const target = row || state.selectedStock;
  if (!target) return;
  const values = await openAsk({
    title: 'Adjust stock',
    html: `
      <p class="muted small">${esc(target.custom_name || '')}${target.size ? ' · ' + esc(target.size) : ''} · <span class="mono">${esc(target.code || 'new code')}</span></p>
      <label>Pieces in stock now <input data-field="set_qty" type="number" min="0" step="1" value="${Number(target.qty) || 0}" /></label>
      <label>Reason <select data-field="reason">${STOCK_REASONS.map((r) => `<option value="${r}">${r}</option>`).join('')}</select></label>
      <label>Note <input data-field="note" placeholder="Optional" /></label>
      <p class="muted small">The number you type becomes the new stock. The old value stays in the stock ledger.</p>`,
    okText: 'Save stock',
    validate: (v) => {
      const n = Number(v.set_qty);
      if (String(v.set_qty).trim() === '' || !Number.isFinite(n) || n < 0) return 'Enter a quantity of 0 or more.';
      if (!Number.isInteger(n)) return 'Use whole pieces only.';
      return '';
    },
  });
  if (!values) return;
  try {
    const res = await api('/stock/adjust', {
      body: {
        sku_id: target.id || '',
        product_id: target.product_id || '',
        size: target.size || '',
        set_qty: Number(values.set_qty),
        reason: values.reason,
        note: String(values.note || ''),
      },
    });
    toast(res.changed ? 'Stock is now ' + res.qty + '.' : 'Stock did not change.');
    await loadStock($('#stock-search')?.value || '');
    await selectStock(res.sku.id);
  } catch (err) {
    toast(err.message, true);
  }
}

/* The inventory tabs. Products, Add stock and Import stock are separate screens. */
function showInvTab(tab) {
  state.invTab = tab;
  $$('#inv-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.inv === tab));
  ['products', 'add', 'import'].forEach((key) => $('#tab-inv-' + key)?.classList.toggle('hidden', key !== tab));
  if (tab === 'products') loadStock($('#stock-search')?.value || '');
  if (tab === 'add') setTimeout(() => $('#product-form')?.elements.custom_name?.focus(), 0);
}

$$('#inv-tabs .tab').forEach((b) => b.addEventListener('click', () => showInvTab(b.dataset.inv)));

$('#stock-search')?.addEventListener('input', (e) => loadStock(e.target.value));
$('#stock-refresh')?.addEventListener('click', () => loadStock($('#stock-search').value));

function fillTypes() {
  const select = $('#product-type');
  if (!select) return;
  select.innerHTML = state.types.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  const preferred = state.types.find((t) => /trouser/i.test(t.name)) || state.types[0];
  if (preferred) select.value = preferred.id;
  renderSizeGrid();
}

function renderSizeGrid() {
  const type = state.types.find((t) => t.id === $('#product-type')?.value);
  const grid = $('#size-grid');
  if (!grid) return;
  grid.innerHTML = (type?.sizes || ['S', 'M', 'L'])
    .map((size) => `<label class="size-cell"><span>${esc(size)}</span><input type="number" min="0" value="0" data-size="${esc(size)}"></label>`)
    .join('');
}

$('#product-type')?.addEventListener('change', renderSizeGrid);

function renderCustomFields() {
  const wrap = $('#custom-fields');
  if (!wrap) return;
  const defs = state.fields.filter((f) => f.app_key === 'inventory');
  wrap.innerHTML = defs
    .map((f) => {
      const name = `custom_${f.field_key}`;
      if (f.type === 'select') {
        return `<label>${esc(f.label)}${f.required ? ' *' : ''}<select name="${name}" data-field="${esc(f.field_key)}">${(f.options || [])
          .map((o) => `<option value="${esc(o)}">${esc(o)}</option>`)
          .join('')}</select></label>`;
      }
      const type = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
      return `<label>${esc(f.label)}${f.required ? ' *' : ''}<input name="${name}" data-field="${esc(f.field_key)}" type="${type}" ${f.required ? 'required' : ''} /></label>`;
    })
    .join('');
}

$('#product-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = new FormData(form);
  // Only sizes with pieces become stock. A size with 0 is just a variant of the item type.
  const sizes = $$('#size-grid input')
    .map((i) => ({ size: i.dataset.size, qty: Math.max(0, Math.round(Number(i.value) || 0)) }))
    .filter((s) => s.qty > 0);
  if (!sizes.length) {
    showResult({
      title: 'No pieces',
      html: '<p>Type the pieces received for at least one size. A size with 0 pieces is not stock.</p>',
    });
    return;
  }
  const custom = {};
  $$('#custom-fields [data-field]').forEach((el) => {
    custom[el.dataset.field] = el.value;
  });
  const body = {
    item_type_id: data.get('item_type_id'),
    custom_name: data.get('custom_name'),
    brand: data.get('brand'),
    material: data.get('material'),
    origin: data.get('origin'),
    cost: data.get('cost'),
    marked_price: data.get('marked_price'),
    target_price: data.get('target_price'),
    supplier: data.get('supplier'),
    custom,
    sizes,
  };
  try {
    const res = await api('/products', { body });
    const pieces = sizes.reduce((s, x) => s + x.qty, 0);
    form.reset();
    renderSizeGrid();
    renderCustomFields();
    const { item_types } = await api('/bootstrap');
    state.types = item_types;
    fillTypes();
    await loadStock('');
    showInvTab('products');
    showResult({
      title: 'Stock saved',
      html: `<p>${esc(body.custom_name)} is in stock with ${pieces} piece${pieces === 1 ? '' : 's'}.</p>
        <p class="muted small">${res.skus.map((s) => esc(s.size) + ' · ' + esc(s.code) + ' · ' + s.qty + ' pc').join('<br>')}</p>`,
    });
  } catch (err) {
    showResult({ title: 'Not saved', html: `<p>${esc(err.message)}</p>` });
  }
});

// target -> marked price preview
$('#product-form')?.addEventListener('input', (e) => {
  if (e.target.name !== 'target_price') return;
  const mult = Number(state.settings.marked_multiplier || 1.25);
  const target = Number(String(e.target.value).replace(/[^0-9.]/g, ''));
  const field = $('#product-form').querySelector('[name="marked_price"]');
  field.value = target ? (target * mult).toFixed(2) : '';
});

$('#csv-import')?.addEventListener('click', async () => {
  const file = $('#csv-file').files[0];
  if (!file) return toast('Choose a CSV file first.', true);
  const csv = await file.text();
  try {
    const res = await api('/stock/import', { body: { csv } });
    $('#csv-msg').textContent = '';
    await loadStock('');
    showInvTab('products');
    showResult({
      title: 'Import done',
      html: `<p>Sizes added: ${res.created}. Pieces added: ${res.added}.</p>
        ${res.errors.length ? '<p class="muted small">' + res.errors.map(esc).join('<br>') + '</p>' : ''}`,
    });
  } catch (err) {
    showResult({ title: 'Import failed', html: `<p>${esc(err.message)}</p>` });
  }
});

/* ------------------------------- labels ---------------------------------- */

const PAPER_SIZES = {
  A4: [210, 297],
  Letter: [215.9, 279.4],
  A3: [297, 420],
  A5: [148, 210],
  '4x6': [101.6, 152.4],
  Custom: null,
};

function initLabelControls() {
  const select = $('#lbl-paper');
  if (!select || select.options.length) return;
  select.innerHTML = Object.keys(PAPER_SIZES)
    .map((k) => `<option value="${k}">${k}</option>`)
    .join('');
  select.value = 'A4';
  select.addEventListener('change', () => {
    const size = PAPER_SIZES[select.value];
    if (size) {
      $('#lbl-paper-w').value = size[0];
      $('#lbl-paper-h').value = size[1];
    }
  });
  $('#lbl-paper-w')?.addEventListener('input', () => (select.value = 'Custom'));
  $('#lbl-paper-h')?.addEventListener('input', () => (select.value = 'Custom'));
  ['#lbl-w', '#lbl-h', '#lbl-margin', '#lbl-gap', '#lbl-cols', '#lbl-font', '#lbl-barcode', '#lbl-rotate'].forEach((sel) =>
    $(sel)?.addEventListener('input', () => updateLabelPreview())
  );
  $('#lbl-barcode')?.addEventListener('change', () => updateLabelPreview());
  $('#lbl-rotate')?.addEventListener('change', () => updateLabelPreview());
  $('#label-file')?.addEventListener('change', loadLabelCsv);
  $('#label-load-stock')?.addEventListener('click', loadLabelStock);
  $('#labels-export')?.addEventListener('click', () => {
    window.location.href = '/api/labels.csv';
    $('#label-msg').textContent = 'The file has been downloaded.';
  });
}

function labelConfig() {
  const num = (sel, fallback) => {
    const v = Number($(sel)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  const w = Math.max(0.5, num('#lbl-w', 2));
  const h = Math.max(0.5, num('#lbl-h', 2));
  const rotate = !!$('#lbl-rotate')?.checked;
  return {
    wmm: (rotate ? h : w) * 25.4,
    hmm: (rotate ? w : h) * 25.4,
    pw: Math.max(20, num('#lbl-paper-w', 210)),
    ph: Math.max(20, num('#lbl-paper-h', 297)),
    margin: Math.max(0, num('#lbl-margin', 8)),
    gap: Math.max(0, num('#lbl-gap', 2)),
    cols: Math.max(0, Math.round(num('#lbl-cols', 0))),
    font: Math.min(3, Math.max(0.5, num('#lbl-font', 1))),
    barcode: !!$('#lbl-barcode')?.checked,
  };
}

function labelLayout() {
  const cfg = labelConfig();
  const cols = cfg.cols || Math.max(1, Math.floor((cfg.pw - 2 * cfg.margin + cfg.gap) / (cfg.wmm + cfg.gap)));
  const rows = Math.max(1, Math.floor((cfg.ph - 2 * cfg.margin + cfg.gap) / (cfg.hmm + cfg.gap)));
  return { ...cfg, cols, rows, perPage: cols * rows };
}

function labelFieldDefs() {
  const base = [
    { key: 'custom_name', label: 'Name', def: true },
    { key: 'item_type', label: 'Item type' },
    { key: 'material', label: 'Material' },
    { key: 'size', label: 'Size', def: true },
    { key: 'brand', label: 'Brand' },
    { key: 'country_of_origin', label: 'Origin' },
    { key: 'marked_price', label: 'Marked price', def: true },
    { key: 'cost_code', label: 'Cost code' },
    { key: 'sku_code', label: 'SKU code and barcode', def: true },
  ];
  for (const f of state.fields) {
    if (f.show_on_label || f.app_key === 'labels') base.push({ key: 'custom:' + f.field_key, label: f.label, custom: f.field_key });
  }
  return base;
}

function renderLabelFields() {
  const wrap = $('#label-fields');
  if (!wrap) return;
  const defs = labelFieldDefs();
  wrap.innerHTML = defs
    .map((f) => {
      if (state.labelShow[f.key] === undefined) state.labelShow[f.key] = !!f.def;
      return `<label class="check"><input type="checkbox" data-key="${esc(f.key)}" ${state.labelShow[f.key] ? 'checked' : ''}/> ${esc(f.label)}</label>`;
    })
    .join('');
  $$('#label-fields input').forEach((el) =>
    el.addEventListener('change', () => {
      state.labelShow[el.dataset.key] = el.checked;
      updateLabelPreview();
    })
  );
}

function expandedLabels() {
  const out = [];
  for (const row of state.labelRows) {
    const copies = Math.min(60, Math.max(0, Math.round(Number(row.copies) || 1)));
    for (let i = 0; i < copies; i++) out.push(row);
    if (out.length > 1500) break;
  }
  return out;
}

function labelHtml(row, cfg) {
  const show = state.labelShow;
  const meta = ['item_type', 'material', 'size', 'brand', 'country_of_origin']
    .filter((k) => show[k] && row[k])
    .map((k) => esc(row[k]))
    .join(' · ');
  const customs = labelFieldDefs()
    .filter((f) => f.custom && show[f.key])
    .map((f) => {
      const value = row.custom?.[f.custom] ?? row[f.custom];
      return value ? `<div class="l-custom">${esc(f.label)}: ${esc(value)}</div>` : '';
    })
    .join('');
  const price = show.marked_price && row.marked_price ? `<div class="l-price">${esc(row.marked_price)}</div>` : '<span></span>';
  const code = show.sku_code && row.sku_code ? `<div class="l-code">${esc(row.sku_code)}</div>` : '<span></span>';
  const bar = cfg.barcode && row.sku_code ? barcodeSvg(row.sku_code) : '';
  return `<div class="label">
    <div class="l-top">
      ${show.custom_name && row.custom_name ? `<div class="l-name">${esc(row.custom_name)}</div>` : ''}
      ${meta ? `<div class="l-meta">${meta}</div>` : ''}
      ${show.cost_code && row.cost_code ? `<div class="l-meta">Cost ${esc(row.cost_code)}</div>` : ''}
      ${customs}
    </div>
    <div>
      ${bar ? `<div class="l-barcode">${bar}</div>` : ''}
      <div class="l-bottom">${price}${code}</div>
    </div>
  </div>`;
}

function sheetHtml() {
  const cfg = labelLayout();
  const labels = expandedLabels();
  const gapCols = `repeat(${cfg.cols}, ${cfg.wmm}mm)`;
  return `<div class="sheet" style="width:${cfg.pw}mm;min-height:${cfg.ph}mm;padding:${cfg.margin}mm;grid-template-columns:${gapCols};grid-auto-rows:${cfg.hmm}mm;column-gap:${cfg.gap}mm;row-gap:${cfg.gap}mm;font-size:${(8.5 * cfg.font).toFixed(1)}pt">
    ${labels.map((r) => labelHtml(r, cfg)).join('')}
  </div>`;
}

function renderLabelsDetail() {
  $('#detail').innerHTML = `
    <div class="panel detail-panel">
      <div class="row between"><h3>Sheet preview</h3><span class="muted small" id="lbl-pages"></span></div>
      <div id="sheet-holder"><p class="empty-tip">Load a CSV or the stock list to see the sheet.</p></div>
      <div class="row" style="margin-top:10px">
        <button id="label-print" class="primary">Print sheet</button>
      </div>
      <p class="muted small" id="lbl-preview-note"></p>
    </div>`;
  $('#label-print')?.addEventListener('click', printLabels);
  initLabelControls();
  updateLabelPreview();
}

function updateLabelPreview() {
  const holder = $('#sheet-holder');
  if (!holder) return;
  initLabelControls();
  const cfg = labelLayout();
  const total = expandedLabels().length;
  $('#lbl-fit').textContent = `${cfg.cols} across and ${cfg.rows} down fit on this paper (${cfg.perPage} labels per page).`;
  $('#label-count').textContent = total + (total === 1 ? ' label' : ' labels');
  if (!total) {
    holder.innerHTML = '<p class="empty-tip">Load a CSV or the stock list to see the sheet.</p>';
    $('#lbl-pages').textContent = '';
    return;
  }
  holder.innerHTML = `<div class="sheet-scale" id="sheet-scale">${sheetHtml()}</div>`;
  const pages = Math.ceil(total / cfg.perPage);
  $('#lbl-pages').textContent = pages + ' page(s)';
  const scaleEl = $('#sheet-scale');
  const box = holder.clientWidth || 340;
  const pxW = cfg.pw * 3.7795;
  const scale = Math.min(1, box / pxW);
  scaleEl.style.transform = 'scale(' + scale + ')';
  scaleEl.style.height = cfg.ph * 3.7795 * scale + 'px';
}

function printLabels() {
  if (!expandedLabels().length) return toast('Load label data first.', true);
  const cfg = labelLayout();
  $('#page-style').textContent = `@page { size: ${cfg.pw}mm ${cfg.ph}mm; margin: 0; }`;
  $('#print-root').innerHTML = sheetHtml();
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    $('#print-root').innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

async function loadLabelStock() {
  try {
    const rows = await api('/labels/rows');
    state.labelRows = rows;
    if (!rows.length) $('#label-msg').textContent = 'There is no stock yet.';
    else $('#label-msg').textContent = 'Loaded ' + rows.length + ' item(s) from stock. Copies follow the stock on hand.';
    renderLabelFields();
    updateLabelPreview();
  } catch (err) {
    $('#label-msg').textContent = err.message;
  }
}

async function loadLabelCsv(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const table = parseCsv(text);
  if (table.length < 2) {
    $('#label-msg').textContent = 'The CSV needs a header row and at least one row of data.';
    return;
  }
  const header = table[0].map((h) => String(h).trim().toLowerCase());
  const find = (...names) => header.findIndex((h) => names.includes(h));
  const idx = {
    sku_code: find('sku_code', 'code', 'barcode_value', 'barcode'),
    custom_name: find('custom_name', 'name', 'product'),
    item_type: find('item_type', 'type'),
    material: find('material'),
    size: find('size'),
    brand: find('brand'),
    country_of_origin: find('country_of_origin', 'origin'),
    marked_price: find('marked_price', 'price'),
    cost_code: find('cost_code', 'cost'),
    copies: find('copies', 'quantity', 'qty'),
  };
  const customDefs = state.fields.filter((f) => f.show_on_label || f.app_key === 'labels');
  state.labelRows = table.slice(1).map((cells) => {
    const row = { custom: {} };
    for (const [key, i] of Object.entries(idx)) {
      if (i >= 0) row[key] = String(cells[i] ?? '').trim();
    }
    for (const f of customDefs) {
      const i = header.findIndex((h) => h === f.field_key.toLowerCase() || h === f.label.toLowerCase());
      if (i >= 0) row.custom[f.field_key] = String(cells[i] ?? '').trim();
    }
    row.copies = Math.max(1, Math.round(Number(row.copies) || 1));
    return row;
  });
  $('#label-msg').textContent = 'Loaded ' + state.labelRows.length + ' row(s) from ' + file.name + '.';
  renderLabelFields();
  updateLabelPreview();
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n') {
      row.push(cur.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  if (cur.length || row.length) {
    row.push(cur.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

// Code 39 bars. The code alphabet has no characters that Code 39 cannot hold.
const CODE39 = {
  0: '101001101101', 1: '110100101011', 2: '101100101011', 3: '110110010101', 4: '101001101011',
  5: '110100110101', 6: '101100110101', 7: '101001011011', 8: '110100101101', 9: '101100101101',
  A: '110101001011', B: '101101001011', C: '110110100101', D: '101011001011', E: '110101100101',
  F: '101101100101', G: '101010011011', H: '110101001101', I: '101101001101', J: '101011001101',
  K: '110101010011', L: '101101010011', M: '110110101001', N: '101011010011', O: '110101101001',
  P: '101101101001', Q: '101010110011', R: '110101011001', S: '101101011001', T: '101011011001',
  U: '110010101011', V: '100110101011', W: '110011010101', X: '100101101011', Y: '110010110101',
  Z: '100110110101', '-': '100101011011', '.': '110010101101', ' ': '100110101101', '*': '100101101101',
};

function barcodeSvg(value) {
  const clean = String(value).toUpperCase().replace(/[^0-9A-Z\-. ]/g, '');
  if (!clean) return '';
  let bits = CODE39['*'];
  for (const ch of clean) bits += '0' + (CODE39[ch] || CODE39['-']);
  bits += '0' + CODE39['*'];
  let x = 0;
  const rects = [];
  let runStart = -1;
  for (let i = 0; i <= bits.length; i++) {
    if (bits[i] === '1' && runStart < 0) runStart = i;
    if (bits[i] !== '1' && runStart >= 0) {
      rects.push(`<rect x="${runStart}" y="0" width="${i - runStart}" height="40"/>`);
      runStart = -1;
    }
  }
  x = bits.length;
  return `<svg viewBox="0 0 ${x} 40" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" fill="#000" role="img" aria-label="barcode">${rects.join('')}</svg>`;
}

/* ------------------------------- reports --------------------------------- */

function renderReportsDetail() {
  $('#detail').innerHTML = `
    <div class="panel detail-panel">
      <h3>Day at a glance</h3>
      <p class="muted small">Pick a date in the middle column and press Run. The numbers come from closed bills on this PC.</p>
      <div class="totals" id="rep-totals">
        <div><span class="muted">Sales</span><strong id="rep-total">0.00</strong></div>
        <div><span class="muted">Pieces</span><strong id="rep-pieces">0</strong></div>
        <div><span class="muted">Bills</span><strong id="rep-bills">0</strong></div>
      </div>
    </div>
    <div class="panel detail-panel">
      <h3>Approval codes</h3>
      <p class="muted small">The 6-digit code comes from an authenticator app.</p>
      <button id="totp-show" class="ghost">Show my secret</button>
      <p id="totp-out" class="mono small"></p>
    </div>`;
  $('#totp-show')?.addEventListener('click', showTotp);
}

async function runReport() {
  try {
    const date = $('#report-date').value || new Date().toISOString().slice(0, 10);
    const r = await api('/reports/day?date=' + date);
    $('#report-cards').innerHTML = [
      ['Total sales', money(r.total)],
      ['Cash', money(r.cash)],
      ['Card', money(r.card)],
      ['Bills', String(r.bills)],
      ['Pieces sold', String(r.pieces)],
      ['Discounts given', money(r.discounts)],
      ['Vouchers issued', money(r.vouchers_issued)],
    ]
      .map(([label, value]) => `<div class="card"><div class="label">${label}</div><div class="value">${value}</div></div>`)
      .join('');
    if ($('#rep-total')) {
      $('#rep-total').textContent = money(r.total);
      $('#rep-pieces').textContent = r.pieces;
      $('#rep-bills').textContent = r.bills;
    }
    $('#report-types').innerHTML = r.by_type.length
      ? r.by_type.map((t) => `<tr><td>${esc(t.item_type)}</td><td class="num">${t.pieces}</td><td class="num">${plain(t.revenue)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="muted">No sales on this day.</td></tr>';
    const audit = await api('/reports/audit').catch(() => []);
    $('#audit-table').innerHTML = audit.length
      ? audit
          .map(
            (a) => `<tr><td>${esc((a.at || '').replace('T', ' ').slice(0, 16))}</td><td>${esc(a.user_name || '—')}</td><td>${esc(a.action)}</td><td class="muted small">${esc(a.detail || '')}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>';
  } catch (err) {
    toast(err.message, true);
  }
}
$('#report-run')?.addEventListener('click', runReport);
$('#audit-refresh')?.addEventListener('click', runReport);

/* -------------------------------- admin ---------------------------------- */

function renderAdminDetail() {
  $('#detail').innerHTML = `
    <div class="panel detail-panel">
      <h3>Approval codes</h3>
      <p class="muted small">Show your secret once, add it to a free authenticator app, then type the 6-digit code when the shop asks for approval.</p>
      <button id="totp-show" class="ghost">Show my secret</button>
      <p id="totp-out" class="mono small"></p>
    </div>
    <div class="panel detail-panel">
      <h3>This shop</h3>
      <div class="totals">
        <div><span class="muted">Business</span><strong>${esc(state.tenant?.name || '')}</strong></div>
        <div><span class="muted">Tenant code</span><strong class="mono">${esc(state.tenant?.code || '')}</strong></div>
        <div><span class="muted">Apps</span><strong>${esc((state.apps || []).join(', '))}</strong></div>
      </div>
    </div>`;
  $('#totp-show')?.addEventListener('click', showTotp);
}

async function showTotp() {
  try {
    const data = await api('/users/me/totp');
    $('#totp-out').textContent = 'Secret: ' + data.secret + '  —  ' + data.uri;
    toast('Add the secret to your authenticator app.');
  } catch (err) {
    toast(err.message, true);
  }
}

async function loadAdmin() {
  if (state.me?.role !== 'admin') return;
  $('#admin-role').textContent = state.me.role;
  try {
    const [settings, users] = await Promise.all([api('/settings'), api('/users')]);
    state.users = users;
    const form = $('#settings-form');
    for (const key of ['business_name', 'address', 'phone', 'default_discount', 'loyalty_pct', 'loyalty_min', 'exchange_days', 'receipt_footer', 'cost_cipher']) {
      if (form.elements[key]) form.elements[key].value = settings[key] ?? '';
    }
    $('#users-table tbody').innerHTML = users
      .map(
        (u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.role)}</td><td>${u.has_totp ? 'yes' : 'no'}</td>
        <td class="num"><button class="ghost pin-btn" data-id="${u.id}" data-name="${esc(u.name)}">Set PIN</button></td></tr>`
      )
      .join('');
    $$('.pin-btn').forEach((b) =>
      b.addEventListener('click', async () => {
        const values = await openAsk({
          title: 'New PIN',
          html: `<p class="muted small">${esc(b.dataset.name)}</p><label>New PIN<input data-field="pin" type="password" inputmode="numeric" /></label>`,
          okText: 'Set PIN',
          validate: (v) => (String(v.pin || '').trim().length < 4 ? 'The PIN needs 4 or more digits.' : ''),
        });
        if (!values) return;
        try {
          await api('/users/' + b.dataset.id + '/pin', { body: { pin: String(values.pin).trim() } });
          toast('PIN changed.');
        } catch (err) {
          toast(err.message, true);
        }
      })
    );
    $('#types-list').innerHTML = state.types
      .map((t) => `<div class="type-chip"><span>${esc(t.name)}</span><span class="muted">${esc(t.sizes.join(' '))}${t.exchangeable ? '' : ' · no exchange'}</span></div>`)
      .join('');
  } catch (err) {
    console.error(err);
  }
}

$('#settings-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const body = {};
  for (const [k, v] of data.entries()) body[k] = v;
  try {
    const res = await api('/settings', { method: 'PATCH', body });
    state.settings = res.settings;
    $('#settings-msg').textContent = 'Saved.';
  } catch (err) {
    $('#settings-msg').textContent = err.message;
  }
});

$('#type-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  try {
    await api('/item-types', {
      body: { name: data.get('name'), sizes: String(data.get('sizes')).split(','), exchangeable: data.get('exchangeable') === 'on' },
    });
    const { item_types } = await api('/bootstrap');
    state.types = item_types;
    fillTypes();
    loadAdmin();
    e.target.reset();
  } catch (err) {
    toast(err.message, true);
  }
});

/* ------------------------------- platform -------------------------------- */

async function loadTenants() {
  try {
    if (!state.platformApps.length) {
      state.platformApps = await platformApi('/apps').catch(() => []);
    }
    state.tenants = await platformApi('/tenants');
    const tbody = $('#tenant-table');
    tbody.innerHTML = state.tenants.length
      ? state.tenants
          .map(
            (t) => `<tr class="pick ${state.editTenant?.id === t.id ? 'selected' : ''}" data-id="${t.id}">
        <td>${esc(t.name)}</td>
        <td class="mono">${esc(t.code)}</td>
        <td>${esc(t.apps.join(', ') || '—')}</td>
        <td><span class="pill">${esc(t.status)}</span></td>
        <td class="num"><button class="ghost edit-tenant" data-id="${t.id}">Settings</button></td>
      </tr>`
          )
          .join('')
      : '<tr><td colspan="5" class="muted">No tenants yet. Make the first one.</td></tr>';
    $$('#tenant-table .edit-tenant').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        openTenant(b.dataset.id);
      })
    );
    $$('#tenant-table tr.pick').forEach((tr) => tr.addEventListener('click', () => openTenant(tr.dataset.id)));
    if (!state.editTenant && state.tenants.length) state.editTenant = state.tenants[0];
    renderPlatformDetail();
  } catch (err) {
    toast(err.message, true);
  }
}

function tenantFormHtml(t) {
  const isNew = !t.id;
  const apps = state.platformApps.length
    ? state.platformApps
    : [
        { key: 'inventory', name: 'Inventory', blurb: 'Works on its own.' },
        { key: 'pos', name: 'POS', blurb: 'Needs Inventory.' },
        { key: 'labels', name: 'Labels', blurb: 'Works on its own.' },
      ];
  return `
    <div class="panel detail-panel">
      <h3>${isNew ? 'New tenant' : 'Tenant settings'}</h3>
      <form id="tenant-form" class="form">
        <label>Business name <input name="name" value="${esc(t.name || '')}" required /></label>
        <label>Tenant code <input name="code" value="${esc(t.code || '')}" ${isNew ? '' : 'readonly'} placeholder="T-0002" /></label>
        <label>Sell screen title <input name="pos_title" value="${esc((t.settings && t.settings.pos_title) || '')}" placeholder="Surge Point of Sales" /></label>
        <p class="muted small">This title shows at the top of the Sell screen for this tenant. Leave it empty for the default.</p>
        <div class="grid2" style="gap:8px">
          <label>Contact name <input name="contact_name" value="${esc(t.contact_name || '')}" /></label>
          <label>Contact email <input name="contact_email" value="${esc(t.contact_email || '')}" /></label>
        </div>
        <label>Contact phone <input name="contact_phone" value="${esc(t.contact_phone || '')}" /></label>
        ${isNew ? '' : `<label>Status <select name="status">
            <option value="active" ${t.status === 'active' ? 'selected' : ''}>Active</option>
            <option value="suspended" ${t.status === 'suspended' ? 'selected' : ''}>Suspended</option>
          </select></label>`}
        <label>Notes <input name="notes" value="${esc(t.notes || '')}" /></label>
        <div>
          <span class="muted small">Apps for this tenant</span>
          <div class="grid2" style="gap:6px;margin-top:6px">
            ${apps
              .map(
                (a) =>
                  `<label class="check"><input type="checkbox" data-app="${esc(a.key)}" ${(t.apps || []).includes(a.key) ? 'checked' : ''}/> ${esc(a.name)}</label>`
              )
              .join('')}
          </div>
          <p class="muted small">POS needs Inventory. Turn on Inventory with POS.</p>
        </div>
        <button class="primary" type="submit">${isNew ? 'Make tenant' : 'Save tenant'}</button>
      </form>
      <p id="tenant-form-msg" class="msg"></p>
    </div>
    ${isNew ? '' : tenantFieldsHtml(t)}`;
}

function tenantFieldsHtml(t) {
  const fields = t.fields || [];
  return `
    <div class="panel detail-panel">
      <h3>Custom fields</h3>
      <p class="muted small">These fields show in the Inventory form. Ticked fields also print on a label.</p>
      <div class="held-list" style="margin-bottom:10px">
        ${
          fields.length
            ? fields
                .map(
                  (f) => `<div class="field-row"><div class="meta"><strong>${esc(f.label)}</strong>
              <span class="muted small">${esc(f.app_key)} · ${esc(f.type)}${f.required ? ' · needed' : ''}${f.show_on_label ? ' · on label' : ''}</span></div>
              <button class="ghost danger-text field-del" data-id="${f.id}">Remove</button></div>`
                )
                .join('')
            : '<p class="empty-tip">No custom fields yet.</p>'
        }
      </div>
      <form id="field-form" class="form">
        <div class="grid2" style="gap:8px">
          <label>Label <input name="label" placeholder="Fabric" required /></label>
          <label>Type <select name="type"><option value="text">Text</option><option value="number">Number</option><option value="select">Pick list</option><option value="date">Date</option></select></label>
        </div>
        <label>Pick list options, comma separated <input name="options" placeholder="Cotton, Linen, Wool" /></label>
        <label>Field is used by <select name="app_key"><option value="inventory">Inventory</option><option value="labels">Labels only</option></select></label>
        <div class="row">
          <label class="check"><input type="checkbox" name="required" /> Needed</label>
          <label class="check"><input type="checkbox" name="show_on_label" checked /> Show on label</label>
        </div>
        <button class="ghost" type="submit">Add field</button>
      </form>
      <p id="field-msg" class="msg"></p>
    </div>`;
}

function renderPlatformDetail() {
  const d = $('#detail');
  const t = state.editTenant;
  if (!t) {
    d.innerHTML =
      '<div class="panel detail-panel"><h3>Tenant settings</h3><p class="empty-tip">Pick a tenant on the left, or press New tenant.</p></div>';
    return;
  }
  d.innerHTML = tenantFormHtml(t);
  $('#tenant-form')?.addEventListener('submit', saveTenant);
  $$('.field-del').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'Remove this field?',
        html: '<p>Values already saved stay with the products.</p>',
        okText: 'Remove field',
      });
      if (!go) return;
      try {
        await platformApi('/fields/' + b.dataset.id, { method: 'DELETE' });
        await refreshEditTenant();
      } catch (err) {
        toast(err.message, true);
      }
    })
  );
  $('#field-form')?.addEventListener('submit', addField);
}

async function openTenant(id) {
  const t = state.tenants.find((x) => x.id === id);
  if (!t) return;
  state.editTenant = t;
  $$('#tenant-table tr.pick').forEach((tr) => tr.classList.toggle('selected', tr.dataset.id === id));
  renderPlatformDetail();
}

async function refreshEditTenant() {
  const id = state.editTenant?.id;
  state.tenants = await platformApi('/tenants');
  state.editTenant = state.tenants.find((t) => t.id === id) || state.tenants[0] || null;
  $('#tenant-table').innerHTML = state.tenants
    .map(
      (t) => `<tr class="pick ${state.editTenant?.id === t.id ? 'selected' : ''}" data-id="${t.id}">
      <td>${esc(t.name)}</td><td class="mono">${esc(t.code)}</td><td>${esc(t.apps.join(', ') || '—')}</td>
      <td><span class="pill">${esc(t.status)}</span></td>
      <td class="num"><button class="ghost edit-tenant" data-id="${t.id}">Settings</button></td></tr>`
    )
    .join('');
  $$('#tenant-table .edit-tenant').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      openTenant(b.dataset.id);
    })
  );
  $$('#tenant-table tr.pick').forEach((tr) => tr.addEventListener('click', () => openTenant(tr.dataset.id)));
  renderPlatformDetail();
}

async function saveTenant(e) {
  e.preventDefault();
  const form = e.target;
  const data = new FormData(form);
  const apps = $$('#tenant-form [data-app]').filter((el) => el.checked).map((el) => el.dataset.app);
  const body = {
    name: data.get('name'),
    code: data.get('code'),
    contact_name: data.get('contact_name'),
    contact_email: data.get('contact_email'),
    contact_phone: data.get('contact_phone'),
    notes: data.get('notes'),
    settings: { ...(state.editTenant?.settings || {}), pos_title: String(data.get('pos_title') || '').trim() },
    apps,
  };
  try {
    if (state.editTenant?.id) {
      await platformApi('/tenants/' + state.editTenant.id, { method: 'PATCH', body: { ...body, status: data.get('status') } });
      await platformApi('/tenants/' + state.editTenant.id + '/apps', { method: 'PUT', body: { apps } });
      toast('Tenant saved.');
    } else {
      const created = await platformApi('/tenants', { body });
      state.editTenant = created;
      toast('Tenant made.');
    }
    await refreshEditTenant();
  } catch (err) {
    $('#tenant-form-msg').textContent = err.message;
  }
}

async function addField(e) {
  e.preventDefault();
  if (!state.editTenant?.id) return toast('Save the tenant first.', true);
  const data = new FormData(e.target);
  try {
    await platformApi('/tenants/' + state.editTenant.id + '/fields', {
      body: {
        label: data.get('label'),
        type: data.get('type'),
        options: data.get('options'),
        app_key: data.get('app_key'),
        required: data.get('required') === 'on',
        show_on_label: data.get('show_on_label') === 'on',
      },
    });
    e.target.reset();
    await refreshEditTenant();
  } catch (err) {
    $('#field-msg').textContent = err.message;
  }
}

$('#tenant-new')?.addEventListener('click', () => {
  state.editTenant = { name: '', code: '', contact_name: '', contact_email: '', contact_phone: '', notes: '', settings: {}, apps: ['inventory'], fields: [] };
  renderPlatformDetail();
  $('#tenant-form')?.elements.name.focus();
});

/* --------------------------------- start --------------------------------- */

initLabelControls();
boot();
