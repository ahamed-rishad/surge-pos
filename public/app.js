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
  labelTab: 'custom',
  reportTab: 'overview',
  adminTab: 'shop',
  stockType: '',
  stockSort: 'name',
  stocks: [],
  shipItems: [],
  labelCart: [],
  bulkSelected: new Set(),
  bulkRows: [],
  importRows: [],
  customReport: null,
  settingsLocked: true,
  platformTenant: null,
  shopUsers: [],
  showLabelFields: {},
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
  platform: { label: 'Platform', icon: ICONS.platform },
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

// A first start makes default passwords. The screen does not open until they change.
async function askForNewPassword() {
  if (!state.me?.must_change_password) return false;
  const dlg = $('#force-password-dialog');
  if (!dlg) return false;
  $('#force-password-msg').textContent = '';
  $('#force-password-form').reset();
  dlg.addEventListener('cancel', (e) => e.preventDefault());
  dlg.showModal();
  return true;
}

$('#force-password-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const msg = $('#force-password-msg');
  const password = String(data.get('password') || '');
  if (password.length < 4) {
    msg.textContent = 'The new password needs 4 or more characters.';
    return;
  }
  if (password !== String(data.get('repeat') || '')) {
    msg.textContent = 'The two new passwords are not the same.';
    return;
  }
  const body = { current_password: data.get('current_password'), password };
  try {
    if (state.scope === 'platform') await platformApi('/me/password', { body });
    else await api('/users/me/password', { body });
    state.me.must_change_password = false;
    $('#force-password-dialog').close();
    toast('Your password is changed.');
    boot();
  } catch (err) {
    msg.textContent = err.message;
  }
});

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
  $('#rail-title').textContent = 'Surge POS';
  // A shop never sees its tenant code. The super admin sees it on the platform console.
  $('#rail-sub').textContent = state.tenant?.name || 'Shop';
  setPosTitle();
  buildRail();

  $('#report-date').value = new Date().toISOString().slice(0, 10);
  $('#bill-discount').value = state.settings.default_discount || 20;
  if (state.me?.must_change_password) {
    $('#shell').classList.add('hidden');
    askForNewPassword();
    return;
  }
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
  if (user.must_change_password) {
    $('#login').classList.add('hidden');
    $('#shell').classList.add('hidden');
    askForNewPassword();
    return;
  }
  $('#login').classList.add('hidden');
  $('#shell').classList.remove('hidden');
  $('#rail-title').textContent = 'Surge POS';
  $('#rail-sub').textContent = 'Platform console';
  buildRail();
  showView('platform');
  showPlatTab('tenants');
  platformApi('/me').then((me) => {
    state.platformTenant = me.tenant || null;
    if (state.platformTenant?.code) $('#rail-sub').textContent = 'Platform · ' + state.platformTenant.code;
  }).catch(() => {});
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
  document.body.classList.toggle('no-detail', key === 'admin' || key === 'reports');
  if (key === 'pos') {
    $('#pos-device').textContent = 'Device ' + (state.settings.device_code || 'A');
    showPosTab(state.posTab || 'sell');
    refreshHeld();
  }
  if (key === 'inventory') {
    loadStock();
    loadStocks();
    renderInventoryDetail();
  }
  if (key === 'labels') {
    showLabelTab(state.labelTab || 'custom');
    loadStocks();
    renderLabelPreview();
  }
  if (key === 'reports') {
    showReportTab(state.reportTab || 'overview');
  }
  if (key === 'admin') {
    showAdminTab(state.adminTab || 'shop');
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
      $('#login-error').textContent = err2.status === 401 ? 'Wrong username or password.' : err2.message;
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

$('#profile-btn')?.addEventListener('click', () => {
  const dialog = $('#profile-dialog');
  const platform = state.scope === 'platform';
  $('#account-form').classList.toggle('hidden', platform);
  $('#account-form').elements.name.value = state.me?.name || '';
  $('#account-form').elements.username.value = state.me?.username || '';
  $('#profile-role').textContent = (state.me?.role || '') + (platform ? ' · platform console' : '');
  const code = platform ? state.platformTenant?.code : state.tenant?.code;
  $('#profile-tenant').textContent = code || '—';
  $('#account-msg').textContent = '';
  $('#password-msg').textContent = '';
  $('#password-form').reset();
  dialog.showModal();
});

$('#account-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const body = { name: data.get('name'), username: data.get('username') };
  try {
    if (state.scope === 'platform') await platformApi('/me/account', { body });
    const res = await api('/users/me/account', { body }).catch((err) => {
      if (state.scope === 'platform') return null;
      throw err;
    });
    if (res?.user) state.me = res.user;
    $('#account-msg').textContent = 'Saved.';
    toast('Account saved.');
  } catch (err) {
    $('#account-msg').textContent = err.message;
  }
});

$('#password-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const body = {
    current_password: data.get('current_password'),
    password: data.get('password'),
  };
  try {
    if (state.scope === 'platform') await platformApi('/me/password', { body });
    else await api('/users/me/password', { body });
    $('#password-msg').textContent = 'Password changed.';
    e.target.reset();
  } catch (err) {
    $('#password-msg').textContent = err.message;
  }
});

// Every pop-up closes with the x.
$$('[data-close]').forEach((b) =>
  b.addEventListener('click', () => document.getElementById(b.dataset.close)?.close())
);
$('#ask-x')?.addEventListener('click', () => $('#ask-dialog').close());
$('#result-x')?.addEventListener('click', () => $('#result-dialog').close());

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
    // The server records the refund itself. Both boxes stay empty.
    if (cash || card) return toast('This bill gives money back. Leave both payment boxes empty.', true);
    payments = [];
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
    const refundLine =
      data.refund > 0 ? `<div class="grand"><span>Refund paid</span><strong>${money(data.refund)}</strong></div>` : '';
    const loyaltyLine =
      data.loyalty > 0
        ? `<p class="muted small">Loyalty credit for the next visit: ${money(data.loyalty)}. It prints on the receipt.</p>`
        : '';
    showResult({
      title: wasExchange ? 'Exchange complete' : 'Bill closed',
      html: `<div class="totals">
          <div><span class="muted">Bill</span><strong>${esc(data.bill.number)}</strong></div>
          <div><span class="muted">Payable</span><strong>${money(data.bill.total)}</strong></div>
          ${changeLine}${refundLine}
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
    <p class="muted small">Choose the pieces that come back. ${
      state.me?.role === 'admin' ? 'You are the owner, so no approval code is needed.' : 'Ask the owner or a manager for the 6-digit approval code.'
    }</p>
    ${originalLinesHtml(original, bill, 'return')}
    <p class="msg" id="return-msg"></p>`;
  $('#return-clear')?.addEventListener('click', clearReturn);
  $$('#return-panel .return-line').forEach((b) => b.addEventListener('click', () => startReturnLine('return', b.dataset.id)));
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
  // The owner approves without a code. A manager uses their own code.
  // A cashier uses the code of the owner or a manager.
  const isOwner = state.me?.role === 'admin';
  const res = await openAsk({
    title: 'Approve this return',
    html: `<label class="check"><input type="checkbox" data-field="checklist" /> Hang tag is on, the item is not worn or washed, and it is not innerwear</label>
      ${
        isOwner
          ? '<p class="muted small">You are the owner, so no approval code is needed.</p>'
          : `<label>Approval code from the owner or a manager
        <input data-field="approval" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="6-digit code" />
      </label>`
      }`,
    okText: 'Return item',
    validate: (v) => {
      if (!v.checklist) return 'Tick the checklist first.';
      if (!isOwner && !String(v.approval || '').trim()) return 'The approval code is needed.';
      return '';
    },
  });
  if (!res) return;
  try {
    const updated = await api('/bills/' + bill.id + '/return-line', {
      method: 'POST',
      body: { line_id: lineId, approval: String(res.approval || '').trim(), checklist_ok: true },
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

const STOCK_REASONS = ['correction', 'received', 'damaged', 'lost', 'theft', 'found'];

function detailTabBar(tab) {
  return `<div class="tabs" id="detail-tabs">
    <button class="tab ${tab === 'overview' ? 'active' : ''}" data-det="overview">Overview</button>
    <button class="tab ${tab === 'audit' ? 'active' : ''}" data-det="audit">Audit log</button>
  </div>`;
}

function renderInventoryDetail() {
  const row = state.selectedStock;
  const d = $('#detail');
  if (!row) {
    d.innerHTML =
      '<div class="panel detail-panel"><h3>Item detail</h3><p class="empty-tip">Pick an item in the list to see its stock and audit log.</p></div>';
    return;
  }
  const tab = state.detailTab || 'overview';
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

  const overview = `
    <div class="row between"><h3>${esc(row.custom_name)}</h3><span class="pill">${row.qty} in stock</span></div>
    <p class="muted small mono">${esc(row.code)} · size ${esc(row.size)}${row.stock_number ? ' · ' + esc(row.stock_number) : ''}</p>
    <div class="grid2" style="gap:8px">
      <div><span class="muted small">Marked price</span><br><strong>${plain(row.marked_price)}</strong></div>
      <div><span class="muted small">Cost code</span><br><strong class="mono">${esc(row.cost_code)}</strong></div>
      <div><span class="muted small">Item type</span><br>${esc(row.item_type)}</div>
      <div><span class="muted small">Brand</span><br>${esc(row.brand || '—')}</div>
      <div><span class="muted small">Material</span><br>${esc(row.material || '—')}</div>
      <div><span class="muted small">Stock it came in</span><br class="mono">${esc(row.stock_number || '—')}</div>
    </div>
    ${customRows ? '<hr><div class="grid2" style="gap:8px">' + customRows + '</div>' : ''}
    <div style="margin-top:12px">
      <h3>Sizes</h3>
      <p class="muted small">Press a size to set its stock. A dash means no stock entry yet.</p>
      <div class="row wrap">${variantChips}</div>
    </div>
    <div class="row" style="margin-top:12px"><button id="adjust-btn" class="primary">Edit item and stock</button></div>`;

  const audit = `
    <div class="row between"><h3>Audit log</h3><span class="pill">${state.selectedMoves.length} moves</span></div>
    <table class="list"><thead><tr><th>When</th><th>Kind</th><th class="num">Qty</th><th>Stock</th><th>Detail</th></tr></thead><tbody>
      ${
        state.selectedMoves.length
          ? state.selectedMoves
              .map(
                (m) => `<tr>
        <td class="small">${esc((m.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td>${esc(m.kind)}</td>
        <td class="num">${m.qty}</td>
        <td class="mono small">${esc(m.stock_number || '—')}</td>
        <td class="small muted">${esc([m.reason, m.user_name].filter(Boolean).join(' · ') || '—')}</td>
      </tr>`
              )
              .join('')
          : '<tr><td colspan="5" class="muted">No moves yet.</td></tr>'
      }
    </tbody></table>`;

  d.innerHTML = `
    <div class="panel detail-panel">
      ${detailTabBar(tab)}
      <div style="margin-top:12px">${tab === 'audit' ? audit : overview}</div>
    </div>`;
  $$('#detail-tabs .tab').forEach((b) =>
    b.addEventListener('click', () => {
      state.detailTab = b.dataset.det;
      renderInventoryDetail();
    })
  );
  $('#adjust-btn')?.addEventListener('click', () => adjustStock());
  $$('#detail .size-chip').forEach((b) =>
    b.addEventListener('click', () => {
      const hit = state.stockRows.find((r) => r.id === b.dataset.id);
      adjustStock(hit || { product_id: row.product_id, item_type_id: row.item_type_id, custom: {}, size: b.dataset.size, qty: 0, custom_name: row.custom_name, marked_price: row.marked_price, cost: row.cost });
    })
  );
}

async function loadStock() {
  const query = $('#stock-search')?.value || '';
  const type = $('#stock-type')?.value || '';
  const sort = $('#stock-sort')?.value || 'name';
  try {
    const rows = await api(
      '/skus?q=' + encodeURIComponent(query) + '&type=' + encodeURIComponent(type) + '&sort=' + encodeURIComponent(sort)
    );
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
        <td class="mono small">${esc(r.stock_number || '—')}</td>
        <td class="num"><button class="ghost adjust-row" data-id="${r.id}">Edit</button></td>
      </tr>`
          )
          .join('')
      : '<tr><td colspan="8" class="muted">No items.</td></tr>';
    $$('#stock-table tr.pick').forEach((tr) => tr.addEventListener('click', () => selectStock(tr.dataset.id)));
    $$('#stock-table .adjust-row').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        selectStock(b.dataset.id).then(() => adjustStock());
      })
    );
    fillTypeFilter();
  } catch (err) {
    toast(err.message, true);
  }
}

function fillTypeFilter() {
  const select = $('#stock-type');
  if (!select || select.dataset.filled === '1') return;
  select.innerHTML =
    '<option value="">All item types</option>' +
    state.types.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  select.dataset.filled = '1';
  select.value = state.stockType || '';
}

async function selectStock(id) {
  const row = state.stockRows.find((r) => r.id === id);
  if (!row) return;
  state.selectedStock = row;
  $$('#stock-table tr.pick').forEach((tr) => tr.classList.toggle('selected', tr.dataset.id === id));
  state.selectedMoves = await api('/stock/moves?sku_id=' + encodeURIComponent(id)).catch(() => []);
  renderInventoryDetail();
}

// One pop-up for the item information and the stock.
async function adjustStock(row) {
  const target = row || state.selectedStock;
  if (!target) return;
  const typeOptions = state.types
    .map((t) => `<option value="${esc(t.id)}" ${t.id === target.item_type_id ? 'selected' : ''}>${esc(t.name)}</option>`)
    .join('');
  const customFields = state.fields
    .filter((f) => f.app_key === 'inventory')
    .map(
      (f) =>
        `<label>${esc(f.label)}<input data-custom="${esc(f.field_key)}" value="${esc(target.custom?.[f.field_key] || '')}" /></label>`
    )
    .join('');
  const values = await openAsk({
    title: 'Edit item and stock',
    html: `
      <p class="muted small mono">${esc(target.code || 'new code')}${target.size ? ' · size ' + esc(target.size) : ''}</p>
      <div class="grid2">
        <label>Item type <select data-field="item_type_id">${typeOptions}</select></label>
        <label>Name * <input data-field="custom_name" value="${esc(target.custom_name || '')}" /></label>
        <label>Brand <input data-field="brand" value="${esc(target.brand || '')}" /></label>
        <label>Material <input data-field="material" value="${esc(target.material || '')}" /></label>
        <label>Country of origin <input data-field="origin" value="${esc(target.origin || '')}" /></label>
        <label>Marked price (Rs.) <input data-field="marked_price" inputmode="decimal" value="${target.marked_price ? moneyInput(target.marked_price) : ''}" /></label>
        ${
          state.me?.role === 'admin'
            ? `<label>Cost (Rs.) <input data-field="cost" inputmode="decimal" value="${target.cost ? moneyInput(target.cost) : ''}" /></label>`
            : ''
        }
      </div>
      ${customFields ? '<div class="grid2">' + customFields + '</div>' : ''}
      <hr />
      <div class="grid2">
        <label>Pieces in stock now <input data-field="set_qty" type="number" min="0" step="1" value="${Number(target.qty) || 0}" /></label>
        <label>Reason <select data-field="reason">${STOCK_REASONS.map((r) => `<option value="${r}">${r}</option>`).join('')}</select></label>
      </div>
      <label>Note <input data-field="note" placeholder="Optional" /></label>
      <p class="muted small">The number you type becomes the new stock. The old value stays in the audit log.</p>`,
    okText: 'Save',
    validate: (v) => {
      if (!String(v.custom_name || '').trim()) return 'The item needs a name.';
      const n = Number(v.set_qty);
      if (String(v.set_qty).trim() === '' || !Number.isFinite(n) || n < 0) return 'Enter a quantity of 0 or more.';
      if (!Number.isInteger(n)) return 'Use whole pieces only.';
      return '';
    },
  });
  if (!values) return;
  const custom = {};
  $$('#ask-body [data-custom]').forEach((el) => {
    custom[el.dataset.custom] = el.value;
  });
  try {
    const res = await api('/stock/adjust', {
      body: {
        sku_id: target.id || '',
        product_id: target.product_id || '',
        size: target.size || '',
        item_type_id: values.item_type_id,
        custom_name: values.custom_name,
        brand: values.brand,
        material: values.material,
        origin: values.origin,
        marked_price: values.marked_price,
        ...(state.me?.role === 'admin' ? { cost: values.cost } : {}),
        custom,
        set_qty: Number(values.set_qty),
        reason: values.reason,
        note: String(values.note || ''),
      },
    });
    toast(res.changed || res.info_changed ? 'Item saved. Stock is now ' + res.qty + '.' : 'Nothing changed.');
    await loadStock();
    await selectStock(res.sku.id);
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------------------- add a new stock ----------------------------- */

let shipUid = 0;

function blankShipItem() {
  return {
    uid: 'it' + ++shipUid,
    item_type_id: state.types[0]?.id || '',
    custom_name: '',
    brand: '',
    material: '',
    origin: '',
    cost: '',
    target_price: '',
    marked_price: '',
    sizes: {},
    custom: {},
  };
}

function collectShipCards() {
  state.shipItems = $$('#ship-items .ship-item').map((card) => {
    const get = (name) => card.querySelector('[data-f="' + name + '"]')?.value ?? '';
    const sizes = {};
    card.querySelectorAll('[data-size]').forEach((i) => {
      sizes[i.dataset.size] = i.value;
    });
    const custom = {};
    card.querySelectorAll('[data-custom]').forEach((i) => {
      custom[i.dataset.custom] = i.value;
    });
    return {
      uid: card.dataset.uid,
      item_type_id: get('item_type_id'),
      custom_name: get('custom_name'),
      brand: get('brand'),
      material: get('material'),
      origin: get('origin'),
      cost: get('cost'),
      target_price: get('target_price'),
      marked_price: get('marked_price'),
      sizes,
      custom,
    };
  });
}

function renderShipItems() {
  const wrap = $('#ship-items');
  if (!wrap) return;
  if (!state.shipItems.length) state.shipItems = [blankShipItem()];
  wrap.innerHTML = state.shipItems
    .map((item, index) => {
      const type = state.types.find((t) => t.id === item.item_type_id) || state.types[0];
      const sizes = type?.sizes || ['S', 'M', 'L'];
      const customFields = state.fields
        .filter((f) => f.app_key === 'inventory')
        .map(
          (f) => `<label>${esc(f.label)}${f.required ? ' *' : ''}<input data-custom="${esc(f.field_key)}" value="${esc(item.custom?.[f.field_key] || '')}" /></label>`
        )
        .join('');
      return `<div class="ship-item" data-uid="${esc(item.uid)}">
        <div class="ship-item-head">
          <span class="ship-title">Item ${index + 1}</span>
          ${index > 0 ? '<button class="ghost danger-text ship-remove" type="button">Remove</button>' : ''}
        </div>
        <div class="grid3">
          <label>Item type * <select data-f="item_type_id">${state.types
            .map((t) => `<option value="${esc(t.id)}" ${t.id === item.item_type_id ? 'selected' : ''}>${esc(t.name)}</option>`)
            .join('')}</select></label>
          <label>Name * <input data-f="custom_name" value="${esc(item.custom_name)}" placeholder="e.g. Slim fit chino" /></label>
          <label>Brand <input data-f="brand" value="${esc(item.brand)}" /></label>
          <label>Material <input data-f="material" value="${esc(item.material)}" /></label>
          <label>Country of origin <input data-f="origin" value="${esc(item.origin)}" /></label>
          <label>Cost (Rs.) * <input data-f="cost" inputmode="decimal" value="${esc(item.cost)}" placeholder="1500" /></label>
          <label>Target price (Rs.) * <input data-f="target_price" inputmode="decimal" value="${esc(item.target_price)}" placeholder="2000" /></label>
          <label>Marked price (Rs.) <input data-f="marked_price" inputmode="decimal" value="${esc(item.marked_price)}" placeholder="2500" /></label>
        </div>
        ${customFields ? '<div class="grid3">' + customFields + '</div>' : ''}
        <div>
          <span class="muted small">Pieces received for each size *</span>
          <div class="size-grid">${sizes
            .map(
              (size) =>
                `<label class="size-cell"><span>${esc(size)}</span><input type="number" min="0" value="${esc(item.sizes?.[size] ?? '')}" data-size="${esc(size)}"></label>`
            )
            .join('')}</div>
        </div>
      </div>`;
    })
    .join('');
  bindShipItems();
}

function shipPieces(item) {
  return Object.values(item.sizes || {}).reduce((s, v) => s + Math.max(0, Math.round(Number(v) || 0)), 0);
}

function paintShipSummary() {
  const items = state.shipItems.filter((it) => it.custom_name.trim() && shipPieces(it) > 0);
  const pieces = items.reduce((s, it) => s + shipPieces(it), 0);
  const el = $('#ship-summary');
  if (el) el.textContent = items.length ? items.length + ' item(s), ' + pieces + ' piece(s)' : 'No item yet.';
}

function bindShipItems() {
  $$('#ship-items .ship-remove').forEach((b) =>
    b.addEventListener('click', () => {
      collectShipCards();
      const uid = b.closest('.ship-item').dataset.uid;
      state.shipItems = state.shipItems.filter((i) => i.uid !== uid);
      renderShipItems();
      paintShipSummary();
    })
  );
  $$('#ship-items [data-f="item_type_id"]').forEach((sel) =>
    sel.addEventListener('change', () => {
      collectShipCards();
      const uid = sel.closest('.ship-item').dataset.uid;
      const item = state.shipItems.find((i) => i.uid === uid);
      if (item) item.item_type_id = sel.value;
      renderShipItems();
      paintShipSummary();
    })
  );
  $$('#ship-items input').forEach((i) =>
    i.addEventListener('input', () => {
      collectShipCards();
      paintShipSummary();
    })
  );
  // target price fills the marked price
  $$('#ship-items [data-f="target_price"]').forEach((i) =>
    i.addEventListener('input', () => {
      const mult = Number(state.settings.marked_multiplier || 1.25);
      const target = Number(String(i.value).replace(/[^0-9.]/g, ''));
      const marked = i.closest('.ship-item').querySelector('[data-f="marked_price"]');
      if (marked) marked.value = target ? (target * mult).toFixed(2) : '';
      collectShipCards();
    })
  );
}

async function saveShipment() {
  collectShipCards();
  const items = state.shipItems
    .filter((it) => it.custom_name.trim() || shipPieces(it) > 0)
    .map((it) => ({
      item_type_id: it.item_type_id,
      custom_name: it.custom_name,
      brand: it.brand,
      material: it.material,
      origin: it.origin,
      cost: it.cost,
      target_price: it.target_price,
      marked_price: it.marked_price,
      custom: it.custom,
      sizes: Object.entries(it.sizes || {})
        .map(([size, qty]) => ({ size, qty: Math.max(0, Math.round(Number(qty) || 0)) }))
        .filter((s) => s.qty > 0),
    }));
  if (!items.length) {
    showResult({ title: 'No item', html: '<p>Add at least one item with pieces to this stock.</p>' });
    return;
  }
  try {
    const res = await api('/stocks', {
      body: {
        supplier: $('#ship-supplier')?.value || '',
        invoice_no: $('#ship-invoice')?.value || '',
        note: $('#ship-note')?.value || '',
        items,
      },
    });
    state.shipItems = [];
    if ($('#ship-supplier')) $('#ship-supplier').value = '';
    if ($('#ship-invoice')) $('#ship-invoice').value = '';
    if ($('#ship-note')) $('#ship-note').value = '';
    renderShipItems();
    paintShipSummary();
    await loadStock();
    await loadStocks();
    showInvTab('products');
    showResult({
      title: 'Stock saved',
      html: `<div class="totals"><div><span class="muted">Stock</span><strong class="mono">${esc(res.number)}</strong></div>
        <div><span class="muted">Items</span><strong>${res.items.length}</strong></div>
        <div class="grand"><span>Pieces</span><strong>${res.pieces}</strong></div></div>
        <p class="small">${res.items.map((i) => esc(i.name) + ': ' + i.skus.map((s) => esc(s.size) + ' · ' + esc(s.code) + ' · ' + s.qty).join(', ')).join('<br>')}</p>
        ${res.errors?.length ? '<p class="muted small">' + res.errors.map(esc).join('<br>') + '</p>' : ''}`,
    });
  } catch (err) {
    showResult({ title: 'Not saved', html: `<p>${esc(err.message)}</p>` });
  }
}

/* ------------------------------- stocks list ------------------------------ */

async function loadStocks() {
  try {
    state.stocks = await api('/stocks');
    renderStockPickers();
  } catch (err) {
    state.stocks = [];
  }
}

function renderStockPickers() {
  const exportList = $('#export-stocks');
  if (exportList) {
    exportList.innerHTML = state.stocks.length
      ? state.stocks
          .map(
            (s) => `<label class="pick-row"><input type="checkbox" class="export-pick" value="${esc(s.id)}" />
        <span class="meta grow"><strong>${esc(s.number)}</strong>
        <span class="muted small">${esc(s.supplier || 'No supplier')} · ${s.item_count} item(s) · ${s.pieces} piece(s) · ${esc((s.created_at || '').slice(0, 10))}${s.source === 'opening' ? ' · opening stock' : ''}</span></span></label>`
          )
          .join('')
      : '<p class="empty-tip">No stock yet.</p>';
  }
  const bulkList = $('#bulk-stocks');
  if (bulkList) {
    bulkList.innerHTML = state.stocks.length
      ? state.stocks
          .map(
            (s) => `<label class="pick-row"><input type="checkbox" class="bulk-pick" value="${esc(s.id)}" ${state.bulkSelected.has(s.id) ? 'checked' : ''} />
        <span class="meta grow"><strong>${esc(s.number)}</strong>
        <span class="muted small">${s.item_count} item(s) · ${s.pieces} piece(s) · ${esc((s.created_at || '').slice(0, 10))}</span></span></label>`
          )
          .join('')
      : '<p class="empty-tip">No stock yet. Add stock in the Inventory app.</p>';
    $$('#bulk-stocks .bulk-pick').forEach((cb) =>
      cb.addEventListener('change', () => {
        if (cb.checked) state.bulkSelected.add(cb.value);
        else state.bulkSelected.delete(cb.value);
      })
    );
  }
}

async function downloadCsv(path, fallbackName) {
  const res = await fetch(path, { credentials: 'same-origin' });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { csv: text, filename: fallbackName };
  }
  if (!res.ok) throw new Error(data.error || 'The file was not made.');
  const blob = new Blob([data.csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = data.filename || fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* the inventory tabs: products, add, import and export are separate screens */
function showInvTab(tab) {
  state.invTab = tab;
  $$('#inv-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.inv === tab));
  ['products', 'add', 'import', 'export'].forEach((key) => $('#tab-inv-' + key)?.classList.toggle('hidden', key !== tab));
  if (tab === 'products') loadStock();
  if (tab === 'add') {
    if (!state.shipItems.length) state.shipItems = [blankShipItem()];
    renderShipItems();
    paintShipSummary();
    setTimeout(() => $('#ship-items [data-f="custom_name"]')?.focus(), 0);
  }
  if (tab === 'export') loadStocks();
}

$$('#inv-tabs .tab').forEach((b) => b.addEventListener('click', () => showInvTab(b.dataset.inv)));

$('#stock-search')?.addEventListener('input', () => loadStock());
$('#stock-type')?.addEventListener('change', () => {
  state.stockType = $('#stock-type').value;
  loadStock();
});
$('#stock-sort')?.addEventListener('change', () => {
  state.stockSort = $('#stock-sort').value;
  loadStock();
});
$('#stock-refresh')?.addEventListener('click', () => loadStock());

$('#ship-add-item')?.addEventListener('click', () => {
  collectShipCards();
  state.shipItems.push(blankShipItem());
  renderShipItems();
  paintShipSummary();
  $('#ship-items .ship-item:last-child [data-f="custom_name"]')?.focus();
});
$('#ship-save')?.addEventListener('click', saveShipment);

$('#export-labels')?.addEventListener('click', async () => {
  const ids = $$('#export-stocks .export-pick').filter((c) => c.checked).map((c) => c.value);
  try {
    await downloadCsv('/api/labels.csv' + (ids.length ? '?stock_id=' + ids.join(',') : ''), 'labels.csv');
    $('#export-msg').textContent = 'The file is downloaded. Open it in the Labels app.';
  } catch (err) {
    $('#export-msg').textContent = err.message;
  }
});
$('#export-refresh')?.addEventListener('click', loadStocks);

$('#csv-template')?.addEventListener('click', async () => {
  try {
    await downloadCsv('/api/stock/import-template', 'stock-import-template.csv');
  } catch (err) {
    toast(err.message, true);
  }
});

$('#csv-import')?.addEventListener('click', async () => {
  const file = $('#csv-file').files[0];
  if (!file) return toast('Choose a CSV file first.', true);
  const csv = await file.text();
  try {
    const res = await api('/stock/import', {
      body: { csv, supplier: $('#csv-supplier')?.value || '', invoice_no: $('#csv-invoice')?.value || '' },
    });
    $('#csv-msg').textContent = '';
    await loadStock();
    await loadStocks();
    showInvTab('products');
    showResult({
      title: 'Stock imported',
      html: `<div class="totals"><div><span class="muted">Stock</span><strong class="mono">${esc(res.number)}</strong></div>
        <div><span class="muted">Items</span><strong>${res.items}</strong></div>
        <div class="grand"><span>Pieces</span><strong>${res.pieces}</strong></div></div>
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
  if (!select) return;
  if (!select.options.length) {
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
      paintLabelFit();
    });
    $('#lbl-paper-w')?.addEventListener('input', () => (select.value = 'Custom'));
    $('#lbl-paper-h')?.addEventListener('input', () => (select.value = 'Custom'));
  }
  renderLabelFields();
  paintLabelFit();
}

function labelConfig() {
  const num = (sel, fallback) => {
    const v = Number($(sel)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  const w = Math.max(0.5, num('#lbl-w', 2));
  const h = Math.max(0.5, num('#lbl-h', 2));
  const rotate = !!$('#lbl-rotate')?.checked;
  const business = !!$('#lbl-business')?.checked;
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
    business,
    businessName: String(
      state.settings.label_business_name || state.settings.business_name || state.tenant?.name || ''
    ).trim(),
  };
}

function labelLayout() {
  const cfg = labelConfig();
  const cols = cfg.cols || Math.max(1, Math.floor((cfg.pw - 2 * cfg.margin + cfg.gap) / (cfg.wmm + cfg.gap)));
  const rows = Math.max(1, Math.floor((cfg.ph - 2 * cfg.margin + cfg.gap) / (cfg.hmm + cfg.gap)));
  return { ...cfg, cols, rows, perPage: cols * rows };
}

function paintLabelFit() {
  const el = $('#lbl-fit');
  if (!el) return;
  const cfg = labelLayout();
  el.textContent = `${cfg.cols} across and ${cfg.rows} down fit on this paper (${cfg.perPage} labels per page).`;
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
    { key: 'stock_number', label: 'Stock number' },
  ];
  for (const f of state.fields) {
    if (f.show_on_label || f.app_key === 'labels') base.push({ key: 'custom:' + f.field_key, label: f.label, custom: f.field_key });
  }
  return base;
}

function renderLabelFields() {
  const wrap = $('#label-fields');
  if (!wrap) return;
  wrap.innerHTML = labelFieldDefs()
    .map((f) => {
      if (state.showLabelFields[f.key] === undefined) state.showLabelFields[f.key] = !!f.def;
      return `<label class="check"><input type="checkbox" data-key="${esc(f.key)}" ${state.showLabelFields[f.key] ? 'checked' : ''}/> ${esc(f.label)}</label>`;
    })
    .join('');
  $$('#label-fields input').forEach((el) =>
    el.addEventListener('change', () => {
      state.showLabelFields[el.dataset.key] = el.checked;
    })
  );
}

function currentLabelRows() {
  if (state.labelTab === 'bulk') return state.bulkRows;
  if (state.labelTab === 'import') return state.importRows;
  return state.labelCart;
}

function expandedLabels(rows) {
  const out = [];
  for (const row of rows || currentLabelRows()) {
    const copies = Math.min(200, Math.max(0, Math.round(Number(row.copies ?? 1))));
    for (let i = 0; i < copies; i++) out.push(row);
    if (out.length > 2000) break;
  }
  return out;
}

function labelHtml(row, cfg) {
  const show = state.showLabelFields;
  const meta = ['item_type', 'material', 'size', 'brand', 'country_of_origin', 'stock_number']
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
      ${cfg.business && cfg.businessName ? `<div class="l-business">${esc(cfg.businessName)}</div>` : ''}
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

function sheetHtml(rows) {
  const cfg = labelLayout();
  const labels = expandedLabels(rows);
  const gapCols = `repeat(${cfg.cols}, ${cfg.wmm}mm)`;
  return `<div class="sheet" style="width:${cfg.pw}mm;min-height:${cfg.ph}mm;padding:${cfg.margin}mm;grid-template-columns:${gapCols};grid-auto-rows:${cfg.hmm}mm;column-gap:${cfg.gap}mm;row-gap:${cfg.gap}mm;font-size:${(8.5 * cfg.font).toFixed(1)}pt" data-pw="${cfg.pw}" data-ph="${cfg.ph}">
    ${labels.map((r) => labelHtml(r, cfg)).join('')}
  </div>`;
}

function renderLabelPreview() {
  const d = $('#detail');
  if (!d) return;
  initLabelControls();
  const cfg = labelLayout();
  const total = expandedLabels().length;
  $('#label-count').textContent = total + (total === 1 ? ' label' : ' labels');
  paintLabelFit();
  const pages = total ? Math.ceil(total / cfg.perPage) : 0;
  d.innerHTML = `<div class="panel detail-panel">
    <div class="row between"><h3>Print preview</h3><span class="muted small">${total ? pages + ' page(s)' : ''}</span></div>
    <p class="muted small">The preview shows one page. Open it in the browser to zoom and check it.</p>
    <div id="sheet-holder">${
      total ? '<div class="sheet-scale" id="sheet-scale">' + sheetHtml() + '</div>' : '<p class="empty-tip">Add labels to see the sheet.</p>'
    }</div>
    <div class="row" style="margin-top:10px">
      <button id="detail-print" class="primary">Print sheet</button>
      <button id="detail-open" class="ghost">Open preview</button>
    </div>
  </div>`;
  const scaleEl = $('#sheet-scale');
  const holder = $('#sheet-holder');
  if (scaleEl && holder) {
    const box = holder.clientWidth || 340;
    const pxW = cfg.pw * 3.7795;
    const scale = Math.min(1, box / pxW);
    scaleEl.style.transform = 'scale(' + scale + ')';
    scaleEl.style.height = cfg.ph * 3.7795 * scale + 'px';
  }
  $('#detail-print')?.addEventListener('click', printLabels);
  $('#detail-open')?.addEventListener('click', openPreviewWindow);
}

function sheetPrintCss() {
  const cfg = labelLayout();
  return `@page { size: ${cfg.pw}mm ${cfg.ph}mm; margin: 0; }
  body { margin: 0; background: #e9ebee; font: ${(8.5 * cfg.font).toFixed(1)}pt system-ui, sans-serif; }
  .sheet { background: #fff; display: grid; align-content: start; justify-content: start; margin: 0 auto; }
  .label { display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; padding: 1.6mm; color: #000; border: 1px dashed #cfd4db; }
  .l-name { font-weight: 700; line-height: 1.1; }
  .l-meta { font-size: 0.82em; line-height: 1.15; }
  .l-bottom { display: flex; justify-content: space-between; align-items: flex-end; gap: 1mm; }
  .l-price { font-weight: 700; }
  .l-code { font-size: 0.8em; letter-spacing: 0.06em; font-family: ui-monospace, Consolas, monospace; }
  .l-business { font-size: 0.72em; letter-spacing: 0.08em; text-transform: uppercase; color: #333; }
  .l-custom { font-size: 0.8em; }
  .label svg { display: block; width: 100%; height: auto; }
  .bar { display: flex; gap: 8px; padding: 8px; background: #fff; border-bottom: 1px solid #ccc; }
  @media print { .bar { display: none; } body { background: #fff; } .label { border: none; } }`;
}

function openPreviewWindow() {
  if (!expandedLabels().length) return toast('Add labels first.', true);
  const win = window.open('', '_blank');
  if (!win) return toast('The browser blocked the preview window.', true);
  win.document.write(
    '<!doctype html><meta charset="utf-8"><title>Label preview</title><style>' +
      sheetPrintCss() +
      '</style><div class="bar"><button onclick="window.print()">Print</button><span>' +
      expandedLabels().length +
      ' label(s)</span></div>' +
      sheetHtml() +
      '<script>setTimeout(()=>{},0)<\/script></div>'
  );
  win.document.close();
}

function printLabels() {
  if (!expandedLabels().length) return toast('Add labels first.', true);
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

function renderLabelCart() {
  const tbody = $('#lbl-cart');
  if (!tbody) return;
  tbody.innerHTML = state.labelCart.length
    ? state.labelCart
        .map(
          (row, i) => `<tr>
        <td class="mono small">${esc(row.sku_code || '—')}</td>
        <td>${esc(row.custom_name)}${row.brand ? ' · ' + esc(row.brand) : ''}${row.not_in_stock ? ' <span class="chip">not in stock</span>' : ''}</td>
        <td>${esc(row.size || '')}</td>
        <td class="num">${esc(row.marked_price || '')}</td>
        <td class="num"><input class="copies" type="number" min="0" step="1" value="${Number(row.copies) || 1}" data-i="${i}" /></td>
        <td class="num"><button class="ghost danger-text lbl-remove" data-i="${i}">Remove</button></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="muted">Search an item above and add it to this print.</td></tr>';
  $$('#lbl-cart .copies').forEach((el) =>
    el.addEventListener('change', () => {
      state.labelCart[Number(el.dataset.i)].copies = Math.max(0, Math.round(Number(el.value) || 0));
      renderLabelCart();
    })
  );
  $$('#lbl-cart .lbl-remove').forEach((b) =>
    b.addEventListener('click', () => {
      state.labelCart.splice(Number(b.dataset.i), 1);
      renderLabelCart();
      renderLabelPreview();
    })
  );
  const count = expandedLabels(state.labelCart).length;
  $('#lbl-cart-count').textContent = count ? count + ' label(s) ready' : 'No label yet.';
  $('#lbl-msg').textContent = '';
}

function addToCart(row) {
  const exists = state.labelCart.find((r) => r.sku_code && r.sku_code === row.sku_code);
  if (exists) {
    exists.copies = Number(exists.copies || 1) + 1;
  } else {
    state.labelCart.push({
      sku_code: row.code || row.sku_code || '',
      custom_name: row.custom_name || '',
      item_type: row.item_type || '',
      brand: row.brand || '',
      material: row.material || '',
      size: row.size || '',
      country_of_origin: row.origin || row.country_of_origin || '',
      marked_price: row.marked_price !== undefined ? plain(row.marked_price) : '',
      cost_code: row.cost_code || '',
      stock_number: row.stock_number || '',
      custom: row.custom || {},
      copies: 1,
    });
  }
  renderLabelCart();
  renderLabelPreview();
}

async function newLabelItem() {
  const typeOptions = state.types.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  const customFields = state.fields
    .filter((f) => f.app_key === 'inventory' || f.app_key === 'labels')
    .map((f) => `<label>${esc(f.label)}${f.required ? ' *' : ''}<input data-custom="${esc(f.field_key)}" /></label>`)
    .join('');
  const values = await openAsk({
    title: 'New label item',
    html: `<p class="muted small">Make a label for an item that is not in the inventory.</p>
      <div class="grid2">
        <label>Item type <select data-field="item_type_id">${typeOptions}</select></label>
        <label>Name * <input data-field="custom_name" /></label>
        <label>Size <input data-field="size" placeholder="32" /></label>
        <label>Marked price (Rs.) <input data-field="marked_price" inputmode="decimal" /></label>
        <label>Cost (Rs.) <input data-field="cost" inputmode="decimal" /></label>
        <label>Pieces <input data-field="qty" type="number" min="0" value="1" /></label>
      </div>
      ${customFields ? '<div class="grid2">' + customFields + '</div>' : ''}
      <label class="check"><input type="checkbox" data-field="add_stock" checked /> Add this item to the inventory</label>
      <label class="check"><input type="checkbox" data-field="copies" value="1" /> Start with 1 label on this print</label>`,
    okText: 'Make the label',
    validate: (v) => (String(v.custom_name || '').trim() ? '' : 'The item needs a name.'),
  });
  if (!values) return;
  const custom = {};
  $$('#ask-body [data-custom]').forEach((el) => {
    custom[el.dataset.custom] = el.value;
  });
  try {
    const row = {
      sku_code: '',
      custom_name: String(values.custom_name).trim(),
      item_type: state.types.find((t) => t.id === values.item_type_id)?.name || '',
      size: String(values.size || '').trim(),
      marked_price: values.marked_price ? plain(moneyToCents(values.marked_price)) : '',
      cost_code: '',
      custom,
      copies: values.copies ? 1 : 0,
      not_in_stock: !values.add_stock,
    };
    if (values.add_stock) {
      const sizes = row.size ? [{ size: row.size, qty: Math.max(1, Math.round(Number(values.qty) || 1)) }] : [];
      if (!sizes.length) return toast('A size is needed to add the item to stock.', true);
      const res = await api('/products', {
        body: {
          item_type_id: values.item_type_id,
          custom_name: row.custom_name,
          cost: values.cost,
          marked_price: values.marked_price,
          custom,
          sizes,
        },
      });
      row.sku_code = res.skus[0].code;
      row.stock_number = res.stock_number;
      row.cost_code = '';
      await loadStock();
    }
    state.labelCart.push(row);
    renderLabelCart();
    renderLabelPreview();
    toast('Label added.');
  } catch (err) {
    toast(err.message, true);
  }
}

function showLabelTab(tab) {
  state.labelTab = tab;
  $$('#label-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.lbl === tab));
  ['custom', 'bulk', 'import'].forEach((key) => $('#tab-lbl-' + key)?.classList.toggle('hidden', key !== tab));
  initLabelControls();
  renderLabelPreview();
  if (tab === 'custom') renderLabelCart();
  if (tab === 'bulk') loadStocks();
}

$$('#label-tabs .tab').forEach((b) => b.addEventListener('click', () => showLabelTab(b.dataset.lbl)));

$('#label-settings-btn')?.addEventListener('click', () => {
  initLabelControls();
  paintLabelFit();
  $('#label-settings-dialog').showModal();
});
$('#lbl-settings-apply')?.addEventListener('click', () => {
  paintLabelFit();
  renderLabelPreview();
  $('#label-settings-dialog').close();
  toast('Settings applied.');
});
['#lbl-w', '#lbl-h', '#lbl-margin', '#lbl-gap', '#lbl-cols', '#lbl-font'].forEach((sel) =>
  $(sel)?.addEventListener('input', paintLabelFit)
);

$('#lbl-preview')?.addEventListener('click', renderLabelPreview);
$('#lbl-open')?.addEventListener('click', openPreviewWindow);
$('#lbl-print')?.addEventListener('click', printLabels);
$('#lbl-new-item')?.addEventListener('click', newLabelItem);

attachScanSearch($('#lbl-search'), $('#lbl-results'), (row) => addToCart(row));

$('#bulk-all')?.addEventListener('click', () => {
  state.stocks.forEach((s) => state.bulkSelected.add(s.id));
  renderStockPickers();
});
$('#bulk-none')?.addEventListener('click', () => {
  state.bulkSelected.clear();
  renderStockPickers();
});

$('#bulk-load')?.addEventListener('click', async () => {
  const ids = [...state.bulkSelected];
  if (!ids.length) return toast('Tick at least one stock.', true);
  try {
    const rows = await api('/labels/rows?stock_id=' + ids.join(','));
    const per = Math.max(0, Number($('#bulk-copies')?.value) || 1);
    state.bulkRows = rows.map((r) => ({ ...r, copies: r.copies * per }));
    $('#bulk-msg').textContent = state.bulkRows.length + ' line(s) from ' + ids.length + ' stock(s).';
    renderLabelPreview();
  } catch (err) {
    $('#bulk-msg').textContent = err.message;
  }
});
$('#bulk-preview')?.addEventListener('click', renderLabelPreview);
$('#bulk-open')?.addEventListener('click', openPreviewWindow);
$('#bulk-print')?.addEventListener('click', printLabels);

$('#label-file')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const table = parseCsv(await file.text());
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
    stock_number: find('stock_number'),
    copies: find('copies', 'quantity', 'qty'),
  };
  const customDefs = state.fields.filter((f) => f.show_on_label || f.app_key === 'labels');
  state.importRows = table.slice(1).map((cells) => {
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
  $('#label-msg').textContent = 'Loaded ' + state.importRows.length + ' row(s) from ' + file.name + '.';
  $('#lbl-import-count').textContent = state.importRows.length + ' row(s)';
  renderLabelPreview();
});
$('#lbl-import-preview')?.addEventListener('click', renderLabelPreview);
$('#lbl-import-open')?.addEventListener('click', openPreviewWindow);
$('#lbl-import-print')?.addEventListener('click', printLabels);
$('#lbl-template')?.addEventListener('click', () => {
  const header = ['sku_code', 'custom_name', 'item_type', 'material', 'size', 'country_of_origin', 'marked_price', 'cost_code', 'copies'];
  const sample = [
    ['', 'Slim fit chino', 'Trousers', 'Cotton', '32', 'Sri Lanka', '2500.00', '', '2'],
  ];
  const csv = '\uFEFF' + [header.join(','), ...sample.map((r) => r.join(','))].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'label-import-template.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});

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
  const rects = [];
  let runStart = -1;
  for (let i = 0; i <= bits.length; i++) {
    if (bits[i] === '1' && runStart < 0) runStart = i;
    if (bits[i] !== '1' && runStart >= 0) {
      rects.push(`<rect x="${runStart}" y="0" width="${i - runStart}" height="40"/>`);
      runStart = -1;
    }
  }
  return `<svg viewBox="0 0 ${bits.length} 40" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" fill="#000" role="img" aria-label="barcode">${rects.join('')}</svg>`;
}

/* ------------------------------- reports --------------------------------- */

function reportCard(label, value, note) {
  return `<div class="card"><div class="label">${esc(label)}</div><div class="value">${esc(value)}</div>${
    note ? `<div class="muted small">${esc(note)}</div>` : ''
  }</div>`;
}

async function runReport() {
  try {
    const date = $('#report-date').value || new Date().toISOString().slice(0, 10);
    const r = await api('/reports/day?date=' + date);
    $('#report-day-pill').textContent = date;
    const cards = [
      reportCard('Total sales', money(r.total)),
      reportCard('Bills', String(r.bills)),
      reportCard('Pieces sold', String(r.pieces)),
      reportCard('Cash', money(r.cash)),
    ];
    if (r.card > 0) cards.push(reportCard('Card sales', money(r.card)));
    if (r.vouchers_count > 0) cards.push(reportCard('Vouchers issued', money(r.vouchers_issued), r.vouchers_count + ' voucher(s)'));
    if (r.returns_count > 0) cards.push(reportCard('Returns', money(r.returns_value), r.returns_count + ' return(s)'));
    if (r.refund_paid > 0) cards.push(reportCard('Refunds paid', money(r.refund_paid), 'Money given back on exchanges'));
    if (r.discounts > 0) cards.push(reportCard('Discounts given', money(r.discounts)));
    $('#report-cards').innerHTML = cards.join('');
    $('#report-types').innerHTML = r.by_type.length
      ? r.by_type
          .map((t) => `<tr><td>${esc(t.item_type)}</td><td class="num">${t.pieces}</td><td class="num">${plain(t.revenue)}</td></tr>`)
          .join('')
      : '<tr><td colspan="3" class="muted">No sales on this day.</td></tr>';
    $('#report-msg').textContent = '';
  } catch (err) {
    $('#report-msg').textContent = err.message;
  }
}

function customReportHtml(report) {
  if (!report) return '<p class="empty-tip">Pick a report and press Run.</p>';
  const moneyCols = new Set(report.columns.filter((c) => c.align === 'money').map((c) => c.key));
  const cell = (row, col) => {
    const value = row[col.key];
    if (value === null || value === undefined || value === '') return '—';
    if (col.align === 'money') return plain(Number(value));
    return esc(value);
  };
  const totals = {};
  for (const col of report.columns) {
    if (col.align !== 'money' && col.align !== 'num') continue;
    totals[col.key] = report.rows.reduce((s, r) => s + Number(r[col.key] || 0), 0);
  }
  const totalRow = Object.keys(totals).length
    ? `<tfoot><tr>${report.columns
        .map((c, i) => {
          if (i === 0) return '<th>Total</th>';
          if (totals[c.key] === undefined) return '<th></th>';
          return `<th class="${c.align === 'money' || c.align === 'num' ? 'num' : ''}">${
            c.align === 'money' ? plain(totals[c.key]) : totals[c.key]
          }</th>`;
        })
        .join('')}</tr></tfoot>`
    : '';
  return `<div class="report-sheet">
    <h2>${esc(report.title)}</h2>
    <div class="sheet-meta">${esc(state.settings.business_name || state.tenant?.name || '')} · ${esc(report.from)} to ${esc(report.to)} · ${report.rows.length} row(s)</div>
    <p class="muted small">${esc(report.note || '')}</p>
    <table class="list">
      <thead><tr>${report.columns
        .map((c) => `<th class="${c.align === 'num' || c.align === 'money' ? 'num' : ''}">${esc(c.label)}</th>`)
        .join('')}</tr></thead>
      <tbody>${
        report.rows.length
          ? report.rows
              .map(
                (row) =>
                  `<tr>${report.columns
                    .map((c) => `<td class="${c.align === 'num' || c.align === 'money' ? 'num' : ''} ${c.align === 'mono' ? 'mono' : ''}">${cell(row, c)}</td>`)
                    .join('')}</tr>`
              )
              .join('')
          : `<tr><td colspan="${report.columns.length}" class="muted">No rows for this date range.</td></tr>`
      }</tbody>
      ${totalRow}
    </table>
  </div>`;
}

async function runCustomReport() {
  try {
    const from = $('#custom-from').value || new Date().toISOString().slice(0, 10);
    const to = $('#custom-to').value || from;
    const kind = $('#custom-kind').value;
    const report = await api(
      '/reports/custom?kind=' + encodeURIComponent(kind) + '&from=' + from + '&to=' + to
    );
    state.customReport = report;
    $('#custom-out').innerHTML = customReportHtml(report);
    $('#custom-msg').textContent = '';
  } catch (err) {
    $('#custom-msg').textContent = err.message;
  }
}

function printCustomReport() {
  if (!state.customReport) return toast('Run a report first.', true);
  $('#page-style').textContent = '@page { size: A4; margin: 12mm; }';
  $('#print-root').innerHTML = customReportHtml(state.customReport);
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    $('#print-root').innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}

async function loadAudit() {
  try {
    const params = new URLSearchParams();
    const action = $('#audit-action')?.value || '';
    const from = $('#audit-from')?.value || '';
    const to = $('#audit-to')?.value || '';
    if (action) params.set('action', action);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const data = await api('/reports/audit?' + params.toString());
    const select = $('#audit-action');
    if (select && select.dataset.filled !== '1') {
      select.innerHTML =
        '<option value="">All actions</option>' +
        data.actions.map((a) => `<option value="${esc(a.action)}">${esc(a.action)} (${a.n})</option>`).join('');
      select.dataset.filled = '1';
    }
    $('#audit-table').innerHTML = data.rows.length
      ? data.rows
          .map(
            (a) => `<tr>
        <td class="small">${esc((a.at || '').replace('T', ' ').slice(0, 16))}</td>
        <td>${esc(a.user_name || '—')}</td>
        <td>${esc(a.action)}</td>
        <td class="muted small">${esc(a.detail || '')}</td>
      </tr>`
          )
          .join('')
      : '<tr><td colspan="4" class="muted">Nothing for these filters.</td></tr>';
    $('#audit-msg').textContent = data.rows.length + ' row(s)';
  } catch (err) {
    $('#audit-msg').textContent = err.message;
  }
}

function showReportTab(tab) {
  state.reportTab = tab;
  $$('#report-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.rep === tab));
  ['overview', 'custom', 'audit'].forEach((key) => $('#tab-rep-' + key)?.classList.toggle('hidden', key !== tab));
  if (tab === 'overview') runReport();
  if (tab === 'custom') {
    if (!$('#custom-from').value) $('#custom-from').value = new Date().toISOString().slice(0, 10);
    if (!$('#custom-to').value) $('#custom-to').value = new Date().toISOString().slice(0, 10);
    runCustomReport();
  }
  if (tab === 'audit') loadAudit();
}

$$('#report-tabs .tab').forEach((b) => b.addEventListener('click', () => showReportTab(b.dataset.rep)));
$('#report-run')?.addEventListener('click', runReport);
$('#custom-run')?.addEventListener('click', runCustomReport);
$('#custom-print')?.addEventListener('click', printCustomReport);
$('#audit-refresh')?.addEventListener('click', loadAudit);
$('#audit-run')?.addEventListener('click', loadAudit);

/* -------------------------------- admin ---------------------------------- */

const SETTING_FIELDS = [
  'business_name',
  'phone',
  'address',
  'default_discount',
  'marked_multiplier',
  'exchange_days',
  'low_stock',
  'loyalty_pct',
  'loyalty_min',
  'receipt_footer',
  'tax_note',
  'label_business_name',
  'cost_cipher',
];

function setSettingsLock(locked) {
  state.settingsLocked = locked;
  const form = $('#settings-form');
  if (!form) return;
  form.classList.toggle('locked', locked);
  SETTING_FIELDS.forEach((key) => {
    const el = form.elements[key];
    if (!el) return;
    if (el.tagName === 'SELECT') el.disabled = locked;
    else el.readOnly = locked;
  });
  $('#settings-edit').classList.toggle('hidden', !locked);
  $('#settings-save').classList.toggle('hidden', locked);
  $('#settings-cancel').classList.toggle('hidden', locked);
}

function fillSettingsForm(settings) {
  const form = $('#settings-form');
  if (!form) return;
  SETTING_FIELDS.forEach((key) => {
    if (form.elements[key]) form.elements[key].value = settings[key] ?? '';
  });
  $('#cipher-input').type = 'password';
  $('#cipher-eye').textContent = 'View';
}

async function loadAdmin() {
  if (state.me?.role !== 'admin') return;
  $('#admin-role').textContent = state.me.role;
  try {
    const [settings, users] = await Promise.all([api('/settings'), api('/users')]);
    state.users = users;
    fillSettingsForm(settings);
    setSettingsLock(true);
    renderUsers(users);
    renderApprovers(users);
    renderTypes();
  } catch (err) {
    console.error(err);
  }
}

function renderUsers(users) {
  const tbody = $('#users-table');
  if (!tbody) return;
  tbody.innerHTML = users
    .map(
      (u) => `<tr>
      <td class="mono">${esc(u.username)}</td>
      <td>${esc(u.name)}</td>
      <td>${esc(u.role)}</td>
      <td>${u.has_totp ? 'yes' : u.role === 'cashier' ? 'uses a code' : 'no'}</td>
      <td class="num">${
        u.id === state.me?.id
          ? `<button class="ghost user-pass" data-id="${u.id}" data-name="${esc(u.name)}">Change password</button>`
          : '<span class="muted small">Super admin only</span>'
      }</td>
    </tr>`
    )
    .join('');
  $$('.user-pass').forEach((b) =>
    b.addEventListener('click', () => changePassword(b.dataset.name, b.dataset.id))
  );
}

function renderApprovers(users) {
  const wrap = $('#approver-list');
  if (!wrap) return;
  const approvers = users.filter((u) => u.role !== 'cashier');
  wrap.innerHTML = approvers
    .map(
      (u) => `<div class="pick-row">
      <span class="meta grow"><strong>${esc(u.name)} ${u.id === state.me?.id ? '(you)' : ''}</strong>
      <span class="muted small">${esc(u.username)} · ${esc(u.role)} · ${u.has_totp ? 'has an authenticator' : 'no authenticator'}</span></span>
      <button class="ghost reset-totp" data-id="${u.id}" data-name="${esc(u.name)}">New secret</button>
    </div>`
    )
    .join('');
  $$('#approver-list .reset-totp').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'New approval secret',
        html: `<p>Make a new secret for ${esc(b.dataset.name)}? The old code in the authenticator app stops working.</p>`,
        okText: 'Make a new secret',
      });
      if (!go) return;
      try {
        const res = await api('/users/' + b.dataset.id + '/totp', { method: 'POST', body: {} });
        showTotpSetup(res, b.dataset.name);
        await loadAdmin();
      } catch (err) {
        $('#totp-msg').textContent = err.message;
      }
    })
  );
}

function showTotpSetup(data, who) {
  const out = $('#totp-out');
  if (!out) return;
  out.innerHTML = `<p class="small">For <strong>${esc(who || 'you')}</strong>. Put this secret in the authenticator app.</p>
    <code class="mono">${esc(data.secret)}</code>
    <p class="muted small">Or open this link on the phone:</p>
    <code class="mono">${esc(data.uri)}</code>
    <div class="row"><button id="totp-copy" class="ghost" type="button">Copy secret</button></div>`;
  $('#totp-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(data.secret);
      toast('Secret copied.');
    } catch {
      toast('Copy the text by hand.', true);
    }
  });
}

function renderTypes() {
  const wrap = $('#types-list');
  if (!wrap) return;
  wrap.innerHTML = state.types.length
    ? state.types
        .map(
          (t) => `<div class="type-chip"><span>${esc(t.name)}</span><span class="muted">${esc(t.sizes.join(' '))}${
            t.exchangeable ? '' : ' · no exchange'
          }</span></div>`
        )
        .join('')
    : '<p class="empty-tip">No item type yet.</p>';
}

async function changePassword(name, id) {
  const values = await openAsk({
    title: 'Change password',
    html: `<p class="muted small">${esc(name || '')}</p>
      <label>Current password <input data-field="current_password" type="password" autocomplete="current-password" /></label>
      <label>New password <input data-field="password" type="password" autocomplete="new-password" /></label>`,
    okText: 'Save password',
    validate: (v) => (String(v.password || '').trim().length < 4 ? 'The new password needs 4 or more characters.' : ''),
  });
  if (!values) return;
  try {
    await api('/users/me/password', {
      body: { current_password: values.current_password, password: values.password },
    });
    $('#users-msg').textContent = 'Password changed.';
    toast('Password changed.');
  } catch (err) {
    $('#users-msg').textContent = err.message;
  }
}

function showAdminTab(tab) {
  state.adminTab = tab;
  $$('#admin-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.adm === tab));
  ['shop', 'users', 'codes', 'types', 'backups'].forEach((key) =>
    $('#tab-adm-' + key)?.classList.toggle('hidden', key !== tab)
  );
  if (tab === 'backups') return loadBackups();
  loadAdmin();
}

/* -------------------------------- backups -------------------------------- */

function backupTime(iso) {
  return String(iso || '').replace('T', ' ').slice(0, 19);
}

function fileSize(bytes) {
  const kb = Number(bytes || 0) / 1024;
  return kb < 1024 ? kb.toFixed(0) + ' KB' : (kb / 1024).toFixed(1) + ' MB';
}

async function loadBackups() {
  const tbody = $('#backup-table');
  if (!tbody) return;
  try {
    const d = await api('/backups');
    $('#backup-dir').textContent = d.dir;
    $('#backup-last').textContent = d.last_at ? backupTime(d.last_at) + ' (' + d.last_reason + ')' : 'None yet';
    tbody.innerHTML = d.files.length
      ? d.files
          .map(
            (f) => `<tr>
        <td class="mono">${esc(f.file)}</td>
        <td class="muted small">${esc(backupTime(f.at))}</td>
        <td class="num">${esc(fileSize(f.bytes))}</td>
        <td class="num"><button class="ghost backup-restore" data-file="${esc(f.file)}">Restore</button></td>
      </tr>`
          )
          .join('')
      : '<tr><td colspan="4" class="muted">No backup yet.</td></tr>';
    $$('.backup-restore').forEach((b) =>
      b.addEventListener('click', async () => {
        const go = await openAsk({
          title: 'Restore this backup?',
          html: `<p>Every record comes back from the copy of ${esc(backupTime(
            d.files.find((f) => f.file === b.dataset.file)?.at
          ))}.</p><p>The current data is copied first, so it is not lost.</p>`,
          okText: 'Restore',
        });
        if (!go) return;
        $('#backup-msg').textContent = 'Restoring…';
        try {
          await api('/backups/restore', { body: { file: b.dataset.file } });
          location.reload();
        } catch (err) {
          $('#backup-msg').textContent = err.message;
        }
      })
    );
  } catch (err) {
    $('#backup-msg').textContent = err.message;
  }
}

$('#backup-run')?.addEventListener('click', async () => {
  const msg = $('#backup-msg');
  msg.textContent = 'Saving…';
  try {
    const res = await api('/backups/run', { body: {} });
    msg.textContent = 'Backup saved: ' + res.backup.file;
    loadBackups();
  } catch (err) {
    msg.textContent = err.message;
  }
});

$$('#admin-tabs .tab').forEach((b) => b.addEventListener('click', () => showAdminTab(b.dataset.adm)));

$('#settings-edit')?.addEventListener('click', () => {
  setSettingsLock(false);
  $('#settings-msg').textContent = 'Edit the values, then press Save.';
});
$('#settings-cancel')?.addEventListener('click', async () => {
  const settings = await api('/settings').catch(() => state.settings);
  fillSettingsForm(settings);
  setSettingsLock(true);
  $('#settings-msg').textContent = '';
});
$('#settings-save')?.addEventListener('click', async () => {
  const form = $('#settings-form');
  const body = {};
  SETTING_FIELDS.forEach((key) => {
    if (form.elements[key]) body[key] = form.elements[key].value;
  });
  try {
    const res = await api('/settings', { method: 'PATCH', body });
    state.settings = res.settings;
    fillSettingsForm(res.settings);
    setSettingsLock(true);
    $('#settings-msg').textContent = 'Settings saved.';
    toast('Settings saved.');
  } catch (err) {
    $('#settings-msg').textContent = err.message;
  }
});

$('#cipher-eye')?.addEventListener('click', () => {
  const input = $('#cipher-input');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('#cipher-eye').textContent = show ? 'Hide' : 'View';
});

$('#my-password')?.addEventListener('click', () => changePassword(state.me?.name, state.me?.id));

$('#user-new')?.addEventListener('click', async () => {
  const values = await openAsk({
    title: 'Add user',
    html: `<div class="grid2">
        <label>Username (the login) * <input data-field="username" /></label>
        <label>Name * <input data-field="name" /></label>
      </div>
      <label>Role <select data-field="role">
        <option value="cashier">Cashier</option>
        <option value="manager">Manager</option>
        <option value="admin">Owner (admin)</option>
      </select></label>
      <label>First password * <input data-field="password" type="password" /></label>
      <p class="muted small">A cashier uses an owner or manager code to approve a return.</p>`,
    okText: 'Add user',
    validate: (v) => {
      if (!String(v.username || '').trim()) return 'A username is needed.';
      if (!String(v.name || '').trim()) return 'A name is needed.';
      if (String(v.password || '').trim().length < 4) return 'The password needs 4 or more characters.';
      return '';
    },
  });
  if (!values) return;
  try {
    await api('/users', { body: values });
    await loadAdmin();
    toast('User added.');
  } catch (err) {
    $('#users-msg').textContent = err.message;
  }
});

$('#totp-show')?.addEventListener('click', async () => {
  try {
    const data = await api('/users/me/totp');
    showTotpSetup(data, state.me?.name);
    if (state.me?.role === 'admin') {
      $('#totp-msg').textContent = 'As the owner you do not need a code. Shows for a manager.';
    }
  } catch (err) {
    $('#totp-msg').textContent = err.message;
  }
});

$('#type-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  try {
    await api('/item-types', {
      body: {
        name: data.get('name'),
        sizes: String(data.get('sizes')).split(','),
        exchangeable: data.get('exchangeable') === 'on',
      },
    });
    const { item_types } = await api('/bootstrap');
    state.types = item_types;
    renderTypes();
    e.target.reset();
    $('#type-msg').textContent = 'Item type added.';
  } catch (err) {
    $('#type-msg').textContent = err.message;
  }
});

/* ------------------------------- platform -------------------------------- */

async function loadTenants() {
  try {
    if (!state.platformApps.length) {
      state.platformApps = await platformApi('/apps').catch(() => []);
    }
    state.tenants = await platformApi('/tenants');
    state.shopUsers = await platformApi('/shop-users').catch(() => []);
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
    ${isNew ? '' : tenantUsersHtml()}
    ${isNew ? '' : tenantFieldsHtml(t)}`;
}

// The super admin has full control over the shop users on this PC.
function tenantUsersHtml() {
  const users = state.shopUsers || [];
  return `
    <div class="panel detail-panel">
      <h3>Shop users</h3>
      <p class="muted small">The super admin can set a new password for any shop user.</p>
      <div class="pick-list">
        ${
          users.length
            ? users
                .map(
                  (u) => `<div class="pick-row"><span class="meta grow"><strong>${esc(u.name)}</strong>
              <span class="muted small">${esc(u.username)} · ${esc(u.role)}${u.active ? '' : ' · turned off'}</span></span>
              <button class="ghost shop-pass" data-id="${esc(u.id)}" data-name="${esc(u.name)}">New password</button></div>`
                )
                .join('')
            : '<p class="empty-tip">No shop user yet.</p>'
        }
      </div>
      <p id="shop-pass-msg" class="msg"></p>
    </div>`;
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
  $$('.shop-pass').forEach((b) =>
    b.addEventListener('click', async () => {
      const values = await openAsk({
        title: 'New password',
        html: `<p class="muted small">${esc(b.dataset.name)}</p><label>New password <input data-field="password" type="password" /></label>`,
        okText: 'Save password',
        validate: (v) => (String(v.password || '').trim().length < 4 ? 'The password needs 4 or more characters.' : ''),
      });
      if (!values) return;
      try {
        await platformApi('/shop-users/' + b.dataset.id + '/password', { body: { password: values.password } });
        $('#shop-pass-msg').textContent = 'Password changed for ' + b.dataset.name + '.';
        toast('Password changed.');
      } catch (err) {
        $('#shop-pass-msg').textContent = err.message;
      }
    })
  );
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

/* ------------------------------ data control ------------------------------ */

function showPlatTab(tab) {
  $$('#plat-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('#plat-tenants')?.classList.toggle('hidden', tab !== 'tenants');
  $('#plat-data')?.classList.toggle('hidden', tab !== 'data');
  if (tab === 'data') loadDataPanel();
}

$$('#plat-tabs .tab').forEach((b) => b.addEventListener('click', () => showPlatTab(b.dataset.tab)));

function dataCountsHtml(c) {
  const rows = [
    ['Bills (all)', c.bills],
    ['Open bills', c.open_bills],
    ['Sales closed', c.sales],
    ['Returns and exchanges closed', c.returns],
    ['Vouchers', c.vouchers],
    ['Loyalty credits', c.loyalty],
    ['Stocks (shipments)', c.stocks],
    ['Items', c.products],
    ['Item codes', c.skus],
    ['Pieces in stock', c.pieces],
    ['Shop users', c.users],
    ['Item types', c.item_types],
    ['Used approval codes', c.approvals],
    ['Audit log rows', c.audit],
  ];
  return rows
    .map(([label, value]) => `<div class="data-cell"><span class="muted small">${esc(label)}</span><strong>${esc(String(value ?? 0))}</strong></div>`)
    .join('');
}

async function loadDataPanel() {
  const el = $('#plat-data');
  if (!el) return;
  el.innerHTML = '<div class="panel"><p class="muted small">Reading the data…</p></div>';
  let d;
  try {
    d = await platformApi('/data');
  } catch (err) {
    el.innerHTML = `<div class="panel"><p class="msg error">${esc(err.message)}</p></div>`;
    return;
  }
  const billRows = d.bills.length
    ? d.bills
        .map(
          (b) => `<tr>
        <td class="mono">${esc(b.number || '(open)')}</td>
        <td>${esc(b.kind === 'return' ? 'Return / exchange' : 'Sale')}</td>
        <td>${esc(b.status)}</td>
        <td class="num">${money(b.total)}</td>
        <td class="muted small">${esc((b.closed_at || b.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td class="num"><button class="ghost danger-text data-del-bill" data-id="${esc(b.id)}" data-number="${esc(b.number || 'open bill')}">Delete</button></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="6" class="muted">No bills.</td></tr>';
  const stockRows = d.stocks.length
    ? d.stocks
        .map(
          (s) => `<tr>
        <td class="mono">${esc(s.number)}</td>
        <td class="num">${esc(String(s.items))} item(s)</td>
        <td class="num">${esc(String(s.pieces))} piece(s)</td>
        <td class="muted small">${esc((s.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td class="num"><button class="ghost danger-text data-del-stock" data-id="${esc(s.id)}" data-number="${esc(s.number)}">Delete</button></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="muted">No stocks.</td></tr>';
  el.innerHTML = `
    <div class="panel">
      <div class="row between"><h2>What is on this PC</h2><button id="data-refresh" class="ghost">Refresh</button></div>
      <div class="data-grid">${dataCountsHtml(d.counts)}</div>
      <p class="muted small">Deleting cannot be undone. Make a backup first in Shop settings → Backups.</p>
    </div>
    <div class="panel">
      <h2>Delete one record</h2>
      <p class="muted small">A deleted bill also removes its stock moves, payments and any voucher it made.</p>
      <h3>Bills</h3>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Number</th><th>Kind</th><th>Status</th><th class="num">Total</th><th>Date</th><th></th></tr></thead>
        <tbody>${billRows}</tbody>
      </table></div>
      <h3>Stocks (shipments)</h3>
      <p class="muted small">A stock with items on a bill cannot be deleted. Delete the bills first.</p>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Number</th><th class="num">Items</th><th class="num">Pieces</th><th>Date</th><th></th></tr></thead>
        <tbody>${stockRows}</tbody>
      </table></div>
    </div>
    <div class="panel">
      <h2>Clear data</h2>
      <p class="muted small">Use this to start again with no test data. Login users, item types and the business settings stay.</p>
      <div class="row wrap">
        <label class="check"><input type="checkbox" id="data-sales" checked /> Bills, returns, vouchers and loyalty credits</label>
        <label class="check"><input type="checkbox" id="data-stock" checked /> Stocks, items and item codes</label>
        <label class="check"><input type="checkbox" id="data-audit" /> Audit log</label>
        <label class="check"><input type="checkbox" id="data-approvals" /> Used approval codes</label>
      </div>
      <label>Type DELETE to confirm <input id="data-confirm" autocomplete="off" placeholder="DELETE" /></label>
      <div class="row">
        <button id="data-clear" class="primary danger">Clear the selected data</button>
      </div>
      <p id="data-msg" class="msg"></p>
    </div>`;
  $('#data-refresh')?.addEventListener('click', loadDataPanel);
  $$('.data-del-bill').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'Delete bill ' + b.dataset.number + '?',
        html: '<p>Its lines, payments and stock moves go too. This cannot be undone.</p>',
        okText: 'Delete bill',
      });
      if (!go) return;
      try {
        await platformApi('/data/bills/' + b.dataset.id, { method: 'DELETE' });
        toast('Bill deleted.');
        loadDataPanel();
      } catch (err) {
        toast(err.message, true);
      }
    })
  );
  $$('.data-del-stock').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'Delete stock ' + b.dataset.number + '?',
        html: '<p>Its items, item codes and stock moves go too. This cannot be undone.</p>',
        okText: 'Delete stock',
      });
      if (!go) return;
      try {
        await platformApi('/data/stocks/' + b.dataset.id, { method: 'DELETE' });
        toast('Stock deleted.');
        loadDataPanel();
      } catch (err) {
        toast(err.message, true);
      }
    })
  );
  $('#data-clear')?.addEventListener('click', async () => {
    const msg = $('#data-msg');
    const scopes = ['sales', 'stock', 'audit', 'approvals'].filter((k) => $('#data-' + k)?.checked);
    if (!scopes.length) {
      msg.textContent = 'Choose at least one group.';
      return;
    }
    if (String($('#data-confirm')?.value || '').trim().toUpperCase() !== 'DELETE') {
      msg.textContent = 'Type DELETE in the box to confirm.';
      return;
    }
    const go = await openAsk({
      title: 'Clear the selected data?',
      html: `<p>This deletes ${esc(scopes.join(', '))}. It cannot be undone.</p>`,
      okText: 'Clear the data',
    });
    if (!go) return;
    try {
      await platformApi('/data/reset', { body: { scopes, confirm: 'DELETE' } });
      toast('Data cleared.');
      loadDataPanel();
    } catch (err) {
      msg.textContent = err.message;
    }
  });
}

$('#tenant-new')?.addEventListener('click', () => {
  state.editTenant = { name: '', code: '', contact_name: '', contact_email: '', contact_phone: '', notes: '', settings: {}, apps: ['inventory'], fields: [] };
  renderPlatformDetail();
  $('#tenant-form')?.elements.name.focus();
});

/* --------------------------------- start --------------------------------- */

initLabelControls();
boot();
