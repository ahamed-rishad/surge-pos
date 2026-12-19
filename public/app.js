/* Shop Suite front end: one rail, an edit column and a result column. */
import { barcodeSvg } from './code39.js';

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
  stockHideZero: false,
  dupBill: null,
  dcData: null,
  custList: [],
  viewStock: null,
  stocks: [],
  shipItems: [],
  labelCart: [],
  bulkSelected: new Set(),
  bulkRows: [],
  importRows: [],
  customReport: null,
  settingsLocked: true,
  platformTenant: null,
  platformTab: 'overview',
  platformRoles: [],
  platformPermissions: [],
  tenantRoles: [],
  tenantSearch: '',
  typeSearch: '',
  totpOpen: false,
  shopUsers: [],
  labelLayouts: [],
  labelActive: 'default',
  labelDraft: null,
  rdFocus: null,
  dataTenantId: '',
  editStock: null,
  loginCreds: null,
  stkFilter: { q: '', type: '', mode: 'all' },
  tabLayoutDraft: null,
  layaways: [],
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

// The super admin sets permissions for each role. The login carries the list.
function can(permission) {
  const list = state.me?.permissions || [];
  return list.includes('*') || list.includes(permission);
}

function toast(text, bad = false) {
  const el = $('#toast');
  el.textContent = text;
  el.className = 'toast' + (bad ? ' bad' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), bad ? 5000 : 2500);
}

// Each browser is one till. The till code heads the bill numbers it makes.
function currentTill() {
  try {
    const t = String(localStorage.getItem('surge_till') || 'A')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 3);
    return t || 'A';
  } catch {
    return 'A';
  }
}

async function apiRaw(path, options = {}) {
  const res = await fetch('/api' + path, {
    method: options.method || (options.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', 'x-till': currentTill() },
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed (' + res.status + ')');
    err.status = res.status;
    err.code = data.code || '';
    err.date = data.date || '';
    throw err;
  }
  return data;
}

// The owner opens the day without a code. A manager uses their own code.
// A cashier needs the code of the owner or a manager.
async function askDayOpen(day, reason) {
  const bypass = can('approvals.bypass');
  const date = day || new Date().toISOString().slice(0, 10);
  const res = await openAsk({
    title: 'The till is closed',
    html: `<p>${esc(reason || 'The till is closed for ' + date + '. Open the day again to keep selling.')}</p>
      <p class="muted small">${
        bypass
          ? 'Your role opens the day without a code.'
          : 'Enter an approval code from the owner or a manager. A manager can use their own code.'
      }</p>${
        bypass
          ? ''
          : '<label>Approval code<input data-field="approval" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="6-digit code" /></label>'
      }`,
    okText: 'Open the day',
    validate: (v) => (!bypass && !String(v.approval || '').trim() ? 'The approval code is needed.' : ''),
  });
  if (!res) return false;
  try {
    await apiRaw('/reports/day-open', { body: { date, approval: String(res.approval || '').trim() } });
    toast('The day is open.');
    if (state.view === 'reports' && state.reportTab === 'dayclose') loadDayClose();
    return true;
  } catch (err) {
    toast(err.message, true);
    return false;
  }
}

// A closed till asks to open the day, then repeats the request once.
async function api(path, options = {}) {
  try {
    return await apiRaw(path, options);
  } catch (err) {
    if (err.code !== 'day_closed' || options._dayRetry) throw err;
    const opened = await askDayOpen(err.date, err.message);
    if (!opened) throw err;
    return api(path, { ...options, _dayRetry: true });
  }
}

// Light or dark theme, kept for this browser only.
function applyTheme(dark) {
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  try {
    localStorage.setItem('theme', dark ? 'dark' : 'light');
  } catch {}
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

// Each app tab bar can be arranged by the owner in Shop settings > Tab layout.
const TAB_ORDER_META = {
  pos: {
    bar: '#pos-tabs',
    attr: 'data-tab',
    group: 'Sell screen',
    labels: { sell: 'Sell', returns: 'Returns', exchanges: 'Exchanges', held: 'Held bills', duplicate: 'Duplicate bill' },
  },
  inventory: {
    bar: '#inv-tabs',
    attr: 'data-inv',
    group: 'Inventory',
    labels: { products: 'Products', stocks: 'Stocks', add: 'Add stock', import: 'Import stock', export: 'Export labels', stocktake: 'Stocktake' },
  },
  labels: {
    bar: '#label-tabs',
    attr: 'data-lbl',
    group: 'Labels',
    labels: { custom: 'Custom labels', bulk: 'Bulk labels', import: 'Import labels' },
  },
  reports: {
    bar: '#report-tabs',
    attr: 'data-rep',
    group: 'Reports',
    labels: { overview: 'Overview', custom: 'Custom reports', audit: 'Audit logs', dayclose: 'Day close', customers: 'Customers', stockwatch: 'Stock watch' },
  },
  admin: {
    bar: '#admin-tabs',
    attr: 'data-adm',
    group: 'Shop settings',
    labels: { shop: 'Shop info', users: 'Users', codes: 'Approval codes', types: 'Item types', backups: 'Backups', tills: 'Tills', layout: 'Tab layout' },
  },
};
const TAB_ORDER_DEFAULTS = Object.fromEntries(
  Object.entries(TAB_ORDER_META).map(([key, def]) => [key, Object.keys(def.labels)])
);

function savedTabOrder() {
  try {
    const raw = JSON.parse(state.settings?.tab_order || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

// Put the tab buttons in the owner's order. Hidden or missing tabs stay at the end.
function applyTabOrder() {
  const saved = savedTabOrder();
  for (const [group, def] of Object.entries(TAB_ORDER_META)) {
    const bar = $(def.bar);
    if (!bar) continue;
    const order = Array.isArray(saved[group]) && saved[group].length ? saved[group] : TAB_ORDER_DEFAULTS[group];
    const buttons = new Map();
    bar.querySelectorAll('.tab').forEach((b) => buttons.set(b.getAttribute(def.attr), b));
    for (const key of order) {
      const btn = buttons.get(key);
      if (btn) {
        bar.appendChild(btn);
        buttons.delete(key);
      }
    }
    for (const btn of buttons.values()) bar.appendChild(btn);
  }
}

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
  const form = $('#force-password-form');
  form.reset();
  const creds = state.loginCreds || {};
  if (form.elements.username) form.elements.username.value = creds.username || state.me.username || '';
  if (form.elements.current_password) form.elements.current_password.value = creds.pin || '';
  dlg.oncancel = (e) => e.preventDefault();
  if (!dlg.open) dlg.showModal();
  setTimeout(() => form.elements.password?.focus(), 30);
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
  const body = { username: data.get('username'), current_password: data.get('current_password'), password };
  try {
    if (state.scope === 'platform') await platformApi('/me/password', { body });
    else await api('/users/me/password', { body });
    state.me.must_change_password = false;
    state.loginCreds = null;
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
    $('#login-error').textContent = 'Your account has been suspended. Please contact your service provider (Surge).';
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
  applyPermissionUi();
  buildRail();
  applyTabOrder();

  $('#report-date').value = new Date().toISOString().slice(0, 10);
  $('#bill-discount').value = state.settings.default_discount || '';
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
  state.editTenant = null;
  state.platformTab = 'overview';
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
  platformApi('/me')
    .then((me) => {
      state.platformTenant = me.tenant || null;
    })
    .catch(() => {})
    .finally(() => {
      if (state.platformTab === 'data') renderDataPanel();
    });
}

function availableViews() {
  if (state.scope === 'platform') return ['platform'];
  const out = [];
  if (state.apps.includes('pos') && can('sell.use')) out.push('pos');
  if (state.apps.includes('inventory') && can('inventory.view')) out.push('inventory');
  if (state.apps.includes('labels') && can('labels.use')) out.push('labels');
  if (state.apps.includes('pos') && can('reports.view')) out.push('reports');
  if (can('settings.manage')) out.push('admin');
  return out;
}

function editBtnHtml(text) {
  return `<span class="btn-ico">${LABEL_ICON_EDIT}</span><span class="btn-label">${esc(text || 'Edit')}</span>`;
}

// Hide every control the role cannot use. The server refuses these calls too.
function applyPermissionUi() {
  const show = (sel, yes) => $$(sel).forEach((el) => el.classList.toggle('hidden', !yes));
  show('#inv-tabs [data-inv="add"], #inv-tabs [data-inv="import"]', can('inventory.add'));
  show('#inv-tabs [data-inv="export"]', can('labels.manage'));
  show('#admin-tabs [data-adm="backups"]', can('backups.manage'));
  show('#admin-tabs [data-adm="layout"]', state.me?.role === 'admin' && can('settings.manage'));
  show('#lbl-new-item', can('inventory.add'));
  show('#totp-show', can('approvals.give') || can('approvals.bypass'));
  show('#report-tabs [data-rep="dayclose"]', !!state.tenant?.features?.day_close);
  document.body.classList.toggle('icon-buttons', !!state.tenant?.features?.icon_buttons);
  const layoutSection = $('#label-layout-section');
  if (layoutSection) layoutSection.classList.toggle('hidden', !can('labels.manage'));
  const note = $('#label-paper-only-note');
  if (note) note.classList.toggle('hidden', can('labels.manage'));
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
  document.body.classList.toggle('no-detail', key === 'admin' || key === 'reports' || key === 'platform');
  if (key === 'pos') {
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
    showPlatTab(state.platformTab || 'overview');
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
    state.loginCreds = { username: String(username || '').trim(), pin: String(pin || '') };
    e.target.reset();
    return boot();
  } catch (err) {
    if (err.status === 403) {
      $('#login-error').textContent = err.message;
      return;
    }
    try {
      await platformApi('/login', { body: { username, pin } });
      state.loginCreds = { username: String(username || '').trim(), pin: String(pin || '') };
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
  $('#account-form').classList.remove('hidden');
  $('#account-form').elements.name.value = state.me?.name || '';
  $('#account-form').elements.username.value = state.me?.username || '';
  $('#profile-role').textContent = platform ? 'Platform owner' : state.me?.role_name || state.me?.role || '';
  $('#account-msg').textContent = '';
  $('#password-msg').textContent = '';
  $('#password-form').reset();
  const themeToggle = $('#theme-toggle');
  if (themeToggle) themeToggle.checked = document.documentElement.dataset.theme === 'dark';
  dialog.showModal();
});

$('#theme-toggle')?.addEventListener('change', (e) => applyTheme(e.target.checked));

$('#account-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = new FormData(e.target);
  const body = { name: data.get('name'), username: data.get('username') };
  try {
    const res =
      state.scope === 'platform'
        ? await platformApi('/me/account', { body })
        : await api('/users/me/account', { body });
    if (res?.user) state.me = res.user;
    $('#account-msg').textContent = 'Saved.';
    $('#profile-role').textContent = state.scope === 'platform' ? 'Platform owner' : state.me?.role_name || state.me?.role || '';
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

// Clicking outside any pop-up closes it. The forced password pop-up stays open.
$$('dialog').forEach((dlg) => {
  dlg.addEventListener('click', (e) => {
    if (dlg.id === 'force-password-dialog') return;
    const r = dlg.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) dlg.close();
  });
});

// Small "i" tips open a readable popover on hover or press. Works for tips added later.
let tipPinned = null;
function ensureTipPop() {
  let pop = $('#tip-pop');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'tip-pop';
    pop.className = 'tip-pop hidden';
    document.body.appendChild(pop);
  }
  return pop;
}
function showTip(el) {
  const text = el.dataset.tip || el.getAttribute('title') || '';
  if (!text) return;
  el.dataset.tip = text;
  el.removeAttribute('title');
  const pop = ensureTipPop();
  pop.textContent = text;
  // A pop-up sits in the top layer. Put the tip inside the open pop-up so it shows in front.
  const host = el.closest('dialog[open]') || document.body;
  if (pop.parentElement !== host) host.appendChild(pop);
  pop.classList.remove('hidden');
  const r = el.getBoundingClientRect();
  const pr = pop.getBoundingClientRect();
  let left = r.left + r.width / 2 - pr.width / 2;
  left = Math.max(8, Math.min(window.innerWidth - pr.width - 8, left));
  let top = r.bottom + 8;
  if (top + pr.height > window.innerHeight - 8) top = Math.max(8, r.top - pr.height - 8);
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}
function hideTip() {
  const pop = $('#tip-pop');
  if (pop) pop.classList.add('hidden');
}
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest ? e.target.closest('.tip') : null;
  if (t && !tipPinned) showTip(t);
});
document.addEventListener('mouseout', (e) => {
  const t = e.target.closest ? e.target.closest('.tip') : null;
  if (t && !tipPinned) hideTip();
});
document.addEventListener('click', (e) => {
  const t = e.target.closest ? e.target.closest('.tip') : null;
  if (t) {
    e.preventDefault();
    if (tipPinned === t) {
      tipPinned = null;
      hideTip();
    } else {
      tipPinned = t;
      showTip(t);
    }
    return;
  }
  if (tipPinned) {
    tipPinned = null;
    hideTip();
  }
});
window.addEventListener('scroll', () => {
  if (!tipPinned) hideTip();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && tipPinned) {
    tipPinned = null;
    hideTip();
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
    let done = false;
    const read = () => {
      const out = {};
      $$('#ask-body [data-field]').forEach((el) => {
        if (el.type === 'radio') {
          if (el.checked) out[el.dataset.field] = el.value;
          return;
        }
        out[el.dataset.field] = el.type === 'checkbox' ? el.checked : el.value;
      });
      return out;
    };
    const finish = (value) => {
      if (done) return;
      done = true;
      $('#ask-ok').removeEventListener('click', onOk);
      $('#ask-cancel').removeEventListener('click', onCancel);
      dlg.removeEventListener('cancel', onEsc);
      dlg.removeEventListener('close', onClose);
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
    const onClose = () => finish(null);
    const onEsc = (e) => {
      e.preventDefault();
      finish(null);
    };
    $('#ask-ok').addEventListener('click', onOk);
    $('#ask-cancel').addEventListener('click', onCancel);
    dlg.addEventListener('cancel', onEsc);
    dlg.addEventListener('close', onClose);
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
    if ($('#bill-customer')) $('#bill-customer').textContent = '';
    $('#bill-customer-btn').textContent = 'Customer';
    $('#pos-sub').textContent = 'Scan an item to start a bill.';
    paintTotals();
    return;
  }
  $('#bill-label').textContent = bill.label || 'Current bill';
  $('#bill-kind').textContent = 'Sale';
  const cust = bill.customer;
  if ($('#bill-customer')) $('#bill-customer').textContent = cust ? 'Customer: ' + [cust.name, cust.phone].filter(Boolean).join(' · ') : '';
  $('#bill-customer-btn').textContent = cust ? 'Change customer' : 'Customer';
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
  try {
    const bill = await ensureBill();
    const data = await api('/bills/' + bill.id + '/scan', { body: { code: value.toUpperCase(), qty: 1 } });
    state.bill = data.bill;
    if ($('#scan')) $('#scan').value = '';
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
    const bill = currentPosBill();
    if (bill?.kind === 'return') {
      const x = state.exchangeOverride || { enabled: false, reason: '', approval: '' };
      info.innerHTML = `<div class="pay-line ok"><span>Voucher for the difference</span><strong>${plain(-total)}</strong></div>
        <div class="muted small">No cash leaves the till. A new credit voucher for ${money(-total)} is issued when the exchange closes.</div>
        <label class="check" style="margin-top:6px"><input type="checkbox" id="refund-cash-toggle" ${x.enabled ? 'checked' : ''} /> Cash refund with manager override</label>
        ${
          x.enabled
            ? `<div class="grid2" style="margin-top:6px">
                <label>Reason code<input id="refund-reason" value="${esc(x.reason || '')}" placeholder="Why cash is paid out" autocomplete="off" /></label>
                ${
                  can('approvals.bypass')
                    ? '<p class="muted small align-end">Your role approves without a code.</p>'
                    : `<label>Approval code<input id="refund-approval" value="${esc(x.approval || '')}" inputmode="numeric" maxlength="6" placeholder="6-digit code" autocomplete="off" /></label>`
                }
              </div>
              <div class="muted small">The voucher-paid part of the original bill goes back as voucher credit, not cash.</div>`
            : ''
        }`;
      $('#refund-cash-toggle')?.addEventListener('change', (e) => {
        state.exchangeOverride = { ...(state.exchangeOverride || {}), enabled: e.target.checked };
        paintPayment();
      });
      $('#refund-reason')?.addEventListener('input', (e) => {
        state.exchangeOverride = { ...(state.exchangeOverride || {}), reason: e.target.value };
      });
      $('#refund-approval')?.addEventListener('input', (e) => {
        state.exchangeOverride = { ...(state.exchangeOverride || {}), approval: e.target.value };
      });
      return;
    }
    info.innerHTML = `<div class="pay-line ok"><span>Refund due</span><strong>${plain(-total)}</strong></div>
      <div class="muted small">Closing this bill pays this amount back in cash. The owner approves without a code; a manager or cashier needs an approval code.</div>`;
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
  const creditList = $('#bill-credits');
  if (creditList) {
    creditList.innerHTML = bill
      ? (bill.lines || [])
          .filter((l) => l.kind === 'credit')
          .map((l) => `<div class="pay-line"><span>${esc(l.description)}</span><strong>${money(l.selling_price * l.qty)}</strong></div>`)
          .join('')
      : '';
  }
  paintPayment();
}

async function closeBill() {
  const bill = currentPosBill();
  if (!bill) return toast('There is no bill to close.', true);
  if (!(bill.lines || []).length) return toast('The bill has no items.', true);
  let approval = '';
  if (bill.total < 0 && bill.kind !== 'return' && !can('approvals.bypass')) {
    const approvalAsk = await openAsk({
      title: 'Refund approval',
      html: `<p>This bill is below zero. Closing it pays <strong>${money(-bill.total)}</strong> cash back to the customer.</p>
        <p class="muted small">Enter an approval code from the owner or a manager. A manager can use their own code.</p>
        <label>Approval code<input data-field="approval" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="6-digit code" /></label>`,
      okText: 'Continue',
      validate: (v) => (String(v.approval || '').trim() ? '' : 'The approval code is needed.'),
    });
    if (!approvalAsk) return;
    approval = String(approvalAsk.approval || '').trim();
  }
  const { total, cash, card, tendered } = paymentAmounts();
  const isExchange = bill.kind === 'return';
  const override = isExchange && total < 0 ? state.exchangeOverride || { enabled: false, reason: '', approval: '' } : null;
  let payments;
  if (total < 0) {
    // The server records the refund or the voucher itself. Both boxes stay empty.
    if (cash || card) return toast('This bill gives money back. Leave both payment boxes empty.', true);
    if (isExchange && override?.enabled) {
      if (!String(override.reason || '').trim()) return toast('Type a reason code for the cash refund.', true);
      if (!can('approvals.bypass') && !String(override.approval || '').trim()) return toast('Type an approval code for the cash refund.', true);
      approval = String(override.approval || '').trim();
    }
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
  const refundCash = isExchange && total < 0 && override?.enabled;
  const summary = `<div class="totals">
    <div><span class="muted">Payable</span><strong>${money(total)}</strong></div>
    ${rows}
    <div class="grand"><span>${
      total < 0 ? (isExchange ? (refundCash ? 'Cash refund with override' : 'Voucher for the difference') : 'Refund due') : 'Change due'
    }</span><strong>${money(Math.abs(total < 0 ? total : change))}</strong></div>
  </div>`;
  let note = '';
  if (total < 0) {
    if (isExchange) {
      note = refundCash
        ? `<p class="muted small">Cash refund override. Reason: ${esc(String(override.reason || '').trim())}. The voucher-paid part of the original bill goes back as voucher credit.</p>`
        : `<p class="muted small">No cash leaves the till. A new single-use voucher for the difference is issued and prints with the receipt.</p>`;
    } else {
      note = '<p class="muted small">Closing pays the refund in cash and records it on the day report.</p>';
    }
  }
  const go = await openAsk({
    title:
      total < 0
        ? isExchange
          ? 'Complete this exchange?'
          : 'Refund and close this bill?'
        : isExchange
          ? 'Complete this exchange?'
          : 'Take payment',
    html: summary + note,
    okText:
      total < 0
        ? isExchange
          ? 'Complete'
          : 'Refund and close'
        : isExchange
          ? 'Complete'
          : 'Close bill',
  });
  if (!go) return;
  try {
    const reqBody = { payments, approval };
    if (refundCash) {
      reqBody.refund_cash = true;
      reqBody.reason = String(override.reason || '').trim();
    }
    const data = await api('/bills/' + bill.id + '/close', { body: reqBody });
    const wasExchange = bill.kind === 'return';
    if (wasExchange) {
      state.exchangeBill = null;
      state.exchangeOriginal = null;
      state.exchangeOverride = { enabled: false, reason: '', approval: '' };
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
    const changeVoucherLine = data.change_voucher
      ? `<div class="pay-line ok"><span>New voucher for the rest</span><strong class="mono">${esc(data.change_voucher.code)} · ${money(data.change_voucher.amount)}</strong></div>`
      : '';
    // A receipt printer sends the receipt at once. Otherwise the browser print window opens.
    let directPrinted = false;
    let printerNote = '';
    if (String(state.settings.printer_name || '').trim()) {
      try {
        await api('/print/bill/' + data.bill.id, { body: { duplicate: false } });
        directPrinted = true;
        printerNote = '<p class="muted small">Receipt sent to the printer.</p>';
      } catch (err) {
        toast('Printer: ' + err.message, true);
      }
    }
    showResult({
      title: wasExchange ? 'Exchange complete' : 'Bill closed',
      html: `<div class="totals">
          <div><span class="muted">Bill</span><strong>${esc(data.bill.number)}</strong></div>
          <div><span class="muted">Payable</span><strong>${money(data.bill.total)}</strong></div>
          ${changeLine}${refundLine}
        </div>${changeVoucherLine}${loyaltyLine}${printerNote}`,
      printUrl: directPrinted ? '' : '/receipt.html?id=' + encodeURIComponent(data.bill.id) + '&print=1',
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
            <p class="muted small">A voucher is single use, can be stacked with other vouchers, and has no expiry.</p>`
          : '<p class="empty-tip">Find a bill in the Returns tab.</p>'
      }
    </div>`;
}

function posDetailHtml() {
  if (state.posTab === 'returns') return returnDetailHtml();
  if (state.posTab === 'held') {
    return `<div class="panel detail-panel"><h3>Held bills</h3><p class="muted small">A held bill keeps its items. Pick Resume to load it back into Sell.</p></div>`;
  }
  if (state.posTab === 'duplicate') {
    return `<div class="panel detail-panel"><h3>Duplicate bill</h3><p class="muted small">Type any bill number to find it. A duplicate copy prints with the DUPLICATE mark. It is not a new sale and stock does not move.</p></div>`;
  }
  const heading = state.posTab === 'exchanges' ? 'Exchange balance' : 'Payment';
  return `
    <div class="panel detail-panel">
      <h3>${heading}</h3>
      <div class="totals">
        <div><span class="muted">Total</span><strong id="t-sub">0.00</strong></div>
        <div><span class="muted">Discount</span><strong id="t-disc">0.00</strong></div>
        <div><span class="muted">Voucher / credit</span><strong id="t-credit">0.00</strong></div>
        <div class="grand"><span>Payable</span><strong id="t-total">0.00</strong></div>
      </div>
      <div class="pay-grid">
        <label>Cash received <input id="pay-cash" data-testid="pay-cash" inputmode="decimal" autocomplete="off" placeholder="0.00" /></label>
        <label>Card <input id="pay-card" data-testid="pay-card" inputmode="decimal" autocomplete="off" placeholder="0.00" /></label>
      </div>
      <div id="pay-info" class="pay-info"></div>
      <div class="row" style="margin:8px 0 2px"><button id="pay-clear" class="ghost" data-testid="pay-clear">Clear payment</button></div>
      <hr />
      <h3>Voucher or loyalty credit</h3>
      <p class="muted small">One loyalty code per bill. Vouchers can be stacked. Apply the loyalty code first, then the vouchers.</p>
      <div class="row">
        <input id="redeem-code" data-testid="redeem-code" placeholder="Voucher or credit code" />
        <button id="redeem-btn" class="ghost" data-testid="redeem-btn">Apply code</button>
      </div>
      <div id="bill-credits" class="small muted"></div>
      <button id="pay-close" class="primary big" data-testid="pay-close" style="margin-top:12px" title="Take payment (F9)">${state.posTab === 'exchanges' ? 'Complete exchange' : 'Take payment'} <span class="kbd-hint">(F9)</span></button>
    </div>`;
}

function renderPosDetail() {
  $('#detail').innerHTML = posDetailHtml();
  if (state.posTab === 'returns') {
    $('#return-voucher')?.addEventListener('click', issueVoucher);
    return;
  }
  if (state.posTab === 'held' || state.posTab === 'duplicate') return;
  $('#pay-close')?.addEventListener('click', closeBill);
  $('#redeem-btn')?.addEventListener('click', redeemCode);
  $('#redeem-code')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      redeemCode();
    }
  });
  $('#pay-clear')?.addEventListener('click', clearPayment);
  ['#pay-cash', '#pay-card'].forEach((sel) => {
    const el = $(sel);
    el?.addEventListener('input', paintPayment);
    el?.addEventListener('change', applyCash);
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
  ['sell', 'returns', 'exchanges', 'held', 'duplicate'].forEach((key) => $('#tab-' + key)?.classList.toggle('hidden', key !== tab));
  renderPosDetail();
  if (tab === 'sell') {
    renderBill();
    setTimeout(() => $('#scan')?.focus(), 0);
  }
  if (tab === 'returns') renderReturnPanel();
  if (tab === 'exchanges') renderExchangePanel();
  if (tab === 'held') refreshHeld();
  if (tab === 'duplicate') renderDuplicatePanel();
  paintTotals();
}

/* ---------------------------- duplicate bill ------------------------------ */

async function openBillForDuplicate(number) {
  const key = String(number || '').trim();
  if (!key) return;
  try {
    state.dupBill = await api('/bills/by-number?number=' + encodeURIComponent(key));
    $('#dup-msg').textContent = '';
    renderDuplicatePanel();
  } catch (err) {
    $('#dup-msg').textContent = err.message;
  }
}

// One list in order of issue by default: bills of every type and vouchers together.
// A type filter shows bills of that type only; vouchers belong to "All types".
async function loadDupList() {
  const listEl = $('#dup-list');
  if (!listEl) return;
  const cfg = listCfg('dup');
  const params = new URLSearchParams({
    q: cfg.q || '',
    type: cfg.type || 'all',
    from: cfg.from || '',
    to: cfg.to || '',
    sort: cfg.sort || 'newest',
    status: 'any',
    vouchers: '1',
  });
  try {
    const data = await api('/bills/search?' + params.toString());
    const bills = data.bills || [];
    const vouchers = data.vouchers || [];
    const sort = cfg.sort || 'newest';
    if (sort === 'number') {
      let html = bills.length ? billListHtml(bills, 'dup') : '';
      if (vouchers.length) html += vouchers.map(dupVoucherRowHtml).join('');
      listEl.innerHTML = html || '<p class="empty-tip">No bills or vouchers for these filters.</p>';
    } else {
      const items = [
        ...bills.map((b) => ({ kind: 'bill', at: b.closed_at || b.created_at || '', row: b })),
        ...vouchers.map((v) => ({ kind: 'voucher', at: v.created_at || '', row: v })),
      ];
      items.sort((a, b) =>
        sort === 'oldest' ? String(a.at).localeCompare(String(b.at)) : String(b.at).localeCompare(String(a.at))
      );
      if (!items.length) {
        listEl.innerHTML = '<p class="empty-tip">No bills or vouchers for these filters.</p>';
        return;
      }
      listEl.innerHTML =
        '<p class="muted small list-note">' +
        items.length +
        ' record(s), in order of issue (' +
        (sort === 'oldest' ? 'oldest first' : 'newest first') +
        ').</p>' +
        items
          .map((it) => (it.kind === 'bill' ? billListHtml([it.row], 'dup') : dupVoucherRowHtml(it.row)))
          .join('');
    }
    listEl.querySelectorAll('.bill-pick').forEach((b) => b.addEventListener('click', () => openBillForDuplicate(b.dataset.number)));
    listEl.querySelectorAll('.dup-voucher-open').forEach((b) => b.addEventListener('click', () => openVoucherCopy(b.dataset.code)));
    listEl.querySelectorAll('.dup-voucher-print').forEach((b) => b.addEventListener('click', () => printVoucherCopy(b.dataset.code)));
  } catch (err) {
    listEl.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
  }
}

function dupVoucherRowHtml(v) {
  return `<div class="pick-row wrap bill-row voucher-row">
    <span class="meta grow"><strong class="mono">${esc(v.code)}</strong> · ${money(v.amount)} <span class="pill">Voucher</span> <span class="pill">${esc(v.status)}</span>${
      v.kind && v.kind !== 'return' ? ' <span class="pill">' + esc(v.kind) + '</span>' : ''
    }<br><span class="muted small">${esc((v.created_at || '').replace('T', ' ').slice(0, 16))}${
      v.source_number ? ' · Bill ' + esc(v.source_number) : ''
    }${v.expires_at ? ' · Use by ' + esc(String(v.expires_at).slice(0, 10)) : ''}</span></span>
    <span class="row wrap"><button class="ghost dup-voucher-open" data-code="${esc(v.code)}" type="button">Open copy</button><button class="primary dup-voucher-print" data-code="${esc(v.code)}" type="button">Print copy</button></span>
  </div>`;
}

function renderDuplicatePanel() {
  const host = $('#dup-view');
  if (!host) return;
  const bill = state.dupBill;
  if (!bill) {
    host.innerHTML = `<div class="row between wrap">
        <h2 style="margin:0">Duplicate bill</h2>
        <span class="tip" title="Search bills of every type and vouchers. A duplicate copy prints with the DUPLICATE mark. It is not a new sale and stock does not move.">i</span>
      </div>
      ${billListToolbarHtml('dup')}
      <div id="dup-list" class="pick-list"></div>`;
    bindBillListBar('dup');
    loadDupList();
    return;
  }
  const rows = (bill.lines || [])
    .map(
      (l) => `<tr>
        <td>${esc(l.description)}</td>
        <td class="num">${plain(l.selling_price)}</td>
        <td class="num">${l.qty}</td>
        <td class="num">${plain(l.selling_price * l.qty)}</td>
      </tr>`
    )
    .join('');
  const billType = bill.kind === 'return' ? ((bill.lines || []).some((l) => l.kind === 'sale') ? 'Exchange' : 'Return') : 'Sale';
  host.innerHTML = `
    <button id="dup-back" class="ghost crumb-back" type="button" data-testid="dup-back">← Recent bills</button>
    <div class="row between wrap" style="margin-top:8px">
      <div>
        <h3 style="margin:0">Bill ${esc(bill.number || '')} <span class="pill">${esc(bill.status)}</span> <span class="pill">${esc(billType)}</span></h3>
        <p class="muted small">${esc((bill.closed_at || bill.created_at || '').replace('T', ' ').slice(0, 16))}${bill.cashier ? ' · ' + esc(bill.cashier) : ''}${bill.customer ? ' · ' + esc([bill.customer.name, bill.customer.phone].filter(Boolean).join(' / ')) : ''}${bill.matched_voucher ? ' · Voucher ' + esc(bill.matched_voucher.code) : ''}${bill.parent_number ? ' · Parent bill ' + esc(bill.parent_number) : ''}</p>
      </div>
      <div class="row wrap">
        <button id="dup-browser" class="ghost" type="button">Open in browser</button>
        <button id="dup-print" class="primary" type="button" data-testid="dup-print">Print duplicate</button>
      </div>
    </div>
    <div class="totals" style="max-width:280px;margin:8px 0">
      <div><span class="muted">Total</span><strong>${plain(bill.total)}</strong></div>
    </div>
    <div class="table-wrap"><table class="lines">
      <thead><tr><th>Item</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="4" class="muted">No lines.</td></tr>'}</tbody>
    </table></div>
    ${voucherCopiesHtml(bill)}`;
  $('#dup-back')?.addEventListener('click', () => {
    state.dupBill = null;
    $('#dup-msg').textContent = '';
    renderDuplicatePanel();
  });
  $('#dup-print')?.addEventListener('click', printDuplicate);
  $('#dup-browser')?.addEventListener('click', openDuplicateInBrowser);
  $$('#dup-view .dup-voucher-open').forEach((b) => b.addEventListener('click', () => openVoucherCopy(b.dataset.code)));
  $$('#dup-view .dup-voucher-print').forEach((b) => b.addEventListener('click', () => printVoucherCopy(b.dataset.code)));
}

// A voucher issued by this bill can be printed again. Its code stays single use.
function voucherCopiesHtml(bill) {
  const vouchers = bill.vouchers || [];
  if (!vouchers.length) return '';
  return `<div class="dup-vouchers">
    <h3 style="margin:12px 0 6px">Vouchers from this bill</h3>
    ${vouchers
      .map(
        (v) => `<div class="pick-row wrap">
          <span class="meta grow"><strong class="mono">${esc(v.code)}</strong>
          <span class="muted small">${money(v.amount)} · ${esc(v.status)} · ${esc((v.created_at || '').replace('T', ' ').slice(0, 16))}</span></span>
          <span class="row wrap">
            <button class="ghost dup-voucher-open" type="button" data-code="${esc(v.code)}">Open voucher copy</button>
            <button class="primary dup-voucher-print" type="button" data-code="${esc(v.code)}">Print voucher copy</button>
          </span>
        </div>`
      )
      .join('')}
    <p class="muted small">A second copy is not a new voucher. The code stays single use.</p>
  </div>`;
}

function openVoucherCopy(code) {
  window.open('/receipt.html?code=' + encodeURIComponent(code) + '&copy=1', '_blank', 'width=380,height=680');
}

async function printVoucherCopy(code) {
  if (!String(state.settings.printer_name || '').trim()) {
    openVoucherCopy(code);
    return;
  }
  try {
    await api('/print/voucher/' + encodeURIComponent(code), { body: { duplicate: true } });
    toast('Voucher copy sent to the printer.');
  } catch (err) {
    toast('Printer: ' + err.message, true);
  }
}

function openDuplicateInBrowser() {
  if (!state.dupBill) return;
  window.open('/receipt.html?id=' + encodeURIComponent(state.dupBill.id) + '&copy=1&print=1', '_blank', 'width=380,height=680');
}

async function printDuplicate() {
  const bill = state.dupBill;
  if (!bill) return;
  if (!String(state.settings.printer_name || '').trim()) {
    openDuplicateInBrowser();
    return;
  }
  try {
    await api('/print/bill/' + bill.id, { body: { duplicate: true } });
    toast('Duplicate bill sent to the printer.');
  } catch (err) {
    toast('Printer: ' + err.message, true);
  }
}

async function findDuplicateBill() {
  const number = String($('#dup-view .bill-list-q')?.value || listCfg('dup').q || '').trim();
  if (!number) return toast('Type a bill number, phone or voucher code first.', true);
  try {
    state.dupBill = await api('/bills/by-number?number=' + encodeURIComponent(number));
    $('#dup-msg').textContent = state.dupBill.matched_voucher
      ? 'Voucher ' + state.dupBill.matched_voucher.code + ' belongs to bill ' + (state.dupBill.number || '') + '.'
      : '';
    renderDuplicatePanel();
  } catch (err) {
    $('#dup-msg').textContent = err.message;
  }
}

async function editBillCustomer() {
  let bill;
  try {
    bill = await ensureBill();
  } catch (err) {
    return toast(err.message, true);
  }
  const current = bill.customer || {};
  const res = await openAsk({
    title: 'Customer for this bill',
    html: `<label>Phone<input data-field="phone" inputmode="tel" autocomplete="off" value="${esc(current.phone || '')}" placeholder="e.g. 0771234567" /></label>
      <label>Name<input data-field="name" autocomplete="off" value="${esc(current.name || '')}" placeholder="Optional" /></label>
      <p class="muted small">The phone links this bill to the customer's history. Leave both boxes empty to take the customer off the bill.</p>`,
    okText: 'Save customer',
    validate: (v) => (!String(v.phone || '').trim() && String(v.name || '').trim() ? 'A phone number is needed to save a customer.' : ''),
  });
  if (!res) return;
  try {
    const updated = await api('/bills/' + bill.id + '/customer', { method: 'PATCH', body: { phone: String(res.phone || '').trim(), name: String(res.name || '').trim() } });
    state.bill = updated;
    renderBill();
    toast(updated.customer ? 'Customer saved on this bill.' : 'Customer removed from this bill.');
  } catch (err) {
    toast(err.message, true);
  }
}

/* ------------------------------- credits ---------------------------------- */

function acceptRedeem(data) {
  setBill(data);
  const input = $('#redeem-code');
  if (input) input.value = '';
  renderPosDetail();
  refreshBillViews();
}

async function redeemCode() {
  const code = $('#redeem-code').value.trim();
  if (!code) return;
  let bill;
  try {
    bill = state.posTab === 'exchanges' ? state.exchangeBill : await ensureBill();
  } catch (err) {
    return toast(err.message, true);
  }
  if (!bill) return toast('Find the original bill first.', true);
  try {
    const updated = await api('/bills/' + bill.id + '/redeem', { body: { code } });
    acceptRedeem(updated);
    const line = (updated.lines || []).slice().reverse().find((l) => l.kind === 'credit' && l.description.toUpperCase().includes(code.toUpperCase()));
    if (line && /^Voucher /i.test(line.description) && line.voucher_amount > Math.abs(line.selling_price)) {
      toast('Voucher applied in full. The rest becomes a new voucher when the bill closes.');
    } else {
      toast('Code applied.');
    }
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
          (b) => `<div class="held-item"><span>${esc(b.label || 'Bill')}<br><span class="muted small">${money(b.total)}${b.customer ? ' · ' + esc([b.customer.name, b.customer.phone].filter(Boolean).join(' / ')) : ''}</span></span>
        <button class="ghost" data-id="${b.id}">Resume</button></div>`
        )
        .join('')
    : '<p class="muted small">No held bills.</p>';
  $$('#held-list button').forEach((b) => b.addEventListener('click', () => resumeHeld(b.dataset.id)));
  loadLayaways();
}

async function loadLayaways() {
  const el = $('#layaway-list');
  if (!el) return;
  try {
    const data = await api('/layaways');
    state.layaways = data.layaways || [];
  } catch (err) {
    el.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
    return;
  }
  el.innerHTML = state.layaways.length
    ? state.layaways
        .map(
          (l) => `<div class="pick-row wrap layaway-row" data-id="${esc(l.id)}" data-testid="layaway-row">
        <span class="meta grow"><strong>${esc(l.customer_name || 'Customer')}</strong> <span class="pill">Layaway</span><br>
        <span class="muted small">${esc(l.customer_phone || '')} · ${l.pieces} piece(s) · Total ${money(l.total)} · Deposit ${money(l.layaway_deposit)} · <strong>Balance ${money(l.balance_due)}</strong><br>
        Use by ${esc(String(l.layaway_expires_at || '').slice(0, 10))} · ${esc(String(l.items || '').slice(0, 120))}</span></span>
        <span class="row wrap"><button class="primary layaway-collect" type="button" data-id="${esc(l.id)}" data-testid="layaway-collect">Collect balance</button><button class="ghost layaway-cancel" type="button" data-id="${esc(l.id)}" data-testid="layaway-cancel">Cancel</button></span>
      </div>`
        )
        .join('')
    : '<p class="muted small">No open layaway.</p>';
  $$('#layaway-list .layaway-collect').forEach((b) => b.addEventListener('click', () => collectLayaway(b.dataset.id)));
  $$('#layaway-list .layaway-cancel').forEach((b) => b.addEventListener('click', () => cancelLayaway(b.dataset.id)));
}

async function startLayaway() {
  try {
    const bill = await ensureBill();
    if (!(bill.lines || []).length) return toast('Add items before a layaway.', true);
    if (bill.kind !== 'sale') return toast('Only a sale bill can be a layaway.', true);
    const total = bill.total;
    if (total <= 0) return toast('There is nothing to pay on this bill.', true);
    const cust = bill.customer || {};
    const days = Math.max(1, Number(state.settings.layaway_days) || 14);
    const res = await openAsk({
      title: 'Start a layaway',
      html: `<p class="muted small">Reserve these pieces with a deposit. The customer pays the balance when they collect them.</p>
        <div class="totals"><div class="grand"><span>Bill total</span><strong>${money(total)}</strong></div></div>
        <div class="grid2">
          <label>Deposit received * <input data-field="deposit" inputmode="decimal" placeholder="0.00" autocomplete="off" /></label>
          <label>Payment method <select data-field="method"><option value="cash">Cash</option><option value="card">Card</option></select></label>
        </div>
        <label>Customer phone * <input data-field="phone" inputmode="tel" value="${esc(cust.phone || '')}" placeholder="e.g. 0771234567" autocomplete="off" /></label>
        <label>Customer name <input data-field="name" value="${esc(cust.name || '')}" /></label>
        <p class="muted small">Pieces stay reserved for ${days} day(s). After that the pieces go back to stock and the deposit becomes a voucher.</p>`,
      okText: 'Take deposit',
      validate: (v) => {
        const deposit = moneyToCents(v.deposit);
        if (deposit <= 0) return 'Enter the deposit received.';
        if (deposit >= total) return 'The deposit must be less than the total. Use Take payment to close the bill.';
        if (!String(v.phone || '').trim()) return 'A customer phone is needed for a layaway.';
        return '';
      },
    });
    if (!res) return;
    const deposit = moneyToCents(res.deposit);
    const data = await api('/bills/' + bill.id + '/layaway', {
      body: {
        deposit: Number((deposit / 100).toFixed(2)),
        method: res.method,
        phone: String(res.phone || '').trim(),
        name: String(res.name || '').trim(),
      },
    });
    state.bill = null;
    clearPayment();
    renderBill();
    paintTotals();
    await refreshHeld();
    showResult({
      title: 'Layaway started',
      html: `<div class="totals">
          <div><span class="muted">Total</span><strong>${money(data.total)}</strong></div>
          <div><span class="muted">Deposit paid</span><strong>${money(data.layaway_deposit)}</strong></div>
          <div class="grand"><span>Balance due</span><strong>${money(data.balance_due)}</strong></div>
        </div>
        <p class="muted small">Pieces are reserved. Collect the balance from Held bills by ${esc(String(data.layaway_expires_at || '').slice(0, 10))}.</p>`,
    });
  } catch (err) {
    toast(err.message, true);
  }
}

async function collectLayaway(id) {
  const l = (state.layaways || []).find((r) => r.id === id);
  if (!l) return;
  const res = await openAsk({
    title: 'Collect layaway balance',
    html: `<p>${esc(l.customer_name || 'Customer')} · ${l.pieces} piece(s).</p>
      <div class="totals">
        <div><span class="muted">Total</span><strong>${money(l.total)}</strong></div>
        <div><span class="muted">Deposit paid</span><strong>${money(l.layaway_deposit)}</strong></div>
        <div class="grand"><span>Balance due</span><strong>${money(l.balance_due)}</strong></div>
      </div>
      <div class="grid2">
        <label>Payment method <select data-field="method"><option value="cash">Cash</option><option value="card">Card</option></select></label>
        <label>Amount received * <input data-field="amount" inputmode="decimal" value="${moneyInput(l.balance_due)}" autocomplete="off" /></label>
      </div>
      <p class="muted small">Type the amount received. Change is returned from the drawer.</p>`,
    okText: 'Collect and close',
    validate: (v) => {
      const amount = moneyToCents(v.amount);
      if (amount < l.balance_due) return 'Amount received is less than the balance due.';
      return '';
    },
  });
  if (!res) return;
  try {
    const amount = moneyToCents(res.amount);
    const data = await api('/bills/' + l.id + '/layaway/pickup', {
      body: { payments: [{ method: res.method, amount: Number((amount / 100).toFixed(2)) }] },
    });
    await loadLayaways();
    const changeLine = data.change > 0 ? `<div class="grand"><span>Change due</span><strong>${money(data.change)}</strong></div>` : '';
    const changeVoucher = data.change_voucher
      ? `<div class="pay-line ok"><span>New voucher for the rest</span><strong class="mono">${esc(data.change_voucher.code)} · ${money(data.change_voucher.amount)}</strong></div>`
      : '';
    showResult({
      title: 'Layaway collected',
      html: `<div class="totals">
          <div><span class="muted">Bill</span><strong>${esc(data.bill.number)}</strong></div>
          <div><span class="muted">Total</span><strong>${money(data.bill.total)}</strong></div>
          ${changeLine}
        </div>${changeVoucher}`,
      printUrl: '/receipt.html?id=' + encodeURIComponent(data.bill.id) + '&print=1',
    });
  } catch (err) {
    toast(err.message, true);
  }
}

async function cancelLayaway(id) {
  const l = (state.layaways || []).find((r) => r.id === id);
  if (!l) return;
  const res = await openAsk({
    title: 'Cancel this layaway?',
    html: `<p>${esc(l.customer_name || 'Customer')} · ${l.pieces} piece(s). The reserved pieces go back to sellable stock.</p>
      <div class="totals"><div class="grand"><span>Deposit to return</span><strong>${money(l.layaway_deposit)}</strong></div></div>
      <label>Return the deposit as <select data-field="refund"><option value="cash">Cash from the drawer</option><option value="voucher">A new voucher</option></select></label>`,
    okText: 'Cancel layaway',
  });
  if (!res) return;
  try {
    const data = await api('/bills/' + l.id + '/layaway/cancel', { body: { refund: res.refund } });
    await loadLayaways();
    if (data.voucher) {
      showResult({
        title: 'Layaway cancelled',
        html: `<p>The reserved pieces are back in stock.</p><div class="totals"><div><span class="muted">Voucher</span><strong class="mono">${esc(data.voucher.code)}</strong></div><div class="grand"><span>Value</span><strong>${money(data.voucher.amount)}</strong></div></div>`,
        printUrl: '/receipt.html?code=' + encodeURIComponent(data.voucher.code) + '&print=1',
      });
    } else {
      toast('Layaway cancelled. Deposit ' + money(data.refund) + ' paid back in cash.');
    }
  } catch (err) {
    toast(err.message, true);
  }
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

/* Shared bill list for Returns, Exchanges and Duplicate bill. */
function listCfg(kind) {
  if (!state.billLists) state.billLists = {};
  if (!state.billLists[kind]) state.billLists[kind] = { q: '', type: 'all', from: '', to: '', sort: 'newest' };
  return state.billLists[kind];
}

function billListToolbarHtml(kind) {
  const cfg = listCfg(kind);
  const types =
    kind === 'dup'
      ? [['all', 'All types'], ['sale', 'Sales'], ['exchange', 'Exchanges'], ['return', 'Returns']]
      : [['all', 'All returnable'], ['sale', 'Sales'], ['exchange', 'Exchange receipts']];
  const placeholder = kind === 'dup' ? 'Bill number, customer phone, or voucher code' : 'Bill number or customer phone';
  return `<div class="toolbar wrap bill-list-bar">
    <input class="grow bill-list-q" data-kind="${kind}" data-testid="${kind}-list-q" value="${esc(cfg.q)}" placeholder="${placeholder}" autocomplete="off" />
    <select class="bill-list-type" data-kind="${kind}" data-testid="${kind}-list-type" title="Bill type">${types.map(([v, l]) => `<option value="${v}" ${cfg.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <input class="bill-list-from" data-kind="${kind}" type="date" value="${esc(cfg.from)}" title="From date" />
    <input class="bill-list-to" data-kind="${kind}" type="date" value="${esc(cfg.to)}" title="To date" />
    <select class="bill-list-sort" data-kind="${kind}" data-testid="${kind}-list-sort" title="Sort">
      <option value="newest" ${cfg.sort === 'newest' ? 'selected' : ''}>Sort: newest first</option>
      <option value="oldest" ${cfg.sort === 'oldest' ? 'selected' : ''}>Sort: oldest first</option>
      <option value="number" ${cfg.sort === 'number' ? 'selected' : ''}>Sort: bill number</option>
    </select>
    ${kind === 'dup' ? '<button class="primary bill-list-find" data-kind="dup" type="button" data-testid="dup-find">Find exact</button>' : ''}
  </div>`;
}

function bindBillListBar(kind) {
  const host = $(kind === 'dup' ? '#tab-duplicate' : kind === 'return' ? '#return-panel' : '#exchange-panel');
  if (!host) return;
  const cfg = listCfg(kind);
  const reload = () => (kind === 'dup' ? loadDupList() : loadBillList(kind));
  host.querySelectorAll('.bill-list-q').forEach((el) => {
    if (el.dataset.bound) return;
    el.dataset.bound = '1';
    el.addEventListener('input', () => {
      cfg.q = el.value;
      clearTimeout(el._t);
      el._t = setTimeout(reload, 250);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      cfg.q = el.value;
      reload();
    });
  });
  [['.bill-list-type', 'type'], ['.bill-list-from', 'from'], ['.bill-list-to', 'to'], ['.bill-list-sort', 'sort']].forEach(([sel, key]) => {
    host.querySelectorAll(sel).forEach((el) => {
      if (el.dataset.bound) return;
      el.dataset.bound = '1';
      el.addEventListener('change', () => {
        cfg[key] = el.value;
        reload();
      });
    });
  });
  host.querySelectorAll('.bill-list-find').forEach((el) => {
    if (el.dataset.bound) return;
    el.dataset.bound = '1';
    el.addEventListener('click', () => findDuplicateBill());
  });
}

function billTypeLabel(t) {
  return t === 'sale' ? 'Sale' : t === 'exchange' ? 'Exchange' : 'Return';
}

function billListHtml(rows, kind) {
  if (!rows.length) return '<p class="empty-tip">No bills for these filters.</p>';
  const label = kind === 'return' ? 'Return' : kind === 'exchange' ? 'Exchange' : 'View';
  return rows
    .map(
      (b) => `<div class="pick-row wrap bill-row">
      <span class="meta grow"><strong class="mono">${esc(b.number || '(open)')}</strong> <span class="pill">${billTypeLabel(b.bill_type)}</span>${b.status === 'void' ? ' <span class="pill pill-closed">Void</span>' : ''}<br>
      <span class="muted small">${esc((b.closed_at || b.created_at || '').replace('T', ' ').slice(0, 16))} · ${esc(b.cashier || '—')} · ${money(b.total)}${b.parent_number ? ' · Parent ' + esc(b.parent_number) : ''}${b.voucher_codes ? ' · Vouchers ' + esc(b.voucher_codes) : ''}${b.customer_phone || b.customer_name ? ' · ' + esc([b.customer_name, b.customer_phone].filter(Boolean).join(' / ')) : ''}</span></span>
      <span class="row wrap"><button class="ghost bill-pick" type="button" data-kind="${kind}" data-number="${esc(b.number || '')}" data-testid="${kind}-pick-${esc(b.number || '')}">${label}</button></span>
    </div>`
    )
    .join('');
}

async function loadBillList(kind) {
  const cfg = listCfg(kind);
  const out = $(kind === 'return' ? '#return-list' : '#exchange-list');
  if (!out) return;
  const params = new URLSearchParams({
    q: cfg.q || '',
    type: cfg.type || 'all',
    from: cfg.from || '',
    to: cfg.to || '',
    sort: cfg.sort || 'newest',
    returnable: '1',
    status: 'closed',
  });
  try {
    const data = await api('/bills/search?' + params.toString());
    out.innerHTML = billListHtml(data.bills || [], kind);
    out.querySelectorAll('.bill-pick').forEach((b) => b.addEventListener('click', () => findBill(kind, b.dataset.number)));
  } catch (err) {
    out.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
  }
}

async function findBill(kind, numberArg) {
  const number = String(numberArg || '').trim();
  if (!number) return toast('Pick a bill from the list first.', true);
  try {
    const data = await api('/returns', { body: { bill_number: number } });
    if (kind === 'return') {
      state.returnBill = data.bill;
      state.original = data.original;
    } else {
      state.exchangeBill = data.bill;
      state.exchangeOriginal = data.original;
      state.exchangeOverride = { enabled: false, reason: '', approval: '' };
    }
    if (kind === 'return') renderReturnPanel();
    else renderExchangePanel();
    renderPosDetail();
    paintTotals();
  } catch (err) {
    toast(err.message, true);
  }
}

function onReturnBillQty(bill, line) {
  if (!bill) return 0;
  return (bill.lines || [])
    .filter((x) => x.kind === 'return' && x.source_line_id === line.id)
    .reduce((s, x) => s + x.qty, 0);
}

function originalLinesHtml(original, bill) {
  if (!original) return '';
  const rows = (original.lines || []).filter((l) => l.kind === 'sale');
  if (!rows.length) return '<p class="empty-tip">This bill has no sale lines.</p>';
  return `<div class="table-wrap"><table class="lines">
    <thead><tr><th>Item</th><th class="num">Net paid</th><th class="num">Sold</th><th class="num">Returned</th><th class="num">Left</th><th></th></tr></thead>
    <tbody>${rows
      .map((l) => {
        const orig = Number(l.original_qty ?? l.qty);
        const returned = Number(l.returned_qty || 0);
        const onBill = onReturnBillQty(bill, l);
        const remaining = Math.max(0, orig - returned - onBill);
        const unit = l.net_paid_unit !== undefined ? l.net_paid_unit : l.selling_price;
        const stateText = remaining <= 0 ? (onBill ? 'On this bill' : 'Returned before') : onBill ? 'Partly on this bill' : '';
        return `<tr>
          <td>${esc(l.description)}</td>
          <td class="num">${plain(unit)}</td>
          <td class="num">${orig}</td>
          <td class="num">${returned + onBill}</td>
          <td class="num">${remaining}${stateText ? `<br><span class="muted small">${stateText}</span>` : ''}</td>
          <td class="num"><button class="ghost return-line" data-id="${l.id}" data-testid="return-line-btn" ${remaining <= 0 ? 'disabled' : ''}>Return</button></td>
        </tr>`;
      })
      .join('')}</tbody>
  </table></div>`;
}

// Leave an open return or exchange without closing it. Empty bills are deleted;
// a bill with chosen pieces asks first, then removes them.
async function leaveOpenBill(bill, what) {
  if (!bill) return true;
  if ((bill.lines || []).length) {
    const go = await openAsk({
      title: 'Discard this open ' + what + '?',
      html: '<p>The pieces chosen on this open bill are removed. No stock or money changed.</p>',
      okText: 'Discard',
    });
    if (!go) return false;
  }
  await api('/bills/' + bill.id + '/discard', { body: {} }).catch(() => {});
  return true;
}

function renderReturnPanel() {
  const el = $('#return-panel');
  if (!el) return;
  const bill = state.returnBill;
  const original = state.original;
  if (bill) {
    el.innerHTML = `
      <button id="return-back" class="ghost crumb-back" type="button" data-testid="return-back">← Recent bills</button>
      <div class="return-current">
        <div class="row between wrap"><h2 style="margin:0">Return from bill ${esc(original?.number || '')}</h2></div>
        ${originalLinesHtml(original, bill)}
        <p class="muted small">The credit is the net price paid after item discounts and the loyalty code on the original bill. A voucher-paid part goes back as voucher credit. Damaged pieces go to the quarantine bucket.</p>
      </div>
      <p class="msg" id="return-msg"></p>`;
    $('#return-back')?.addEventListener('click', async () => {
      if (!(await leaveOpenBill(bill, 'return'))) return;
      state.returnBill = null;
      state.original = null;
      renderReturnPanel();
      renderPosDetail();
      paintTotals();
    });
    $$('#return-panel .return-line').forEach((b) => b.addEventListener('click', () => startReturnLine('return', b.dataset.id)));
    return;
  }
  el.innerHTML = `
    <div class="row between wrap">
      <h2 style="margin:0">Returns</h2>
      <span class="tip" title="Find the receipt by bill number or customer phone (a sale or an exchange receipt), mark the pieces that come back as resellable or damaged, then issue a voucher for the net value paid.">i</span>
    </div>
    ${billListToolbarHtml('return')}
    <h3 style="margin:14px 0 6px">Recent bills</h3>
    <div id="return-list" class="pick-list"></div>
    <p class="msg" id="return-msg"></p>`;
  bindBillListBar('return');
  loadBillList('return');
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
  if (bill) {
    el.innerHTML = `
      <button id="exchange-back" class="ghost crumb-back" type="button" data-testid="exchange-back">← Recent bills</button>
      <div class="exchange-current">
        <div class="row between wrap"><h2 style="margin:0">Exchange · bill ${esc(original?.number || '')}</h2></div>
        <h3>Pieces that come back</h3>
        ${originalLinesHtml(original, bill)}
        <h3 style="margin-top:16px">New pieces</h3>
        <div class="scan-row">
          <div class="scan-wrap">
            <input id="ex-scan" class="scan" data-testid="ex-scan" autocomplete="off" placeholder="Scan a barcode, or type a name or SKU code" />
            <div id="ex-results" class="scan-results hidden"></div>
          </div>
          <input id="ex-qty" class="qty" type="number" min="1" value="1" title="Quantity" />
          <button id="ex-add" class="primary" type="button" data-testid="ex-add">Add</button>
        </div>
        <div class="table-wrap">
          <table class="lines">
            <thead><tr><th>Item</th><th class="num">Marked</th><th class="num">Price</th><th class="num">Qty</th><th class="num">Total</th><th></th></tr></thead>
            <tbody id="ex-lines">${linesTableHtml(bill)}</tbody>
          </table>
        </div>
      </div>`;
    $('#exchange-back')?.addEventListener('click', async () => {
      if (!(await leaveOpenBill(bill, 'exchange'))) return;
      state.exchangeBill = null;
      state.exchangeOriginal = null;
      state.exchangeOverride = { enabled: false, reason: '', approval: '' };
      renderExchangePanel();
      renderPosDetail();
      paintTotals();
    });
    $$('#exchange-panel .return-line').forEach((b) => b.addEventListener('click', () => startReturnLine('exchange', b.dataset.id)));
    bindLineRows($('#ex-lines'), bill);
    attachExchangeSearch();
    return;
  }
  el.innerHTML = `
    <div class="row between wrap">
      <h2 style="margin:0">Exchanges</h2>
      <span class="tip" title="Find the receipt by bill number or customer phone, take back the pieces, then add the new pieces. If the new pieces cost less, a voucher is issued for the difference by default; cash needs a manager override and a reason code.">i</span>
    </div>
    ${billListToolbarHtml('exchange')}
    <h3 style="margin:14px 0 6px">Recent bills</h3>
    <div id="exchange-list" class="pick-list"></div>`;
  bindBillListBar('exchange');
  loadBillList('exchange');
}

async function startReturnLine(kind, lineId) {
  const bill = kind === 'return' ? state.returnBill : state.exchangeBill;
  const original = kind === 'return' ? state.original : state.exchangeOriginal;
  if (!bill) return;
  const l = (original?.lines || []).find((x) => x.id === lineId);
  if (!l) return;
  const returned = Number(l.returned_qty || 0);
  const onBill = onReturnBillQty(bill, l);
  const available = Math.max(0, Number(l.original_qty ?? l.qty) - returned - onBill);
  if (available <= 0) return toast('These pieces were already returned.', true);
  // The owner approves without a code. A manager uses their own code.
  // A cashier uses the code of the owner or a manager.
  const canApproveWithoutCode = can('approvals.bypass');
  const res = await openAsk({
    title: 'Approve this return',
    html: `<p class="muted small">${esc(l.description)} · ${available} of ${l.qty} can still come back. Net paid per piece: ${money(l.net_paid_unit !== undefined ? l.net_paid_unit : l.selling_price)}.</p>
      <label>Quantity to return <input data-field="qty" type="number" min="1" max="${available}" step="1" value="${available}" /></label>
      <div class="row wrap" style="gap:12px;margin:6px 0">
        <label class="check"><input type="radio" name="return-condition" data-field="condition" value="resellable" checked /> Resellable (back to sellable stock)</label>
        <label class="check"><input type="radio" name="return-condition" data-field="condition" value="damaged" /> Damaged / defective (quarantine)</label>
      </div>
      <div class="checklist">
        <label class="check-row"><input type="checkbox" data-field="hang_tag" /> Hang tag is on</label>
        <label class="check-row"><input type="checkbox" data-field="not_worn" /> The item is not worn or washed</label>
        <label class="check-row"><input type="checkbox" data-field="not_innerwear" /> It is not innerwear</label>
      </div>
      ${
        canApproveWithoutCode
          ? '<p class="muted small">Your role approves without a code.</p>'
          : `<label>Approval code from the owner or a manager
        <input data-field="approval" inputmode="numeric" autocomplete="off" maxlength="6" placeholder="6-digit code" />
      </label>`
      }`,
    okText: 'Return item',
    validate: (v) => {
      const qty = Math.round(Number(v.qty));
      if (!Number.isFinite(qty) || qty < 1 || qty > available) return 'Enter a quantity from 1 to ' + available + '.';
      if (!v.hang_tag || !v.not_worn || !v.not_innerwear) return 'Tick all three checklist boxes first.';
      if (!canApproveWithoutCode && !String(v.approval || '').trim()) return 'The approval code is needed.';
      return '';
    },
  });
  if (!res) return;
  try {
    const updated = await api('/bills/' + bill.id + '/return-line', {
      method: 'POST',
      body: {
        line_id: lineId,
        qty: Math.round(Number(res.qty)),
        condition: String(res.condition || 'resellable'),
        approval: String(res.approval || '').trim(),
        checklist_ok: true,
        checklist: { hang_tag: !!res.hang_tag, not_worn: !!res.not_worn, not_innerwear: !!res.not_innerwear },
      },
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
  if (state.returnBill && !(await leaveOpenBill(state.returnBill, 'return'))) return;
  state.returnBill = null;
  state.original = null;
  renderReturnPanel();
  renderPosDetail();
  paintTotals();
}

async function clearExchange() {
  if (state.exchangeBill && !(await leaveOpenBill(state.exchangeBill, 'exchange'))) return;
  state.exchangeBill = null;
  state.exchangeOriginal = null;
  state.exchangeOverride = { enabled: false, reason: '', approval: '' };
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
        <p class="muted small">Give the code to the customer. It is single use and can be stacked with other vouchers. Any part not spent becomes a new voucher.</p>`,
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
$('#scan-search')?.addEventListener('click', () => {
  const scan = $('#scan');
  scan?.focus();
  scan?.select();
});

$('#bill-customer-btn')?.addEventListener('click', editBillCustomer);
$('#bill-layaway')?.addEventListener('click', startLayaway);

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

// Sell screen keys: F2 search, F4 hold, F9 take payment, Esc clear.
document.addEventListener('keydown', (e) => {
  if (state.scope !== 'tenant' || state.view !== 'pos' || state.posTab !== 'sell') return;
  if ($('dialog[open]')) return;
  if (e.key === 'F2') {
    e.preventDefault();
    const scan = $('#scan');
    if (scan) {
      scan.focus();
      scan.select();
    }
  } else if (e.key === 'F4') {
    e.preventDefault();
    $('#bill-hold')?.click();
  } else if (e.key === 'F9') {
    e.preventDefault();
    $('#pay-close')?.click();
  } else if (e.key === 'Escape') {
    const scan = $('#scan');
    if (scan && (document.activeElement === scan || scan.value)) {
      e.preventDefault();
      scan.value = '';
      scan.dispatchEvent(new Event('input'));
      $('#scan-results')?.classList.add('hidden');
    } else {
      clearPayment();
    }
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
      return `<button class="ghost size-chip" data-id="${hit ? esc(hit.id) : ''}" data-size="${esc(size)}" ${can('inventory.edit') ? '' : 'disabled'}>${esc(size)} · ${hit ? hit.qty : '—'}</button>`;
    })
    .join('');

  const overview = `
    <div class="row between wrap"><h3 style="margin:0">${esc(row.custom_name)}</h3><span class="row wrap"><span class="pill">${row.qty} in stock</span>${
      Number(row.damaged_qty) > 0 ? ` <span class="pill pill-closed" data-testid="detail-damaged">${row.damaged_qty} damaged</span>` : ''
    }${
      Number(row.reserved_qty) > 0 ? ` <span class="pill">${row.reserved_qty} on layaway</span>` : ''
    }</span></div>
    <p class="muted small mono">${esc(row.code)} · size ${esc(row.size)}${row.stock_number ? ' · ' + esc(row.stock_number) : ''}</p>
    <div class="grid2" style="gap:8px">
      <div><span class="muted small">Marked price</span><br><strong>${plain(row.marked_price)}</strong></div>
      <div><span class="muted small">Cost code</span><br><strong class="mono">${esc(row.cost_code)}</strong></div>
      <div><span class="muted small">Damaged (quarantine)</span><br><strong>${Number(row.damaged_qty) || 0}</strong></div>
      <div><span class="muted small">Reserved (layaway)</span><br><strong>${Number(row.reserved_qty) || 0}</strong></div>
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
    ${can('inventory.edit') ? '<div class="row" style="margin-top:12px"><button id="adjust-btn" class="primary">Edit item and stock</button></div>' : ''}`;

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
      if (!can('inventory.edit')) return;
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
      '/skus?q=' + encodeURIComponent(query) + '&type=' + encodeURIComponent(type) + '&sort=' + encodeURIComponent(sort) + (state.stockHideZero ? '&hide_zero=1' : '')
    );
    state.stockRows = rows;
    const tbody = $('#stock-table');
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
        <td class="num ${Number(r.damaged_qty) > 0 ? 'low' : ''}" data-testid="stock-damaged-${esc(r.code)}">${Number(r.damaged_qty) || 0}</td>
        <td class="mono small">${esc(r.stock_number || '—')}</td>
        <td class="num">${can('inventory.edit') ? `<button class="ghost adjust-row icon-btn" data-id="${r.id}" title="Edit item" aria-label="Edit item">${editBtnHtml('Edit')}</button>` : ''}</td>
      </tr>`
          )
          .join('')
      : '<tr><td colspan="9" class="muted">No items.</td></tr>';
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
  if (!can('inventory.edit')) return;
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
          can('costs.view')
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
        ...(can('costs.view') ? { cost: values.cost } : {}),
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
    mode: 'sizes',
    qty: '',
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
      mode: get('mode') || 'sizes',
      qty: get('qty'),
      sizes,
      custom,
    };
  });
}

function renderShipItems() {
  const wrap = $('#ship-items');
  if (!wrap) return;
  // A new shop has no item type. Stock needs one first.
  if (!state.types.length) {
    wrap.innerHTML = `<div class="types-empty"><p class="empty-tip">No item type yet. Make one for this shop before you add stock.</p><button id="ship-new-type" class="primary" type="button">Add item type</button></div>`;
    $('#ship-new-type')?.addEventListener('click', () => {
      showView('admin');
      showAdminTab('types');
      openTypeDialog();
    });
    return;
  }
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
        <div class="ship-mode-row">
          <label>Receive as
            <select data-f="mode">
              <option value="sizes" ${item.mode !== 'qty' ? 'selected' : ''}>Pieces for each size</option>
              <option value="qty" ${item.mode === 'qty' ? 'selected' : ''}>Simple quantity</option>
            </select>
          </label>
        </div>
        ${
          item.mode === 'qty'
            ? `<div><span class="muted small">Quantity *</span><br><input data-f="qty" type="number" min="1" step="1" value="${esc(item.qty ?? '')}" style="max-width:150px" /></div>`
            : `<div>
          <span class="muted small">Pieces received for each size *</span>
          <div class="size-grid">${sizes
            .map(
              (size) =>
                `<label class="size-cell"><span>${esc(size)}</span><input type="number" min="0" value="${esc(item.sizes?.[size] ?? '')}" data-size="${esc(size)}"></label>`
            )
            .join('')}</div>
        </div>`
        }
      </div>`;
    })
    .join('');
  bindShipItems();
}

function shipPieces(item) {
  if (item.mode === 'qty') return Math.max(0, Math.round(Number(item.qty) || 0));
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
  $$('#ship-items [data-f="mode"]').forEach((sel) =>
    sel.addEventListener('change', () => {
      collectShipCards();
      const uid = sel.closest('.ship-item').dataset.uid;
      const item = state.shipItems.find((i) => i.uid === uid);
      if (item) item.mode = sel.value === 'qty' ? 'qty' : 'sizes';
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
      const pct = Number(state.settings.marked_markup_pct ?? 25);
      const target = Number(String(i.value).replace(/[^0-9.]/g, ''));
      const marked = i.closest('.ship-item').querySelector('[data-f="marked_price"]');
      if (marked) marked.value = target ? (target * (1 + pct / 100)).toFixed(2) : '';
      collectShipCards();
    })
  );
}

async function saveShipment() {
  collectShipCards();
  const stockName = String($('#ship-name')?.value || '').trim();
  if (!stockName) {
    toast('Give this stock a name.', true);
    $('#ship-name')?.focus();
    return;
  }
  const items = state.shipItems
    .filter((it) => it.custom_name.trim() || shipPieces(it) > 0)
    .map((it) => {
      const qtyMode = it.mode === 'qty';
      return {
        item_type_id: it.item_type_id,
        custom_name: it.custom_name,
        brand: it.brand,
        material: it.material,
        origin: it.origin,
        cost: it.cost,
        target_price: it.target_price,
        marked_price: it.marked_price,
        custom: it.custom,
        mode: qtyMode ? 'qty' : 'sizes',
        qty: qtyMode ? Math.max(0, Math.round(Number(it.qty) || 0)) : undefined,
        sizes: qtyMode
          ? []
          : Object.entries(it.sizes || {})
              .map(([size, qty]) => ({ size, qty: Math.max(0, Math.round(Number(qty) || 0)) }))
              .filter((s) => s.qty > 0),
      };
    });
  if (!items.length) {
    showResult({ title: 'No item', html: '<p>Add at least one item with pieces to this stock.</p>' });
    return;
  }
  try {
    const res = await api('/stocks', {
      body: {
        name: stockName,
        supplier: $('#ship-supplier')?.value || '',
        invoice_no: $('#ship-invoice')?.value || '',
        note: $('#ship-note')?.value || '',
        items,
      },
    });
    state.shipItems = [];
    if ($('#ship-name')) $('#ship-name').value = '';
    if ($('#ship-supplier')) $('#ship-supplier').value = '';
    if ($('#ship-invoice')) $('#ship-invoice').value = '';
    if ($('#ship-note')) $('#ship-note').value = '';
    renderShipItems();
    paintShipSummary();
    await loadStock();
    await loadStocks();
    await loadStockList();
    showInvTab('products');
    showResult({
      title: 'Stock saved',
      html: `<div class="totals"><div><span class="muted">Stock</span><strong>${esc(res.number)}</strong></div>
        <div><span class="muted">Items</span><strong>${res.items.length}</strong></div>
        <div class="grand"><span>Pieces</span><strong>${res.pieces}</strong></div></div>
        <p class="small">${res.items.map((i) => esc(i.name) + ': ' + i.skus.map((s) => esc(s.size || 'Qty') + ' · ' + esc(s.code) + ' · ' + s.qty).join(', ')).join('<br>')}</p>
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
        <span class="meta grow"><strong>${esc(s.name || s.number)}</strong>
        <span class="muted small">${esc(s.number)} · ${esc(s.supplier || 'No supplier')} · ${s.item_count} item(s) · ${s.pieces} piece(s) · ${esc((s.created_at || '').slice(0, 10))}${s.source === 'opening' ? ' · opening stock' : ''}</span></span></label>`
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
        <span class="meta grow"><strong>${esc(s.name || s.number)}</strong>
        <span class="muted small">${esc(s.number)} · ${s.item_count} item(s) · ${s.pieces} piece(s) · ${esc((s.created_at || '').slice(0, 10))}</span></span></label>`
          )
          .join('')
      : '<p class="empty-tip">No stock yet. Add stock in the Inventory app.</p>';
    $$('#bulk-stocks .bulk-pick').forEach((cb) =>
      cb.addEventListener('change', () => {
        if (cb.checked) state.bulkSelected.add(cb.value);
        else state.bulkSelected.delete(cb.value);
        state.bulkRows = [];
        refreshBulkPreview();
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
async function loadStocktakes() {
  const out = $('#stocktake-out');
  if (!out) return;
  const sel = $('#stk-stock');
  if (sel) {
    try {
      if (!state.stocks) await loadStocks();
    } catch (err) {
      /* the stock list is optional */
    }
    const cur = sel.value;
    sel.innerHTML =
      '<option value="">The whole shop</option>' +
      (state.stocks || [])
        .map((s) => `<option value="${esc(s.id)}">${esc(s.number)}${s.name ? ' · ' + esc(s.name) : ''}</option>`)
        .join('');
    sel.value = cur;
  }
  $('#stk-start')?.classList.toggle('hidden', !can('inventory.edit'));
  if (state.stocktake) {
    renderStocktakeDetail();
    return;
  }
  try {
    const rows = await api('/stocktakes');
    out.innerHTML = rows.length
      ? `<h3>Recent stocktakes</h3><div class="table-wrap"><table class="list"><thead><tr><th>Number</th><th>Scope</th><th>Status</th><th class="num">Counted</th><th>Started</th><th></th></tr></thead><tbody>${rows
          .map(
            (s) => `<tr><td class="mono">${esc(s.number)}</td><td>${s.stock_number ? esc(s.stock_number) : 'Whole shop'}</td><td><span class="pill ${
              s.status !== 'open' ? 'pill-closed' : ''
            }">${esc(s.status)}</span></td><td class="num">${s.counted}/${s.total}</td><td class="small muted">${esc(
              (s.created_at || '').replace('T', ' ').slice(0, 16)
            )} · ${esc(s.created_by_name || '')}</td><td class="num"><button class="ghost stk-open" data-id="${esc(s.id)}">${
              s.status === 'open' ? 'Continue' : 'View'
            }</button></td></tr>`
          )
          .join('')}</tbody></table></div>`
      : '<p class="empty-tip">No stocktake yet. Pick a stock or the whole shop and press Start stocktake.</p>';
    $$('#stocktake-out .stk-open').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          state.stocktake = await api('/stocktakes/' + b.dataset.id);
          state.stkFilter = { q: '', type: '', mode: 'all' };
          renderStocktakeDetail();
        } catch (err) {
          toast(err.message, true);
        }
      })
    );
  } catch (err) {
    out.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
  }
}

function applyStocktakeFilter() {
  const open = state.stocktake?.status === 'open';
  const rows = $$('#stocktake-out tbody tr[data-code]');
  const q = String(state.stkFilter.q || '').trim().toLowerCase();
  const type = state.stkFilter.type || '';
  const mode = state.stkFilter.mode || 'all';
  let shown = 0;
  rows.forEach((tr) => {
    const hay = [tr.dataset.code, tr.dataset.name, tr.dataset.brand, tr.dataset.size, tr.dataset.type].join(' ').toLowerCase();
    let ok = true;
    if (q && !hay.includes(q)) ok = false;
    if (ok && type && tr.dataset.type !== type) ok = false;
    if (ok && mode === 'uncounted' && tr.dataset.counted === '1') ok = false;
    if (ok && mode === 'counted' && tr.dataset.counted !== '1') ok = false;
    if (ok && mode === 'diff' && tr.dataset.diff !== '1') ok = false;
    tr.classList.toggle('hidden', !ok);
    if (ok) shown++;
  });
  const note = $('#stk-filter-note');
  if (note) {
    note.textContent = shown === rows.length ? rows.length + ' item(s)' : 'Showing ' + shown + ' of ' + rows.length + ' item(s)';
  }
  const empty = $('#stk-filter-empty');
  if (empty) empty.classList.toggle('hidden', shown > 0 || !rows.length);
  // Hide repeated type headings is not needed; rows filter straight on the table.
  if (open) {
    /* nothing else */
  }
}

function renderStocktakeDetail() {
  const out = $('#stocktake-out');
  const st = state.stocktake;
  if (!out || !st) return;
  const open = st.status === 'open';
  const lines = st.lines || [];
  const diffCount = lines.filter((l) => l.difference).length;
  const pct = st.total ? Math.round((st.counted / st.total) * 100) : 0;
  const types = [...new Set(lines.map((l) => l.item_type).filter(Boolean))].sort();
  const f = state.stkFilter;
  out.innerHTML = `<div class="row between wrap">
      <div><h3 style="margin:0">Stocktake ${esc(st.number)} <span class="pill ${open ? '' : 'pill-closed'}" data-testid="stk-status">${esc(st.status)}</span></h3>
      <p class="muted small">${st.stock_number ? 'Stock ' + esc(st.stock_number) : 'Whole shop'} · sellable pieces${
    st.note ? ' · ' + esc(st.note) : ''
  }</p></div>
      <div class="row wrap"><button id="stk-back" class="ghost" type="button" data-testid="stk-back">Back to list</button>${
        open ? '<button id="stk-commit" class="primary" type="button" data-testid="stk-commit">Post stocktake</button><button id="stk-cancel" class="ghost" type="button" data-testid="stk-cancel">Cancel</button>' : ''
      }</div>
    </div>
    <div class="stk-summary">
      <span class="pill" data-testid="stk-count-summary">${st.counted}/${st.total} counted</span>
      <span class="pill ${diffCount ? 'pill-warn' : ''}">${diffCount} difference(s)</span>
      <div class="stk-progress" title="${pct}% counted"><span style="width:${pct}%"></span></div>
    </div>
    <div class="toolbar wrap stk-filters">
      <input id="stk-fq" class="grow" data-testid="stk-filter-q" placeholder="Filter by code, item, brand or size" value="${esc(f.q)}" autocomplete="off" />
      <select id="stk-ftype" data-testid="stk-filter-type" title="Filter by item type">
        <option value="">All item types</option>
        ${types.map((t) => `<option value="${esc(t)}" ${f.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
      </select>
      <select id="stk-fmode" data-testid="stk-filter-mode" title="Show which items">
        <option value="all" ${f.mode === 'all' ? 'selected' : ''}>All items</option>
        <option value="uncounted" ${f.mode === 'uncounted' ? 'selected' : ''}>Not counted yet</option>
        <option value="counted" ${f.mode === 'counted' ? 'selected' : ''}>Counted</option>
        <option value="diff" ${f.mode === 'diff' ? 'selected' : ''}>With a difference</option>
      </select>
      <span class="muted small" id="stk-filter-note"></span>
    </div>
    ${
      open
        ? `<div class="toolbar wrap stk-scan-row">
      <input id="stk-scan" class="grow" data-testid="stk-scan" placeholder="Scan or type a code to set one count" autocomplete="off" />
      <input id="stk-scan-count" data-testid="stk-scan-count" type="number" min="0" step="1" placeholder="Counted" style="width:110px" />
      <button id="stk-scan-save" class="ghost" type="button" data-testid="stk-scan-save">Set count</button>
    </div>`
        : ''
    }
    <div class="table-wrap scroll-y"><table class="list stk-table">
      <thead><tr><th>Code</th><th>Item</th><th>Size</th><th>Type</th><th class="num">Expected</th><th class="num">Damaged</th><th class="num">Counted</th><th class="num">Difference</th></tr></thead>
      <tbody>${lines
        .map((l) => {
          const counted = l.counted_qty !== null && l.counted_qty !== undefined;
          const diff = l.difference;
          const rowClass = !counted ? '' : diff ? 'stk-row-diff' : 'stk-row-ok';
          return `<tr class="${rowClass}" data-code="${esc(l.code)}" data-name="${esc(l.custom_name || '')}" data-brand="${esc(l.brand || '')}" data-size="${esc(l.size)}" data-type="${esc(l.item_type || '')}" data-counted="${counted ? '1' : '0'}" data-diff="${diff ? '1' : '0'}">
        <td class="mono">${esc(l.code)}</td><td>${esc([l.custom_name, l.brand].filter(Boolean).join(' · '))}</td><td>${esc(l.size)}</td>
        <td class="small muted">${esc(l.item_type || '')}</td>
        <td class="num">${l.expected_qty}</td>
        <td class="num ${Number(l.damaged_qty) > 0 ? 'low' : 'muted'}">${Number(l.damaged_qty) || 0}</td>
        <td class="num">${
          open
            ? `<input class="stk-count" data-sku="${esc(l.sku_id)}" data-testid="stk-count-${esc(l.code)}" type="number" min="0" step="1" value="${
                l.counted_qty ?? ''
              }" placeholder="—" style="width:80px" />`
            : l.counted_qty ?? '—'
        }</td>
        <td class="num ${diff ? (diff < 0 ? 'low' : 'stk-over') : 'muted'}">${
          diff === null || diff === undefined ? '—' : (diff > 0 ? '+' : '') + diff
        }</td>
      </tr>`;
        })
        .join('')}</tbody>
    </table></div>
    <p class="empty-tip hidden" id="stk-filter-empty">No item matches these filters.</p>`;
  const bindFilters = () => {
    $('#stk-fq')?.addEventListener('input', (e) => {
      state.stkFilter.q = e.target.value;
      applyStocktakeFilter();
    });
    $('#stk-ftype')?.addEventListener('change', (e) => {
      state.stkFilter.type = e.target.value;
      applyStocktakeFilter();
    });
    $('#stk-fmode')?.addEventListener('change', (e) => {
      state.stkFilter.mode = e.target.value;
      applyStocktakeFilter();
    });
    applyStocktakeFilter();
  };
  bindFilters();
  $('#stk-back')?.addEventListener('click', () => {
    state.stocktake = null;
    loadStocktakes();
  });
  if (!open) return;
  const saveCount = async (body) => {
    try {
      state.stocktake = await api('/stocktakes/' + st.id + '/count', { body });
      renderStocktakeDetail();
      return true;
    } catch (err) {
      toast(err.message, true);
      return false;
    }
  };
  $$('#stocktake-out .stk-count').forEach((el) => {
    el.addEventListener('change', () => saveCount({ sku_id: el.dataset.sku, counted_qty: el.value === '' ? null : el.value }));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        el.blur();
      }
    });
  });
  const setByScan = async () => {
    const code = String($('#stk-scan')?.value || '').trim();
    const val = $('#stk-scan-count')?.value ?? '';
    if (!code) return toast('Scan or type an item code first.', true);
    const ok = await saveCount({ code, counted_qty: val === '' ? null : val });
    if (ok) {
      toast('Count saved.');
      setTimeout(() => $('#stk-scan')?.focus(), 0);
    }
  };
  $('#stk-scan-save')?.addEventListener('click', setByScan);
  $('#stk-scan')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#stk-scan-count')?.focus();
    }
  });
  $('#stk-scan-count')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setByScan();
    }
  });
  $('#stk-commit')?.addEventListener('click', async () => {
    const go = await openAsk({
      title: 'Post this stocktake?',
      html: '<p>The counted pieces become the sellable stock on hand for every counted size. Uncounted sizes stay as they are. One stocktake adjustment is booked for each difference. Damaged pieces stay in quarantine.</p>',
      okText: 'Post stocktake',
    });
    if (!go) return;
    try {
      state.stocktake = await api('/stocktakes/' + st.id + '/commit', { body: {} });
      renderStocktakeDetail();
      toast('Stocktake posted.');
    } catch (err) {
      toast(err.message, true);
    }
  });
  $('#stk-cancel')?.addEventListener('click', async () => {
    const go = await openAsk({ title: 'Cancel this stocktake?', html: '<p>No stock changes are made.</p>', okText: 'Cancel stocktake' });
    if (!go) return;
    try {
      state.stocktake = await api('/stocktakes/' + st.id + '/cancel', { body: {} });
      renderStocktakeDetail();
    } catch (err) {
      toast(err.message, true);
    }
  });
}

function invTabAllowed(tab) {
  if (tab === 'add' || tab === 'import') return can('inventory.add');
  if (tab === 'export') return can('labels.manage');
  return can('inventory.view');
}

function showInvTab(tab) {
  if (!invTabAllowed(tab)) tab = 'products';
  state.invTab = tab;
  $$('#inv-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.inv === tab));
  ['products', 'stocks', 'add', 'import', 'export', 'stocktake'].forEach((key) => $('#tab-inv-' + key)?.classList.toggle('hidden', key !== tab));
  if (tab === 'products') loadStock();
  if (tab === 'stocks') loadStockList();
  if (tab === 'stocktake') {
    state.stocktake = null;
    state.stkFilter = { q: '', type: '', mode: 'all' };
    loadStocktakes();
  }
  if (tab === 'add') {
    if (!state.shipItems.length) state.shipItems = [blankShipItem()];
    renderShipItems();
    paintShipSummary();
    setTimeout(() => $('#ship-items [data-f="custom_name"]')?.focus(), 0);
  }
  if (tab === 'export') loadStocks();
}

/* --------------------------- stocks (shipments) --------------------------- */

async function loadStockList() {
  const tbody = $('#stocks-table');
  if (!tbody) return;
  const q = $('#stocks-search')?.value || '';
  try {
    const rows = await api('/stocks' + (q ? '?q=' + encodeURIComponent(q) : ''));
    tbody.innerHTML = rows.length
      ? rows
          .map(
            (s) => `<tr class="pick" data-id="${esc(s.id)}">
        <td><strong>${esc(s.name || '—')}</strong>${s.source === 'opening' ? ' <span class="chip">opening</span>' : ''}${s.source === 'import' ? ' <span class="chip">import</span>' : ''}</td>
        <td class="mono small">${esc(s.number)}</td>
        <td>${esc(s.supplier || '—')}</td>
        <td class="num">${s.item_count}</td>
        <td class="num">${s.pieces}</td>
        <td class="small muted">${esc((s.created_at || '').slice(0, 10))}</td>
        <td class="num"><span class="row" style="justify-content:flex-end"><button class="ghost stock-view" data-id="${esc(s.id)}">View</button>${can('stocks.edit') ? `<button class="ghost stock-edit icon-btn" data-id="${esc(s.id)}" title="Edit stock" aria-label="Edit stock">${editBtnHtml('Edit')}</button>` : ''}</span></td>
      </tr>`
          )
          .join('')
      : `<tr><td colspan="7" class="muted">${q ? 'No stock matches that search.' : 'No stock yet. Press Add stock to make the first one.'}</td></tr>`;
    $$('#stocks-table .stock-edit').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        editStock(b.dataset.id);
      })
    );
    $$('#stocks-table .stock-view').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        viewStock(b.dataset.id);
      })
    );
    $$('#stocks-table tr.pick').forEach((tr) => tr.addEventListener('click', () => viewStock(tr.dataset.id)));
  } catch (err) {
    $('#stocks-msg').textContent = err.message;
  }
}

// One stock in read-only form: every item and size it holds, plus supplier credits.
async function viewStock(id) {
  try {
    const stock = await api('/stocks/' + encodeURIComponent(id));
    state.viewStock = stock;
    renderStockView();
    const dlg = $('#stock-view-dialog');
    if (dlg && !dlg.open) dlg.showModal();
  } catch (err) {
    toast(err.message, true);
  }
}

function stockReturnable(stock) {
  const out = [];
  for (const it of stock.items || []) {
    for (const s of it.skus || []) {
      const available = Math.max(0, Math.min(Number(s.stock_qty) || 0, Number(s.qty) || 0));
      if (available > 0) {
        out.push({ sku_id: s.id, available, label: it.custom_name + (s.size ? ' · ' + s.size : '') });
      }
    }
  }
  return out;
}

function renderStockView() {
  const stock = state.viewStock;
  const body = $('#stock-view-body');
  if (!stock || !body) return;
  $('#stock-view-title').textContent = 'Stock ' + (stock.number || '');
  const items = stock.items || [];
  const credits = stock.credits || [];
  const itemRows = items.length
    ? items
        .map((it) => {
          const sizes = (it.skus || [])
            .map(
              (s) =>
                `<span class="chip">${esc(s.size || 'Qty')}: received ${Number(s.stock_qty) || 0}, on hand ${Number(s.qty) || 0}</span>`
            )
            .join(' ');
          return `<tr>
            <td><strong>${esc(it.custom_name)}</strong>${it.brand ? '<br><span class="muted small">' + esc(it.brand) + '</span>' : ''}</td>
            <td class="small">${esc(it.item_type || '')}</td>
            <td class="num">${plain(it.marked_price)}</td>
            <td class="nowrap"><span class="mono small">${esc(it.cost_code || '')}</span>${it.cost !== undefined ? '<br><span class="muted small">' + plain(it.cost) + '</span>' : ''}</td>
            <td class="small">${sizes || '<span class="muted">No size</span>'}</td>
          </tr>`;
        })
        .join('')
    : '<tr><td colspan="5" class="muted">This stock has no items.</td></tr>';
  const creditHtml = credits.length
    ? `<h3 style="margin-top:14px">Supplier credits</h3>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Credit note</th><th>Date</th><th class="num">Value</th><th>Note</th></tr></thead>
        <tbody>${credits
          .map(
            (c) => `<tr><td class="mono">${esc(c.credit_no)}</td><td class="small muted">${esc((c.created_at || '').slice(0, 10))}</td><td class="num">${plain(c.amount)}</td><td class="small">${esc(c.note || '—')}</td></tr>`
          )
          .join('')}</tbody>
      </table></div>`
    : '';
  body.innerHTML = `
    <div class="grid3" style="gap:8px">
      <div><span class="muted small">Stock name</span><br><strong>${esc(stock.name || '—')}</strong></div>
      <div><span class="muted small">Supplier</span><br>${esc(stock.supplier || '—')}</div>
      <div><span class="muted small">Invoice no.</span><br>${esc(stock.invoice_no || '—')}</div>
      <div><span class="muted small">Date</span><br>${esc((stock.created_at || '').slice(0, 10))}</div>
      <div><span class="muted small">Pieces in this stock</span><br><strong>${Number(stock.pieces) || 0}</strong></div>
    </div>
    ${stock.note ? '<p class="muted small">' + esc(stock.note) + '</p>' : ''}
    <div class="table-wrap"><table class="list">
      <thead><tr><th>Item</th><th>Type</th><th class="num">Marked</th><th>Cost</th><th>Sizes</th></tr></thead>
      <tbody>${itemRows}</tbody>
    </table></div>
    ${creditHtml}`;
  $('#stock-view-edit')?.classList.toggle('hidden', !can('stocks.edit'));
  $('#stock-view-return')?.classList.toggle('hidden', !can('inventory.add') || !stockReturnable(stock).length);
}

async function returnToSupplier() {
  const stock = state.viewStock;
  if (!stock) return;
  const options = stockReturnable(stock);
  if (!options.length) return toast('No piece of this stock is left in the shop to return.', true);
  $('#stock-view-dialog')?.close();
  const rows = options
    .map(
      (o, i) => `<label>${esc(o.label)} <span class="muted small">(${o.available} can go back)</span>
        <input data-field="ret_${i}" type="number" min="0" max="${o.available}" step="1" value="0" /></label>`
    )
    .join('');
  const res = await openAsk({
    title: 'Return pieces to the supplier',
    html: `<p class="muted small">Stock ${esc(stock.number)} · ${esc(stock.supplier || 'No supplier')}. The returned pieces leave stock and a supplier credit note is made at cost.</p>
      <div class="grid2">${rows}</div>
      <label>Note <input data-field="note" placeholder="Optional, e.g. wrong size" /></label>`,
    okText: 'Return to supplier',
    validate: (v) => {
      let total = 0;
      for (let i = 0; i < options.length; i++) {
        const qty = Number(v['ret_' + i] || 0);
        if (!Number.isInteger(qty) || qty < 0) return 'Use whole pieces only.';
        if (qty > options[i].available) return options[i].label + ': only ' + options[i].available + ' can go back.';
        total += qty;
      }
      return total > 0 ? '' : 'Enter how many pieces go back to the supplier.';
    },
  });
  if (!res) return;
  const items = options
    .map((o, i) => ({ sku_id: o.sku_id, qty: Math.round(Number(res['ret_' + i] || 0)) }))
    .filter((x) => x.qty > 0);
  try {
    const data = await api('/stocks/' + encodeURIComponent(stock.id) + '/returns', {
      body: { items, note: String(res.note || '').trim() },
    });
    await loadStock();
    await loadStocks();
    await loadStockList();
    showResult({
      title: 'Supplier credit note',
      html: `<div class="totals">
          <div><span class="muted">Credit note</span><strong class="mono">${esc(data.credit.credit_no)}</strong></div>
          <div><span class="muted">Supplier</span><strong>${esc(data.credit.supplier || '—')}</strong></div>
          <div class="grand"><span>Credit value</span><strong>${money(data.credit.amount)}</strong></div>
        </div>
        <p class="muted small">${(data.credit.items || []).map((it) => esc(it.custom_name) + (it.size ? ' · ' + esc(it.size) : '') + ' × ' + it.qty).join('<br>')}</p>`,
    });
  } catch (err) {
    toast(err.message, true);
  }
}

async function editStock(id) {
  try {
    state.editStock = await api('/stocks/' + encodeURIComponent(id));
    renderStockEdit();
    const dlg = $('#stock-edit-dialog');
    if (dlg && !dlg.open) dlg.showModal();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderStockEdit() {
  const stock = state.editStock;
  const body = $('#stock-edit-body');
  if (!stock || !body) return;
  const items = stock.items || [];
  body.innerHTML = `
    <div class="grid3">
      <label>Stock name * <input data-stock="name" value="${esc(stock.name || '')}" /></label>
      <label>Supplier <input data-stock="supplier" value="${esc(stock.supplier || '')}" /></label>
      <label>Invoice no. <input data-stock="invoice_no" value="${esc(stock.invoice_no || '')}" /></label>
      <label>Note <input data-stock="note" value="${esc(stock.note || '')}" /></label>
    </div>
    ${
      items.length
        ? items
            .map((it) => {
              const mode = it.mode || 'sizes';
              return `<div class="stock-edit-item" data-product="${esc(it.id)}">
        <h4>${esc(it.custom_name)}</h4>
        <div class="grid3">
          <label>Name <input data-item="custom_name" value="${esc(it.custom_name || '')}" /></label>
          <label>Brand <input data-item="brand" value="${esc(it.brand || '')}" /></label>
          <label>Material <input data-item="material" value="${esc(it.material || '')}" /></label>
          <label>Origin <input data-item="origin" value="${esc(it.origin || '')}" /></label>
          <label>Marked price (Rs.) <input data-item="marked_price" inputmode="decimal" value="${it.marked_price ? moneyInput(it.marked_price) : ''}" /></label>
          ${can('costs.view') ? `<label>Cost (Rs.) <input data-item="cost" inputmode="decimal" value="${it.cost ? moneyInput(it.cost) : ''}" /></label>` : ''}
        </div>
        <div class="ship-mode-row">
          <label>Receive as <select data-item="mode">
            <option value="sizes" ${mode === 'sizes' ? 'selected' : ''}>Pieces for each size</option>
            <option value="qty" ${mode === 'qty' ? 'selected' : ''}>Simple quantity</option>
          </select></label>
        </div>
        ${
          mode === 'qty'
            ? `<label>Quantity <input data-item="qty" type="number" min="0" step="1" value="${it.skus?.[0]?.stock_qty ?? 0}" /></label>`
            : `<div class="size-grid">${(it.skus || [])
                .map(
                  (s) => `<label class="size-cell"><span>${esc(s.size || '—')}</span><input type="number" min="0" step="1" data-size="${esc(s.size)}" value="${s.stock_qty ?? 0}"></label>`
                )
                .join('')}</div>`
        }
      </div>`;
            })
            .join('')
        : '<p class="empty-tip">This stock has no items.</p>'
    }`;
  $$('#stock-edit-body [data-item="mode"]').forEach((sel) =>
    sel.addEventListener('change', () => {
      syncStockEditDraft();
      renderStockEdit();
    })
  );
}

function syncStockEditDraft() {
  const stock = state.editStock;
  const body = $('#stock-edit-body');
  if (!stock || !body) return;
  const val = (name) => body.querySelector('[data-stock="' + name + '"]')?.value ?? '';
  stock.name = val('name');
  stock.supplier = val('supplier');
  stock.invoice_no = val('invoice_no');
  stock.note = val('note');
  const cards = Array.from(body.querySelectorAll('.stock-edit-item'));
  for (const it of stock.items || []) {
    const card = cards.find((c) => c.dataset.product === it.id);
    if (!card) continue;
    const get = (name) => card.querySelector('[data-item="' + name + '"]')?.value ?? '';
    it.custom_name = get('custom_name');
    it.brand = get('brand');
    it.material = get('material');
    it.origin = get('origin');
    it.marked_price = get('marked_price');
    it.cost = get('cost');
    const modeSel = card.querySelector('[data-item="mode"]');
    if (modeSel) it.mode = modeSel.value === 'qty' ? 'qty' : 'sizes';
    if (it.mode === 'qty') {
      const qtyInput = card.querySelector('[data-item="qty"]');
      if (qtyInput) {
        const qty = Math.max(0, Math.round(Number(qtyInput.value) || 0));
        if (it.skus[0]) it.skus[0].stock_qty = qty;
        else it.skus = [{ size: '', stock_qty: qty }];
      }
    } else {
      card.querySelectorAll('[data-size]').forEach((el) => {
        const sku = (it.skus || []).find((s) => s.size === el.dataset.size);
        if (sku) sku.stock_qty = Math.max(0, Math.round(Number(el.value) || 0));
      });
    }
  }
}

async function saveStockEdit() {
  syncStockEditDraft();
  const stock = state.editStock;
  const msg = $('#stock-edit-msg');
  if (!stock) return;
  if (!String(stock.name || '').trim()) {
    msg.textContent = 'A stock name is needed.';
    return;
  }
  msg.textContent = '';
  const body = {
    name: stock.name,
    supplier: stock.supplier,
    invoice_no: stock.invoice_no,
    note: stock.note,
    items: (stock.items || []).map((it) => {
      const mode = it.mode === 'qty' ? 'qty' : 'sizes';
      return {
        id: it.id,
        custom_name: it.custom_name,
        brand: it.brand,
        material: it.material,
        origin: it.origin,
        marked_price: it.marked_price,
        ...(can('costs.view') ? { cost: it.cost } : {}),
        mode,
        ...(mode === 'qty'
          ? { qty: Math.max(0, Math.round(Number(it.skus?.[0]?.stock_qty) || 0)) }
          : {
              sizes: (it.skus || []).map((s) => ({
                size: s.size,
                qty: Math.max(0, Math.round(Number(s.stock_qty) || 0)),
              })),
            }),
      };
    }),
  };
  try {
    const res = await api('/stocks/' + encodeURIComponent(stock.id), { method: 'PATCH', body });
    $('#stock-edit-dialog').close();
    toast('Stock saved.');
    await loadStock();
    await loadStockList();
    await loadStocks();
    if ($('#stocks-msg')) $('#stocks-msg').textContent = 'Stock ' + (res.name || res.number) + ' saved.';
  } catch (err) {
    msg.textContent = err.message;
  }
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
$('#stock-hide-zero')?.addEventListener('change', (e) => {
  state.stockHideZero = e.target.checked;
  loadStock();
});
$('#stock-view-close')?.addEventListener('click', () => $('#stock-view-dialog')?.close());
$('#stock-view-edit')?.addEventListener('click', () => {
  const id = state.viewStock?.id;
  $('#stock-view-dialog')?.close();
  if (id) editStock(id);
});
$('#stock-view-return')?.addEventListener('click', returnToSupplier);
$('#stock-view-dialog')?.addEventListener('close', () => (state.viewStock = null));
$('#stocks-search')?.addEventListener('input', () => loadStockList());
$('#stocks-refresh')?.addEventListener('click', () => loadStockList());
$('#stock-edit-cancel')?.addEventListener('click', () => $('#stock-edit-dialog')?.close());
$('#stock-edit-save')?.addEventListener('click', saveStockEdit);
$('#stock-edit-dialog')?.addEventListener('close', () => (state.editStock = null));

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
  syncLabelPaperInputs();
  loadLabelLayouts();
  paintLabelFit();
}

const LABEL_PAPER_FIELDS = [
  ['label_w', '#lbl-w'],
  ['label_h', '#lbl-h'],
  ['label_paper', '#lbl-paper'],
  ['label_paper_w', '#lbl-paper-w'],
  ['label_paper_h', '#lbl-paper-h'],
  ['label_margin', '#lbl-margin'],
  ['label_gap', '#lbl-gap'],
  ['label_cols', '#lbl-cols'],
  ['label_font', '#lbl-font'],
  ['label_rotate', '#lbl-rotate'],
];

// Saved paper settings fill the inputs. Anything the role cannot change stays as saved.
function syncLabelPaperInputs() {
  for (const [key, sel] of LABEL_PAPER_FIELDS) {
    const el = $(sel);
    const val = state.settings?.[key];
    if (!el || val === undefined || val === null || val === '') continue;
    if (el.type === 'checkbox') el.checked = val === '1' || val === 'true' || val === true;
    else el.value = val;
  }
}

function labelPaperBody() {
  const body = {};
  for (const [key, sel] of LABEL_PAPER_FIELDS) {
    const el = $(sel);
    if (!el) continue;
    body[key] = el.type === 'checkbox' ? (el.checked ? '1' : '0') : String(el.value ?? '');
  }
  return body;
}

function labelConfig() {
  const num = (sel, fallback) => {
    const v = Number($(sel)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  const w = Math.max(1, num('#lbl-w', 2));
  const h = Math.max(1, num('#lbl-h', 2));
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
    { key: 'custom_name', label: 'Item name' },
    { key: 'marked_price', label: 'Marked price' },
    { key: 'sku_code', label: 'SKU code' },
    { key: 'barcode', label: 'Barcode' },
    { key: 'cost_code', label: 'Cost (code only)' },
    { key: 'size', label: 'Size' },
    { key: 'item_type', label: 'Item type' },
    { key: 'material', label: 'Material' },
    { key: 'brand', label: 'Brand' },
    { key: 'country_of_origin', label: 'Origin' },
    { key: 'stock_number', label: 'Stock number' },
    { key: 'business_name', label: 'Business name' },
  ];
  for (const f of state.fields) {
    if (f.show_on_label || f.app_key === 'labels') base.push({ key: 'custom:' + f.field_key, label: f.label, custom: f.field_key });
  }
  return base;
}

const LABEL_SIZES = {
  sm: { label: 'Small', pt: 7 },
  md: { label: 'Medium', pt: 8.5 },
  lg: { label: 'Large', pt: 10.5 },
  xl: { label: 'Extra large', pt: 13 },
};
const LABEL_FONTS = {
  sans: { label: 'Sans', css: 'system-ui, "Segoe UI", Arial, sans-serif' },
  serif: { label: 'Serif', css: 'Georgia, "Times New Roman", serif' },
  mono: { label: 'Mono', css: 'ui-monospace, Consolas, monospace' },
};

// Fields sit on a 12 x 8 grid. x, y, w and h are grid cells (0 based).
const LABEL_GRID = { cols: 12, rows: 8 };
const LABEL_ALIGNS = { left: 'Left', center: 'Center', right: 'Right' };
const LABEL_ICON_EDIT =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M13.5 6.5l3 3"/></svg>';

function clampCell(v, min, max, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function defaultLabelLayout() {
  return {
    id: 'default',
    name: 'Default layout',
    fields: [
      { key: 'custom_name', size: 'lg', font: 'sans', align: 'left', x: 0, y: 0, w: 12, h: 1 },
      { key: 'marked_price', size: 'lg', font: 'sans', align: 'left', x: 0, y: 1, w: 12, h: 1 },
      { key: 'barcode', size: 'md', font: 'sans', align: 'left', x: 0, y: 2, w: 12, h: 5 },
      { key: 'sku_code', size: 'md', font: 'mono', align: 'left', x: 0, y: 7, w: 6, h: 1 },
      { key: 'cost_code', size: 'sm', font: 'mono', align: 'right', x: 6, y: 7, w: 6, h: 1 },
    ],
  };
}

function cleanLabelFields(fields) {
  return (Array.isArray(fields) ? fields : [])
    .map((f) => {
      const key = String(f.key || '');
      const w = clampCell(f.w, 1, LABEL_GRID.cols, LABEL_GRID.cols);
      const h = clampCell(f.h, 1, LABEL_GRID.rows, key === 'barcode' ? 3 : 1);
      return {
        key,
        size: LABEL_SIZES[f.size] ? f.size : 'md',
        font: LABEL_FONTS[f.font] ? f.font : 'sans',
        align: LABEL_ALIGNS[f.align] ? f.align : 'left',
        x: Math.min(clampCell(f.x, 0, LABEL_GRID.cols - 1, 0), LABEL_GRID.cols - w),
        y: Math.min(clampCell(f.y, 0, LABEL_GRID.rows - 1, 0), LABEL_GRID.rows - h),
        w,
        h,
      };
    })
    .filter((f) => f.key);
}

// Layouts saved before 1.2 have an order only. Stack them on the grid, top to bottom.
function normalizeLabelLayouts(raw) {
  let list = raw;
  if (!Array.isArray(list)) {
    try {
      list = JSON.parse(raw || '[]');
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) list = [];
  const out = [];
  for (const l of list.slice(0, 5)) {
    if (!l || !l.id) continue;
    const rawFields = Array.isArray(l.fields) ? l.fields.slice() : [];
    const hasGrid = rawFields.some((f) => f && (f.x !== undefined || f.y !== undefined || f.w !== undefined || f.h !== undefined));
    let fields;
    if (hasGrid) fields = cleanLabelFields(rawFields);
    else {
      let row = 0;
      fields = cleanLabelFields(
        rawFields.map((f) => {
          const key = String(f.key || '');
          const h = key === 'barcode' ? 3 : 1;
          const y = Math.min(row, LABEL_GRID.rows - h);
          row = y + h;
          return { ...f, key, x: 0, y, w: key === 'barcode' ? 12 : 12, h };
        })
      );
    }
    if (!fields.length) continue;
    out.push({ id: String(l.id), name: String(l.name || 'Layout').trim() || 'Layout', fields });
  }
  const def = out.find((l) => l.id === 'default');
  if (!def) out.unshift(defaultLabelLayout());
  return out.slice(0, 5);
}

function loadLabelLayouts() {
  state.labelLayouts = normalizeLabelLayouts(state.settings.label_layouts || '');
  const active = state.settings.label_layout_id || 'default';
  state.labelActive = state.labelLayouts.some((l) => l.id === active) ? active : 'default';
}

function activeLabelLayout() {
  return (
    state.labelLayouts.find((l) => l.id === state.labelActive) ||
    state.labelLayouts.find((l) => l.id === 'default') ||
    defaultLabelLayout()
  );
}

function cloneLayout(layout) {
  return { id: layout.id, name: layout.name, fields: layout.fields.map((f) => ({ ...f })) };
}

function layoutFieldLabel(key) {
  return labelFieldDefs().find((f) => f.key === key)?.label || key;
}

function layoutFieldStyle(field, cfg) {
  const f = cleanLabelFields([field])[0] || field;
  let style = `grid-column:${f.x + 1} / span ${f.w};grid-row:${f.y + 1} / span ${f.h};text-align:${f.align};`;
  if (f.key !== 'barcode') {
    const size = (LABEL_SIZES[f.size]?.pt || 8.5) * (cfg?.font || 1);
    const font = LABEL_FONTS[f.font]?.css || LABEL_FONTS.sans.css;
    // The style sits inside a double-quoted HTML attribute, so use single quotes in CSS.
    style += `font-size:${size.toFixed(1)}pt;font-family:${font.replace(/"/g, "'")};`;
  }
  return style;
}

function labelFieldHtml(row, key, cfg) {
  if (key === 'business_name') {
    return cfg.businessName ? `<div class="l-business">${esc(cfg.businessName)}</div>` : '';
  }
  if (key === 'custom_name') return row.custom_name ? `<div class="l-name">${esc(row.custom_name)}</div>` : '';
  if (key === 'marked_price') return row.marked_price ? `<div class="l-price">${esc(row.marked_price)}</div>` : '';
  if (key === 'sku_code') return row.sku_code ? `<div class="l-code">${esc(row.sku_code)}</div>` : '';
  if (key === 'barcode') return row.sku_code ? `<div class="l-barcode">${barcodeSvg(row.sku_code)}</div>` : '';
  if (key === 'cost_code') return row.cost_code ? `<div class="l-meta">${esc(row.cost_code)}</div>` : '';
  if (key.startsWith('custom:')) {
    const fieldKey = key.slice(7);
    const def = labelFieldDefs().find((f) => f.custom === fieldKey);
    const value = row.custom?.[fieldKey] ?? row[fieldKey];
    return value ? `<div class="l-custom">${esc(def?.label || '')}: ${esc(value)}</div>` : '';
  }
  if (['item_type', 'material', 'size', 'brand', 'country_of_origin', 'stock_number'].includes(key)) {
    return row[key] ? `<div class="l-meta">${esc(row[key])}</div>` : '';
  }
  return '';
}

function paintLabelFieldOptions() {
  const draft = state.labelDraft;
  const input = $('#label-field-search');
  const box = $('#label-field-options');
  if (!draft || !input || !box) return;
  const q = input.value.trim().toLowerCase();
  const defs = labelFieldDefs().filter(
    (f) => !draft.fields.some((x) => x.key === f.key) && (!q || f.label.toLowerCase().includes(q) || f.key.toLowerCase().includes(q))
  );
  box.innerHTML = defs
    .map((f) => `<button type="button" class="scan-item" data-key="${esc(f.key)}"><span class="si-name">${esc(f.label)}</span></button>`)
    .join('');
  box.classList.toggle('hidden', !defs.length || !(document.activeElement === input || input.value.trim()));
  box.querySelectorAll('.scan-item').forEach((b) =>
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      input.value = '';
      input.blur();
      addDraftField(b.dataset.key);
    })
  );
}

function placeNewField(draft, key) {
  const h = key === 'barcode' ? 3 : 1;
  const used = draft.fields.map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h }));
  const clash = (x, y, w, hh) => used.some((o) => x < o.x + o.w && x + w > o.x && y < o.y + o.h && y + hh > o.y);
  for (let y = 0; y <= LABEL_GRID.rows - h; y++) if (!clash(0, y, 12, h)) return { x: 0, y, w: 12, h };
  for (let y = 0; y <= LABEL_GRID.rows - h; y++) for (let x = 0; x <= 6; x += 6) if (!clash(x, y, 6, h)) return { x, y, w: 6, h };
  for (let y = 0; y < LABEL_GRID.rows; y++) for (let x = 0; x < LABEL_GRID.cols; x++) if (!clash(x, y, 3, 1)) return { x, y, w: 3, h: 1 };
  return { x: 0, y: 0, w: 12, h };
}

function addDraftField(key) {
  const draft = state.labelDraft;
  if (!draft || draft.fields.some((f) => f.key === key)) return;
  const spot = placeNewField(draft, key);
  draft.fields.push({
    key,
    size: ['custom_name', 'marked_price'].includes(key) ? 'lg' : key === 'cost_code' ? 'sm' : 'md',
    font: ['sku_code', 'cost_code'].includes(key) ? 'mono' : 'sans',
    align: key === 'cost_code' ? 'right' : 'left',
    ...spot,
  });
  state.labelSelected = draft.fields.length - 1;
  renderLabelDraft();
}

function fieldPlaceText(f) {
  const align = f.align && f.align !== 'left' ? ' · ' + LABEL_ALIGNS[f.align].toLowerCase() : '';
  return `C${f.x + 1} R${f.y + 1} · ${f.w}×${f.h}${align}`;
}

function bindLabelCanvasDrag(draft, cfg) {
  const label = $('#des-label');
  if (!label) return;
  label.querySelectorAll('.l-field').forEach((el) => {
    const idx = Number(el.dataset.fieldIdx);
    if (!Number.isInteger(idx)) return;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.l-field-edit')) return;
      if (e.button !== undefined && e.button !== 0) return;
      const f = draft.fields[idx];
      if (!f) return;
      e.preventDefault();
      const resize = !!e.target.closest('.l-resize');
      const rect = label.getBoundingClientRect();
      const cw = rect.width / LABEL_GRID.cols;
      const ch = rect.height / LABEL_GRID.rows;
      if (!cw || !ch) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const grabX = (e.clientX - rect.left) / cw - f.x;
      const grabY = (e.clientY - rect.top) / ch - f.y;
      let moved = false;
      el.classList.add('dragging');
      try {
        el.setPointerCapture(e.pointerId);
      } catch {}
      const onMove = (ev) => {
        if (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2) moved = true;
        if (resize) {
          const w = clampCell((ev.clientX - rect.left) / cw - f.x, 1, LABEL_GRID.cols - f.x, f.w);
          const h = clampCell((ev.clientY - rect.top) / ch - f.y, 1, LABEL_GRID.rows - f.y, f.h);
          if (w !== f.w || h !== f.h) {
            f.w = w;
            f.h = h;
            el.style.gridColumn = `${f.x + 1} / span ${f.w}`;
            el.style.gridRow = `${f.y + 1} / span ${f.h}`;
          }
        } else {
          const x = clampCell((ev.clientX - rect.left) / cw - grabX, 0, LABEL_GRID.cols - f.w, f.x);
          const y = clampCell((ev.clientY - rect.top) / ch - grabY, 0, LABEL_GRID.rows - f.h, f.y);
          if (x !== f.x || y !== f.y) {
            f.x = x;
            f.y = y;
            el.style.gridColumn = `${f.x + 1} / span ${f.w}`;
            el.style.gridRow = `${f.y + 1} / span ${f.h}`;
          }
        }
      };
      const onUp = () => {
        el.classList.remove('dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (moved || state.labelSelected !== idx) {
          state.labelSelected = idx;
          renderLabelDraft();
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
    el.addEventListener('dblclick', (e) => {
      if (e.target.closest('.l-field-edit') || e.target.closest('.l-resize')) return;
      openLabelFieldDialog(idx);
    });
  });
  label.querySelectorAll('.l-field-edit').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      openLabelFieldDialog(Number(b.dataset.editIdx));
    })
  );
}

function openLabelFieldDialog(idx) {
  const draft = state.labelDraft;
  const field = draft?.fields[idx];
  const dlg = $('#label-field-dialog');
  if (!field || !dlg) return;
  state.labelEditIdx = idx;
  const isBar = field.key === 'barcode';
  $('#label-field-title').textContent = layoutFieldLabel(field.key);
  $('#lf-size').innerHTML = Object.entries(LABEL_SIZES)
    .map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`)
    .join('');
  $('#lf-font').innerHTML = Object.entries(LABEL_FONTS)
    .map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`)
    .join('');
  $('#lf-size').value = field.size || 'md';
  $('#lf-font').value = field.font || 'sans';
  $('#lf-size-label').classList.toggle('hidden', isBar);
  $('#lf-font-label').classList.toggle('hidden', isBar);
  $('#lf-style-note').textContent = isBar
    ? 'The barcode has no text size or font. It fills its box.'
    : 'The size and font apply to this field only.';
  $('#lf-x').value = field.x + 1;
  $('#lf-y').value = field.y + 1;
  $('#lf-w').value = field.w;
  $('#lf-h').value = field.h;
  $('#lf-msg').textContent = '';
  dlg.dataset.align = field.align || 'left';
  $$('#lf-align button').forEach((b) => b.classList.toggle('active', b.dataset.align === dlg.dataset.align));
  if (!dlg.open) dlg.showModal();
}

function bindLabelFieldDialog() {
  const dlg = $('#label-field-dialog');
  if (!dlg) return;
  $$('#lf-align button').forEach((b) =>
    b.addEventListener('click', () => {
      dlg.dataset.align = b.dataset.align;
      $$('#lf-align button').forEach((x) => x.classList.toggle('active', x === b));
    })
  );
  $('#lf-apply')?.addEventListener('click', () => {
    const draft = state.labelDraft;
    const f = draft?.fields[state.labelEditIdx];
    if (!f) return;
    const isBar = f.key === 'barcode';
    const w = clampCell($('#lf-w').value, 1, LABEL_GRID.cols, f.w);
    const h = clampCell($('#lf-h').value, 1, LABEL_GRID.rows, f.h);
    const x = Math.min(clampCell(Number($('#lf-x').value) - 1, 0, LABEL_GRID.cols - 1, f.x), LABEL_GRID.cols - w);
    const y = Math.min(clampCell(Number($('#lf-y').value) - 1, 0, LABEL_GRID.rows - 1, f.y), LABEL_GRID.rows - h);
    f.w = w;
    f.h = h;
    f.x = x;
    f.y = y;
    f.align = dlg.dataset.align || 'left';
    if (!isBar) {
      f.size = $('#lf-size').value;
      f.font = $('#lf-font').value;
    }
    dlg.close();
    renderLabelDraft();
  });
  dlg.addEventListener('close', () => {
    state.labelEditIdx = -1;
  });
}

function renderLabelDraft() {
  const draft = state.labelDraft;
  if (!draft) return;
  const cfg = labelConfig();
  const sel = $('#lbl-layout-select');
  if (sel) {
    sel.innerHTML =
      state.labelLayouts.map((l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('') +
      (!draft.id ? '<option value="">New layout (not saved)</option>' : '');
    sel.value = draft.id || '';
  }
  const nameInput = $('#lbl-layout-name');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = draft.name || '';
  const del = $('#lbl-layout-delete');
  if (del) del.classList.toggle('hidden', !draft.id || draft.id === 'default');
  const wrap = $('#label-selected-fields');
  if (wrap) {
    wrap.innerHTML = draft.fields.length
      ? draft.fields
          .map(
            (f, i) => `<span class="field-pick label-bubble${state.labelSelected === i ? ' selected' : ''}" data-idx="${i}">
        <span class="drag-handle" draggable="true" title="Drag to change the layer order" aria-label="Drag to change the layer order">⋮⋮</span>
        <span class="pick-name">${esc(layoutFieldLabel(f.key))}</span>
        <span class="pick-meta muted small">${esc(fieldPlaceText(f))}</span>
        <button type="button" class="label-edit-btn" data-edit-idx="${i}" title="Edit ${esc(layoutFieldLabel(f.key))}" aria-label="Edit ${esc(layoutFieldLabel(f.key))}">${LABEL_ICON_EDIT}</button>
        <button type="button" class="pick-remove" data-remove-field="${i}" title="Remove ${esc(layoutFieldLabel(f.key))}" aria-label="Remove ${esc(layoutFieldLabel(f.key))}">×</button>
      </span>`
          )
          .join('')
      : '<span class="field-pick empty">No field yet. Search above to add one.</span>';
    wrap.querySelectorAll('.label-bubble').forEach((b) => {
      const idx = Number(b.dataset.idx);
      b.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('.drag-handle')) return;
        state.labelSelected = idx;
        renderLabelDraft();
      });
      b.querySelector('[data-remove-field]')?.addEventListener('click', () => {
        draft.fields.splice(idx, 1);
        state.labelSelected = -1;
        renderLabelDraft();
      });
      b.querySelector('[data-edit-idx]')?.addEventListener('click', () => openLabelFieldDialog(idx));
      b.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = Number(e.dataTransfer.getData('text/plain'));
        const to = idx;
        if (!Number.isInteger(from) || from === to || from < 0 || from >= draft.fields.length) return;
        const [moved] = draft.fields.splice(from, 1);
        draft.fields.splice(to, 0, moved);
        renderLabelDraft();
      });
    });
    wrap.querySelectorAll('.drag-handle').forEach((h) =>
      h.addEventListener('dragstart', (e) => {
        const idx = Number(h.closest('.label-bubble').dataset.idx);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
      })
    );
  }
  paintLabelFieldOptions();
  const holder = $('#des-canvas');
  if (holder) {
    const row = sampleLabelRow();
    holder.innerHTML = `<div class="label grid-label designer-label" id="des-label" style="width:${cfg.wmm}mm;height:${cfg.hmm}mm">${
      draft.fields.length
        ? renderLayoutFields(row, draft.fields, cfg, { designer: true, selected: state.labelSelected })
        : '<span class="muted small designer-empty">Add a field above</span>'
    }</div>`;
    bindLabelCanvasDrag(draft, cfg);
  }
}

function loadDraftLayout(id) {
  const layout = state.labelLayouts.find((l) => l.id === id);
  if (!layout) return;
  state.labelDraft = cloneLayout(layout);
  renderLabelDraft();
}

function newLabelLayoutDraft() {
  if (state.labelLayouts.length >= 5) return toast('Five layouts are saved already. Delete one first.', true);
  const base = cloneLayout(state.labelDraft || activeLabelLayout());
  state.labelDraft = { id: '', name: '', fields: base.fields };
  renderLabelDraft();
  $('#lbl-layout-name')?.focus();
}

async function deleteDraftLayout() {
  const draft = state.labelDraft;
  if (!draft?.id || draft.id === 'default') return;
  const go = await openAsk({
    title: 'Delete this layout?',
    html: `<p>${esc(draft.name || 'This layout')} will be removed. This cannot be undone.</p>`,
    okText: 'Delete layout',
  });
  if (!go) return;
  const layouts = state.labelLayouts.filter((l) => l.id !== draft.id).map(cloneLayout);
  const active = state.labelActive === draft.id ? 'default' : state.labelActive;
  try {
    const res = await api('/label-layouts', { method: 'PUT', body: { layouts, active } });
    state.settings.label_layouts = JSON.stringify(res.layouts || layouts);
    state.settings.label_layout_id = res.active || active;
    loadLabelLayouts();
    state.labelDraft = cloneLayout(activeLabelLayout());
    renderLabelDraft();
    renderLabelPreview();
    toast('Layout deleted.');
  } catch (err) {
    toast(err.message, true);
  }
}

async function applyLabelSettings() {
  if (can('labels.manage')) {
    const draft = state.labelDraft;
    if (!draft) return;
    const name = String($('#lbl-layout-name')?.value || draft.name || '').trim();
    if (!name) return toast('Give this layout a name.', true);
    if (!draft.fields.length) return toast('Add at least one field to the label.', true);
    const layouts = state.labelLayouts.map(cloneLayout);
    let active = draft.id || 'default';
    if (draft.id) {
      const idx = layouts.findIndex((l) => l.id === draft.id);
      const next = { id: draft.id, name, fields: draft.fields.map((f) => ({ ...f })) };
      if (idx >= 0) layouts[idx] = next;
      else layouts.push(next);
    } else {
      if (layouts.length >= 5) return toast('Five layouts are saved already. Delete one first.', true);
      active = 'lay_' + Date.now().toString(36);
      layouts.push({ id: active, name, fields: draft.fields.map((f) => ({ ...f })) });
    }
    try {
      const res = await api('/label-layouts', { method: 'PUT', body: { layouts, active } });
      state.settings.label_layouts = JSON.stringify(res.layouts || layouts);
      state.settings.label_layout_id = res.active || active;
      loadLabelLayouts();
    } catch (err) {
      return toast(err.message, true);
    }
  }
  try {
    const res = await api('/label-paper', { method: 'PUT', body: labelPaperBody() });
    if (res.settings) state.settings = res.settings;
  } catch (err) {
    return toast(err.message, true);
  }
  state.labelDraft = null;
  paintLabelFit();
  renderLabelPreview();
  $('#label-settings-dialog').close();
  toast('Label and paper applied.');
}

function sampleLabelRow() {
  const custom = {};
  for (const f of state.fields) custom[f.field_key] = 'Sample';
  return {
    sku_code: '100001',
    custom_name: 'Slim fit chino',
    item_type: 'Trousers',
    material: 'Cotton',
    size: '32',
    brand: 'Acme',
    country_of_origin: 'Sri Lanka',
    marked_price: '2500.00',
    cost_code: 'FHJA',
    stock_number: 'S-000001',
    custom,
  };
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

function renderLayoutFields(row, fields, cfg, opts = {}) {
  return (fields || [])
    .map((f, i) => {
      const html = labelFieldHtml(row, f.key, cfg);
      if (!html) return '';
      const isBar = f.key === 'barcode';
      const selected = !!opts.designer && opts.selected === i;
      const cls = 'l-field' + (isBar ? ' l-barcode-field' : '') + (selected ? ' selected' : '');
      const tools = selected
        ? `<button type="button" class="l-field-edit" data-edit-idx="${i}" title="Edit ${esc(layoutFieldLabel(f.key))}" aria-label="Edit ${esc(layoutFieldLabel(f.key))}">${LABEL_ICON_EDIT}</button><span class="l-resize" title="Drag to resize" aria-hidden="true"></span>`
        : '';
      return `<div class="${cls}" data-field-idx="${i}" data-key="${esc(f.key)}" style="${layoutFieldStyle(f, cfg)}">${html}${tools}</div>`;
    })
    .join('');
}

// One label: the saved fields placed on the 12 x 8 grid.
function labelHtml(row, cfg) {
  return `<div class="label grid-label" style="width:${cfg.wmm}mm;height:${cfg.hmm}mm">${renderLayoutFields(
    row,
    activeLabelLayout().fields,
    cfg
  )}</div>`;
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
  paintLabelFit();
  const pages = total ? Math.ceil(total / cfg.perPage) : 0;
  d.innerHTML = `<div class="panel detail-panel">
    <div class="row between"><h3>Print preview</h3><span class="muted small">${total ? pages + ' page(s)' : ''}</span></div>
    <p class="muted small">The preview shows one page. Print from here, or open the preview window to zoom and check it.</p>
    <div id="sheet-holder">${
      total ? '<div class="sheet-scale" id="sheet-scale">' + sheetHtml() + '</div>' : '<p class="empty-tip">Add labels to see the sheet.</p>'
    }</div>
    <div class="row wrap" style="margin-top:10px">
      <button id="detail-print" class="primary">Print sheet</button>
      <button id="detail-open" class="ghost">Open preview window</button>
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
  * { box-sizing: border-box; }
  body { margin: 0; padding: 0 0 20px; background: #e9ebee; font-family: system-ui, "Segoe UI", Arial, sans-serif; }
  .sheet { background: #fff; display: grid; align-content: start; justify-content: start; margin: 0 auto; }
  .label { display: grid; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-template-rows: repeat(8, minmax(0, 1fr)); column-gap: 0.3mm; row-gap: 0.2mm; overflow: hidden; padding: 1.6mm; color: #000; border: 1px dashed #cfd4db; break-inside: avoid; }
  .label .l-field { min-width: 0; min-height: 0; overflow: hidden; line-height: 1.12; }
  .label .l-barcode-field { display: flex; }
  .label .l-barcode-field .l-barcode { width: 100%; height: 100%; min-height: 0; display: flex; }
  .label .l-barcode-field svg { display: block; width: 100%; height: 100%; min-height: 0; }
  .l-name { font-weight: 700; }
  .l-meta { color: #222; }
  .l-price { font-weight: 700; white-space: nowrap; }
  .l-code { letter-spacing: 0.06em; }
  .l-business { letter-spacing: 0.08em; text-transform: uppercase; color: #333; }
  .l-custom { line-height: 1.15; }
  .bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 10px; padding: 8px 12px; background: #fff; border-bottom: 1px solid #ccc; margin-bottom: 12px; }
  .bar button { padding: 7px 14px; border: 1px solid #1f6feb; border-radius: 8px; background: #1f6feb; color: #fff; font: inherit; cursor: pointer; }
  .bar span { font: 13px system-ui, sans-serif; color: #4a5260; }
  @media print { .bar { display: none; } body { background: #fff; padding: 0; } .label { border: none; } }`;
}

function openPreviewWindow() {
  if (!expandedLabels().length) return toast('Add labels first.', true);
  const win = window.open('', 'surgeLabelPreview', 'width=980,height=760,resizable=yes,scrollbars=yes');
  if (!win) return toast('The browser blocked the preview window.', true);
  win.document.open();
  win.document.write(
    '<!doctype html><meta charset="utf-8"><title>Label preview</title><style>' +
      sheetPrintCss() +
      '</style><div class="bar"><button onclick="window.print()">Print</button><span>' +
      expandedLabels().length +
      ' label(s)</span></div>' +
      sheetHtml() +
      '</div>'
  );
  win.document.close();
  win.focus();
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
  state.labelDraft = cloneLayout(activeLabelLayout());
  paintLabelFit();
  renderLabelDraft();
  const dlg = $('#label-settings-dialog');
  if (dlg && !dlg.open) dlg.showModal();
});
$('#lbl-settings-apply')?.addEventListener('click', applyLabelSettings);
$('#label-settings-dialog')?.addEventListener('close', () => {
  state.labelDraft = null;
  state.labelSelected = -1;
  const input = $('#label-field-search');
  if (input) input.value = '';
});
bindLabelFieldDialog();
['#lbl-w', '#lbl-h', '#lbl-margin', '#lbl-gap', '#lbl-cols', '#lbl-font', '#lbl-rotate'].forEach((sel) =>
  $(sel)?.addEventListener('input', () => {
    paintLabelFit();
    if (state.labelDraft) renderLabelDraft();
  })
);
$('#label-field-search')?.addEventListener('focus', paintLabelFieldOptions);
$('#label-field-search')?.addEventListener('input', paintLabelFieldOptions);
$('#label-field-search')?.addEventListener('blur', () => setTimeout(paintLabelFieldOptions, 160));
$('#lbl-layout-select')?.addEventListener('change', (e) => loadDraftLayout(e.target.value));
$('#lbl-layout-new')?.addEventListener('click', newLabelLayoutDraft);
$('#lbl-layout-delete')?.addEventListener('click', deleteDraftLayout);
$('#lbl-layout-name')?.addEventListener('input', (e) => {
  if (state.labelDraft) state.labelDraft.name = e.target.value;
});
$('#label-update-preview')?.addEventListener('click', async () => {
  if (state.labelTab === 'bulk' && state.bulkSelected.size) {
    try {
      await loadBulkRows();
    } catch (err) {
      $('#bulk-msg').textContent = err.message;
    }
  }
  renderLabelPreview();
  const has = expandedLabels().length > 0;
  if (has && window.matchMedia('(max-width: 1100px)').matches) {
    $('#detail')?.scrollIntoView({ block: 'nearest' });
  }
  toast(
    has
      ? 'Preview updated.'
      : state.labelTab === 'bulk' && !state.bulkSelected.size
        ? 'Tick at least one stock.'
        : 'Add labels to see the preview.'
  );
});

$('#lbl-new-item')?.addEventListener('click', newLabelItem);

attachScanSearch($('#lbl-search'), $('#lbl-results'), (row) => addToCart(row));

$('#bulk-all')?.addEventListener('click', () => {
  state.stocks.forEach((s) => state.bulkSelected.add(s.id));
  renderStockPickers();
  refreshBulkPreview();
});
$('#bulk-none')?.addEventListener('click', () => {
  state.bulkSelected.clear();
  renderStockPickers();
  refreshBulkPreview();
});

async function loadBulkRows() {
  const ids = [...state.bulkSelected];
  if (!ids.length) {
    state.bulkRows = [];
    return false;
  }
  const rows = await api('/labels/rows?stock_id=' + ids.join(','));
  const per = Math.max(0, Number($('#bulk-copies')?.value) || 1);
  state.bulkRows = rows.map((r) => ({ ...r, copies: r.copies * per }));
  $('#bulk-msg').textContent = state.bulkRows.length + ' line(s) from ' + ids.length + ' stock(s).';
  return true;
}

async function refreshBulkPreview() {
  if (state.labelTab !== 'bulk') return;
  try {
    if (state.bulkSelected.size) await loadBulkRows();
    else {
      state.bulkRows = [];
      $('#bulk-msg').textContent = 'Tick a stock to load its labels.';
    }
    renderLabelPreview();
  } catch (err) {
    $('#bulk-msg').textContent = err.message;
  }
}

$('#bulk-copies')?.addEventListener('change', refreshBulkPreview);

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
    const cards = [
      reportCard('Net sales', money(r.total), 'Sales and exchange replacements, less returns'),
      reportCard('Bills', String(r.bills), 'Closed sale bills'),
      reportCard('Pieces sold (net)', String(r.pieces), r.sold_pieces + ' sold · ' + r.returned_pieces + ' returned'),
      reportCard('Cash', money(r.cash)),
    ];
    if (r.card > 0) cards.push(reportCard('Card sales', money(r.card)));
    if (r.vouchers_count > 0) cards.push(reportCard('Vouchers issued', money(r.vouchers_issued), r.vouchers_count + ' voucher(s)'));
    if (r.returns_count > 0) cards.push(reportCard('Returns', money(r.returns_value), r.returns_count + ' bill(s) · ' + r.returns_pieces + ' piece(s)'));
    if (r.refund_paid > 0) cards.push(reportCard('Refunds paid', money(r.refund_paid), 'Money given back as cash'));
    if (r.discounts > 0) cards.push(reportCard('Discounts given', money(r.discounts)));
    $('#report-cards').innerHTML = cards.join('');
    $('#report-types').innerHTML = r.by_type.length
      ? r.by_type
          .map((t) => `<tr><td>${esc(t.item_type)}</td><td class="num">${t.pieces}</td><td class="num">${plain(t.revenue)}</td></tr>`)
          .join('')
      : '<tr><td colspan="3" class="muted">No sales on this day.</td></tr>';
    const usersEl = $('#report-users');
    if (usersEl) {
      usersEl.innerHTML = r.by_user && r.by_user.length
        ? r.by_user
            .map(
              (u) => `<tr><td>${esc(u.user_name)}</td><td>${u.method === 'card' ? 'Card' : 'Cash'}</td><td class="num">${u.bills}</td><td class="num">${plain(u.amount)}</td></tr>`
            )
            .join('')
        : '<tr><td colspan="4" class="muted">No payments on this day.</td></tr>';
    }
    $('#report-msg').textContent = '';
  } catch (err) {
    $('#report-msg').textContent = err.message;
  }
}

function customReportHtml(report) {
  if (!report) return '<p class="empty-tip">Pick a report and press Show report.</p>';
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
  if (!state.customReport) return toast('Show a report first.', true);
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

async function loadStockWatch() {
  const out = $('#stockwatch-out');
  if (!out) return;
  try {
    const d = await api('/reports/stock-watch');
    const table = (rows, cols, empty) =>
      rows.length
        ? `<div class="table-wrap"><table class="list"><thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}">${c.label}</th>`).join('')}</tr></thead><tbody>${rows
            .map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? 'num' : ''}">${c.render(r)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></div>`
        : `<p class="empty-tip">${empty}</p>`;
    const low = table(
      d.low,
      [
        { label: 'Code', render: (r) => `<span class="mono">${esc(r.code)}</span>` },
        { label: 'Item', render: (r) => esc([r.custom_name, r.brand, r.size].filter(Boolean).join(' · ')) },
        { label: 'Type', render: (r) => esc(r.item_type) },
        { label: 'On hand', num: true, render: (r) => String(r.qty) },
        { label: 'Marked', num: true, render: (r) => plain(r.marked_price) },
      ],
      'No item is at or below the low stock limit (' + d.low_limit + ').'
    );
    const slow = table(
      d.slow,
      [
        { label: 'Code', render: (r) => `<span class="mono">${esc(r.code)}</span>` },
        { label: 'Item', render: (r) => esc([r.custom_name, r.brand, r.size].filter(Boolean).join(' · ')) },
        { label: 'On hand', num: true, render: (r) => String(r.qty) },
        { label: 'Last sold', render: (r) => (r.last_sold ? esc(String(r.last_sold).slice(0, 10)) : '<span class="muted">Never</span>') },
      ],
      'No slow stock. Every item with stock sold in the last ' + d.days + ' days.'
    );
    out.innerHTML = `<h3>Low stock <span class="muted small">(limit ${d.low_limit} or less)</span></h3>${low}<h3 style="margin-top:16px">Slow stock <span class="muted small">(no sale in ${d.days} days)</span></h3>${slow}`;
    $('#stockwatch-msg').textContent = '';
  } catch (err) {
    out.innerHTML = '';
    $('#stockwatch-msg').textContent = err.message;
  }
}

function showReportTab(tab) {
  if (tab === 'dayclose' && !state.tenant?.features?.day_close) tab = 'overview';
  state.reportTab = tab;
  $$('#report-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.rep === tab));
  ['overview', 'custom', 'audit', 'dayclose', 'customers', 'stockwatch'].forEach((key) => $('#tab-rep-' + key)?.classList.toggle('hidden', key !== tab));
  if (tab === 'overview') runReport();
  if (tab === 'stockwatch') loadStockWatch();
  if (tab === 'custom') {
    if (!$('#custom-from').value) $('#custom-from').value = new Date().toISOString().slice(0, 10);
    if (!$('#custom-to').value) $('#custom-to').value = new Date().toISOString().slice(0, 10);
    runCustomReport();
  }
  if (tab === 'audit') loadAudit();
  if (tab === 'dayclose') {
    if (!$('#dc-date').value) $('#dc-date').value = new Date().toISOString().slice(0, 10);
    loadDayClose();
  }
  if (tab === 'customers') loadCustomers();
}

/* ------------------------------ day close ------------------------------- */

function diffText(diff) {
  if (!diff) return 'Balanced';
  return (diff > 0 ? 'Over ' : 'Short ') + plain(Math.abs(diff));
}

function renderDayClose(data) {
  const d = data;
  state.dcData = d;
  if ($('#dc-date')) $('#dc-date').value = d.date;
  const s = d.session;
  const closed = !d.open;
  const statusEl = $('#dc-status');
  if (statusEl) {
    statusEl.textContent = closed ? 'Closed' : 'Open';
    statusEl.classList.toggle('pill-closed', closed);
  }
  $('#dc-info').innerHTML = [
    reportCard('Expected cash in the drawer', money(d.expected_cash), 'Cash from bills less change given'),
    reportCard('Card payments', money(d.card_payments), 'Not in the cash drawer'),
    reportCard(
      'Day',
      closed ? 'Closed' : 'Open',
      closed
        ? 'Counted ' + money(s.counted_cash) + ' · ' + diffText(s.difference)
        : 'The till can sell while the day is open.'
    ),
  ].join('');
  if (closed && s) {
    $('#dc-counted').value = moneyInput(s.counted_cash);
    $('#dc-note').value = s.note || '';
  }
  ['#dc-counted', '#dc-note'].forEach((sel) => {
    const el = $(sel);
    if (el) el.readOnly = closed;
  });
  $('#dc-close')?.classList.toggle('hidden', closed);
  $('#dc-open')?.classList.toggle('hidden', !closed);
  $('#dc-history').innerHTML = d.history?.length
    ? d.history
        .map(
          (h) => `<tr>
        <td>${esc(h.date)}</td>
        <td class="small muted">${esc((h.opened_at || '').replace('T', ' ').slice(11, 16) || '—')}</td>
        <td class="small">${h.closed_at ? esc(h.closed_at.replace('T', ' ').slice(11, 16)) : '<span class="pill">Open</span>'}</td>
        <td class="num">${h.counted_cash === null || h.counted_cash === undefined ? '—' : plain(h.counted_cash)}</td>
        <td class="num">${h.expected_cash === null || h.expected_cash === undefined ? '—' : plain(h.expected_cash)}</td>
        <td class="num ${h.difference ? 'low' : ''}">${h.closed_at ? esc(diffText(h.difference || 0)) : '—'}</td>
        <td class="small muted">${esc(h.note || '—')}</td>
        <td class="small">${esc(h.closed_by_name || '—')}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="8" class="muted">No closed day yet.</td></tr>';
}

async function loadDayClose() {
  const date = $('#dc-date')?.value || new Date().toISOString().slice(0, 10);
  try {
    const data = await api('/reports/day-close?date=' + encodeURIComponent(date));
    $('#dc-msg').textContent = '';
    renderDayClose(data);
  } catch (err) {
    $('#dc-msg').textContent = err.message;
  }
}

async function submitDayClose() {
  const date = $('#dc-date')?.value || new Date().toISOString().slice(0, 10);
  const counted = String($('#dc-counted')?.value || '').trim();
  if (!counted) {
    $('#dc-msg').textContent = 'Type the cash counted in the drawer.';
    return;
  }
  try {
    const data = await api('/reports/day-close', {
      body: { date, counted_cash: counted, note: $('#dc-note')?.value || '' },
    });
    renderDayClose(data);
    $('#dc-msg').textContent = 'Day ' + date + ' closed. Difference: ' + diffText(data.session?.difference || 0) + '.';
    toast('Day closed.');
  } catch (err) {
    $('#dc-msg').textContent = err.message;
  }
}

/* ------------------------------ customers ------------------------------- */

async function loadCustomers() {
  const q = String($('#cust-search')?.value || '').trim();
  try {
    state.custList = await api('/customers' + (q ? '?q=' + encodeURIComponent(q) : ''));
    renderCustomerList();
  } catch (err) {
    $('#cust-msg').textContent = err.message;
  }
}

function renderCustomerList() {
  const el = $('#cust-list');
  if (!el) return;
  el.innerHTML = state.custList.length
    ? state.custList
        .map(
          (c) => `<button type="button" class="pick-row cust-row" data-id="${esc(c.id)}" style="width:100%;text-align:left;background:#fff">
        <span class="meta grow"><strong>${esc(c.name || 'Customer')}</strong>
        <span class="muted small">${esc(c.phone)} · ${c.bill_count} bill(s)${c.loyalty_open ? ' · credit open ' + money(c.loyalty_open) : ''}</span></span>
      </button>`
        )
        .join('')
    : `<p class="empty-tip">${$('#cust-search')?.value ? 'No customer matches that search.' : 'No customer yet. Add a phone number to a bill in the Sell screen.'}</p>`;
  $$('#cust-list .cust-row').forEach((b) => b.addEventListener('click', () => openCustomer(b.dataset.id)));
}

async function openCustomer(id) {
  const host = $('#cust-detail');
  if (!host) return;
  try {
    const d = await api('/customers/' + encodeURIComponent(id));
    const bills = d.bills || [];
    const loyalty = d.loyalty || [];
    host.innerHTML = `
      <div class="row between wrap">
        <div><h3 style="margin:0">${esc(d.customer.name || 'Customer')}</h3>
        <p class="muted small">${esc(d.customer.phone)} · ${bills.length} bill(s) · loyalty credit open ${money(d.loyalty_open)}</p></div>
      </div>
      <h3>Past bills</h3>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Bill</th><th>Date</th><th>Kind</th><th>Status</th><th class="num">Total</th></tr></thead>
        <tbody>${
          bills.length
            ? bills
                .map(
                  (b) => `<tr>
            <td class="mono">${esc(b.number || '(open)')}</td>
            <td class="small muted">${esc((b.closed_at || b.created_at || '').replace('T', ' ').slice(0, 16))}</td>
            <td>${b.kind === 'return' ? 'Return / exchange' : 'Sale'}</td>
            <td>${esc(b.status)}</td>
            <td class="num">${plain(b.total)}</td>
          </tr>`
                )
                .join('')
            : '<tr><td colspan="5" class="muted">No bills for this customer.</td></tr>'
        }</tbody>
      </table></div>
      <h3 style="margin-top:14px">Loyalty credit history</h3>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Code</th><th class="num">Value</th><th>State</th><th>From bill</th><th>Used on</th><th>Date</th></tr></thead>
        <tbody>${
          loyalty.length
            ? loyalty
                .map(
                  (l) => `<tr>
            <td class="mono">${esc(l.code)}</td>
            <td class="num">${plain(l.amount)}</td>
            <td>${esc(l.status)}</td>
            <td class="mono small">${esc(l.issued_bill || '—')}</td>
            <td class="mono small">${esc(l.redeemed_bill || '—')}</td>
            <td class="small muted">${esc((l.created_at || '').slice(0, 10))}</td>
          </tr>`
                )
                .join('')
            : '<tr><td colspan="6" class="muted">No loyalty credit yet.</td></tr>'
        }</tbody>
      </table></div>`;
  } catch (err) {
    host.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
  }
}

$$('#report-tabs .tab').forEach((b) => b.addEventListener('click', () => showReportTab(b.dataset.rep)));
$('#report-run')?.addEventListener('click', runReport);
$('#stockwatch-refresh')?.addEventListener('click', loadStockWatch);
$('#stk-start')?.addEventListener('click', async () => {
  const msg = $('#stk-msg');
  msg.textContent = '';
  try {
    state.stocktake = await api('/stocktakes', {
      body: { stock_id: $('#stk-stock')?.value || '', note: String($('#stk-note')?.value || '').trim() },
    });
    state.stkFilter = { q: '', type: '', mode: 'all' };
    if ($('#stk-note')) $('#stk-note').value = '';
    renderStocktakeDetail();
  } catch (err) {
    msg.textContent = err.message;
  }
});
$('#custom-run')?.addEventListener('click', runCustomReport);
$('#custom-print')?.addEventListener('click', printCustomReport);
$('#audit-refresh')?.addEventListener('click', loadAudit);
$('#audit-run')?.addEventListener('click', loadAudit);
$('#dc-date')?.addEventListener('change', () => {
  $('#dc-counted').value = '';
  $('#dc-note').value = '';
  loadDayClose();
});
$('#dc-close')?.addEventListener('click', submitDayClose);
$('#dc-open')?.addEventListener('click', async () => {
  const date = $('#dc-date')?.value || new Date().toISOString().slice(0, 10);
  const opened = await askDayOpen(date, 'Open the day again so the till can sell.');
  if (opened) {
    $('#dc-msg').textContent = 'Day ' + date + ' is open again.';
    loadDayClose();
  }
});
$('#cust-search-btn')?.addEventListener('click', loadCustomers);
$('#cust-search')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    loadCustomers();
  }
});

/* -------------------------------- admin ---------------------------------- */

const SETTING_FIELDS = [
  'business_name',
  'phone',
  'address',
  'default_discount',
  'marked_markup_pct',
  'exchange_days',
  'low_stock',
  'layaway_days',
  'loyalty_pct',
  'loyalty_min',
  'label_business_name',
  'printer_name',
  'printer_chars',
  'cost_cipher',
];

const RECEIPT_SHOW_OPTIONS = [
  ['bill_number', 'Bill number'],
  ['date', 'Date'],
  ['cashier', 'Cashier'],
  ['return_tag', 'Return / exchange tag'],
  ['items', 'Items'],
  ['unit_price', 'Unit price and quantity'],
  ['was_price', 'Discount %'],
  ['totals', 'Totals'],
  ['subtotal', 'Total line'],
  ['discount', 'Discount'],
  ['payable', 'Payable / refund line'],
  ['payments', 'Payments'],
  ['change', 'Change'],
  ['bill_barcode', 'Bill barcode'],
  ['loyalty', 'Loyalty credit'],
  ['vouchers', 'Vouchers'],
  ['tax_note', 'Tax note'],
  ['footer', 'Footer lines'],
];
const DEFAULT_RECEIPT_SHOW = Object.fromEntries(RECEIPT_SHOW_OPTIONS.map(([k]) => [k, true]));
const RECEIPT_LABEL_FIELDS = [
  ['bill', 'Bill label'],
  ['cashier', 'Cashier label'],
  ['subtotal', 'Total label'],
  ['discount', 'Discount label'],
  ['payable', 'Payable label'],
  ['change', 'Change label'],
  ['returned', 'Returned pieces label'],
  ['new_pieces', 'New pieces label'],
  ['refunded', 'Refunded label'],
];
const DEFAULT_RECEIPT_LABELS = {
  bill: 'Bill',
  cashier: 'Cashier',
  subtotal: 'Total',
  discount: 'Discount',
  payable: 'Payable',
  change: 'Change',
  returned: 'Returned pieces',
  new_pieces: 'New pieces',
  refunded: 'Refunded to customer',
};
const RECEIPT_STANDARD_FOOTER = 'Thank you. Exchange within 4 days with the receipt. Innerwear cannot be exchanged.';
const RECEIPT_TOKENS = [
  ['business_name', 'Business name'],
  ['address', 'Address'],
  ['phone', 'Phone'],
  ['bill_number', 'Bill number'],
  ['date', 'Date'],
  ['cashier', 'Cashier'],
  ['total', 'Total'],
  ['voucher_code', 'Voucher code'],
  ['voucher_amount', 'Voucher amount'],
];

function defaultReceiptDesign(settings) {
  const s = settings || {};
  return {
    width_mm: 60,
    font_px: 12,
    header_lines: ['{business_name}', '{address}', '{phone}'],
    footer_lines: [s.receipt_footer || RECEIPT_STANDARD_FOOTER],
    voucher_lines: ['Single use. Vouchers can be stacked. Unspent value becomes a new voucher.'],
    show: { ...DEFAULT_RECEIPT_SHOW },
    labels: { ...DEFAULT_RECEIPT_LABELS },
  };
}

function currentReceiptDesign() {
  const s = state.settings || {};
  const base = defaultReceiptDesign(s);
  let saved = {};
  try {
    saved = JSON.parse(s.receipt_design || '{}') || {};
  } catch {
    saved = {};
  }
  return {
    ...base,
    ...saved,
    show: { ...base.show, ...(saved.show || {}) },
    labels: { ...base.labels, ...(saved.labels || {}) },
    header_lines: Array.isArray(saved.header_lines) ? saved.header_lines.slice() : base.header_lines.slice(),
    footer_lines: Array.isArray(saved.footer_lines) ? saved.footer_lines.slice() : base.footer_lines.slice(),
    voucher_lines: Array.isArray(saved.voucher_lines) ? saved.voucher_lines.slice() : base.voucher_lines.slice(),
    width_mm: Number(saved.width_mm) || 60,
    font_px: Number(saved.font_px) || 12,
  };
}

function renderReceiptLines(kind, lines) {
  const wrap = $('#rd-' + kind + '-lines');
  if (!wrap) return;
  const rows = lines && lines.length ? lines : [''];
  wrap.innerHTML = rows
    .map(
      (line, i) =>
        `<div class="rd-line"><input data-rd-line="${kind}" value="${esc(line)}" placeholder="Line ${i + 1}" /><button type="button" class="ghost danger-text" data-rd-remove="${kind}" title="Remove line">×</button></div>`
    )
    .join('');
}

function collectReceiptDesign() {
  const panel = $('.receipt-panel');
  const design = currentReceiptDesign();
  design.width_mm = Math.min(200, Math.max(25, Number($('#rd-width')?.value) || 60));
  design.font_px = Math.min(30, Math.max(7, Number($('#rd-font')?.value) || 12));
  const lines = (kind) =>
    $$('[data-rd-line="' + kind + '"]')
      .map((el) => el.value)
      .filter((v) => String(v).trim() !== '');
  if (panel) {
    design.header_lines = lines('header');
    design.footer_lines = lines('footer');
    design.voucher_lines = lines('voucher');
    design.show = {};
    for (const [key] of RECEIPT_SHOW_OPTIONS) {
      const el = panel.querySelector('[data-rd-show="' + key + '"]');
      design.show[key] = el ? el.checked : true;
    }
    design.labels = {};
    for (const [key] of RECEIPT_LABEL_FIELDS) {
      const el = panel.querySelector('[data-rd-label="' + key + '"]');
      design.labels[key] = el ? el.value : DEFAULT_RECEIPT_LABELS[key];
    }
  }
  return design;
}

function previewSettingsFromBuilder() {
  const design = collectReceiptDesign();
  return {
    ...state.settings,
    receipt_design: JSON.stringify(design),
    tax_note: $('#rd-tax-note')?.value ?? state.settings.tax_note ?? '',
  };
}

function paintReceiptPreview() {
  const frame = $('#receipt-preview');
  try {
    frame?.contentWindow?.renderReceiptPreview?.(previewSettingsFromBuilder());
  } catch {
    /* the preview frame is not ready yet */
  }
}

function loadReceiptPreview() {
  const frame = $('#receipt-preview');
  if (!frame) return;
  if (!frame.dataset.loaded) {
    frame.dataset.loaded = '1';
    frame.addEventListener('load', () => paintReceiptPreview());
    frame.src = '/receipt.html?preview=1';
  } else {
    paintReceiptPreview();
  }
}

function bindReceiptBuilderInputs() {
  const panel = $('.receipt-panel');
  if (!panel) return;
  panel.querySelectorAll('input, select').forEach((el) => {
    if (el.dataset.rdBound === '1') return;
    el.dataset.rdBound = '1';
    el.addEventListener('input', paintReceiptPreview);
    el.addEventListener('change', paintReceiptPreview);
    if (el.dataset.rdLine) el.addEventListener('focus', () => (state.rdFocus = el));
  });
  panel.querySelectorAll('[data-rd-remove]').forEach((b) => {
    if (b.dataset.rdBound === '1') return;
    b.dataset.rdBound = '1';
    b.addEventListener('click', () => {
      const kind = b.dataset.rdRemove;
      const wrap = $('#rd-' + kind + '-lines');
      if (!wrap) return;
      const current = $$('#rd-' + kind + '-lines [data-rd-line]').map((el) => el.value);
      const idx = Array.from(wrap.children).indexOf(b.closest('.rd-line'));
      current.splice(idx, 1);
      renderReceiptLines(kind, current);
      bindReceiptBuilderInputs();
      paintReceiptPreview();
    });
  });
}

function addReceiptLine(kind) {
  const current = $$('[data-rd-line="' + kind + '"]').map((el) => el.value);
  current.push('');
  renderReceiptLines(kind, current);
  bindReceiptBuilderInputs();
  const inputs = $$('[data-rd-line="' + kind + '"]');
  inputs[inputs.length - 1]?.focus();
  paintReceiptPreview();
}

function renderReceiptBuilder() {
  const panel = $('.receipt-panel');
  if (!panel) return;
  const design = currentReceiptDesign();
  if ($('#rd-width')) $('#rd-width').value = design.width_mm;
  if ($('#rd-font')) $('#rd-font').value = design.font_px;
  if ($('#rd-tax-note')) $('#rd-tax-note').value = state.settings.tax_note || '';
  renderReceiptLines('header', design.header_lines);
  renderReceiptLines('footer', design.footer_lines);
  renderReceiptLines('voucher', design.voucher_lines);
  const showWrap = $('#rd-show');
  if (showWrap) {
    showWrap.innerHTML = RECEIPT_SHOW_OPTIONS.map(
      ([key, label]) =>
        `<label class="check rd-check"><input type="checkbox" data-rd-show="${key}" ${design.show[key] ? 'checked' : ''} /> <span>${esc(label)}</span></label>`
    ).join('');
  }
  const labelsWrap = $('#rd-labels');
  if (labelsWrap) {
    labelsWrap.innerHTML = RECEIPT_LABEL_FIELDS.map(
      ([key, label]) => `<label>${esc(label)} <input data-rd-label="${key}" value="${esc(design.labels[key] ?? '')}" /></label>`
    ).join('');
  }
  const tokens = $('#rd-tokens');
  if (tokens) {
    tokens.innerHTML = RECEIPT_TOKENS.map(
      ([key, label]) =>
        `<button type="button" class="token-btn" data-token="${key}"><span class="mono">{${key}}</span> ${esc(label)}</button>`
    ).join('');
  }
  bindReceiptBuilderInputs();
  loadReceiptPreview();
}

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

function fillSettingsForm(settings, skipReceipt = false) {
  const form = $('#settings-form');
  if (!form) return;
  SETTING_FIELDS.forEach((key) => {
    if (form.elements[key]) form.elements[key].value = settings[key] ?? '';
  });
  $('#cipher-input').type = 'password';
  $('#cipher-eye').textContent = 'View';
  if (!skipReceipt) renderReceiptBuilder();
}

async function loadAdmin() {
  if (!can('settings.manage')) return;
  try {
    const [settings, users, roles] = await Promise.all([api('/settings'), api('/users'), api('/roles')]);
    state.users = users;
    state.tenantRoles = roles;
    state.settings = { ...state.settings, ...settings };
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
      <td>${esc(u.role_name || u.role)}</td>
      <td>${u.has_totp ? 'yes' : 'no'}</td>
      <td class="num">${
        u.id === state.me?.id
          ? '<span class="muted small">Change it in My profile</span>'
          : `<button class="ghost user-reset" data-name="${esc(u.name)}">Reset password</button>`
      }</td>
    </tr>`
    )
    .join('');
  $$('.user-reset').forEach((b) =>
    b.addEventListener('click', () =>
      showResult({
        title: 'Reset password',
        html: `<p>To reset the password for <strong>${esc(b.dataset.name)}</strong>, contact Surge.</p>
          <p class="muted small">Surge sends a temporary password. The user chooses a new password at the next login.</p>`,
      })
    )
  );
}

function renderApprovers(users) {
  const wrap = $('#approver-list');
  if (!wrap) return;
  const approvers = users.filter((u) => u.can_approve);
  wrap.innerHTML = approvers
    .map(
      (u) => `<div class="pick-row">
      <span class="meta grow"><strong>${esc(u.name)} ${u.id === state.me?.id ? '(you)' : ''}</strong>
      <span class="muted small">${esc(u.username)} · ${esc(u.role)} · ${u.has_totp ? 'has an authenticator' : 'no authenticator'}</span></span>
      <button class="ghost reset-totp" data-id="${u.id}" data-name="${esc(u.name)}">New key</button>
    </div>`
    )
    .join('');
  $$('#approver-list .reset-totp').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'New approval key',
        html: `<p>Make a new approval key for ${esc(b.dataset.name)}? The old key in the authenticator app stops working.</p>`,
        okText: 'Make a new key',
      });
      if (!go) return;
      try {
        const res = await api('/users/' + b.dataset.id + '/totp', { method: 'POST', body: {} });
        setTotpOpen(true);
        showTotpSetup(res, b.dataset.name);
        await loadAdmin();
      } catch (err) {
        $('#totp-msg').textContent = err.message;
      }
    })
  );
}

const COPY_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';

function showTotpSetup(data, who) {
  const out = $('#totp-out');
  if (!out) return;
  out.innerHTML = `<p class="small">For <strong>${esc(who || 'you')}</strong>. Add this key to the authenticator app.</p>
    <div class="copy-field"><input readonly class="mono" value="${esc(data.secret)}" aria-label="Authenticator key" /><button class="copy-btn" type="button" data-copy="${esc(data.secret)}" data-copy-label="Key" title="Copy key" aria-label="Copy key">${COPY_ICON}</button></div>
    <p class="muted small">Or open this link on the phone:</p>
    <div class="copy-field"><input readonly class="mono" value="${esc(data.uri)}" aria-label="Authenticator link" /><button class="copy-btn" type="button" data-copy="${esc(data.uri)}" data-copy-label="Link" title="Copy link" aria-label="Copy link">${COPY_ICON}</button></div>`;
  $$('#totp-out .copy-btn').forEach((b) =>
    b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(b.dataset.copy);
        toast((b.dataset.copyLabel || 'Text') + ' copied.');
      } catch {
        const input = b.closest('.copy-field')?.querySelector('input');
        input?.select();
        toast('Copy the text by hand.', true);
      }
    })
  );
}

function setTotpOpen(open) {
  state.totpOpen = open;
  const btn = $('#totp-show');
  if (btn) btn.textContent = open ? 'Hide my code setup' : 'Show my code setup';
  if (!open) {
    const out = $('#totp-out');
    if (out) out.innerHTML = '';
    const msg = $('#totp-msg');
    if (msg) msg.textContent = '';
  }
}

/* Item types: the list is filtered as you type. Add and Edit open the same small pop-up. */
function renderTypes() {
  const wrap = $('#types-list');
  if (!wrap) return;
  const q = String(state.typeSearch || '').trim().toLowerCase();
  if (!state.types.length) {
    wrap.innerHTML = `<div class="types-empty"><p class="empty-tip">No item type yet. Press Add item type above to make the first one.</p></div>`;
    return;
  }
  const list = state.types.filter(
    (t) =>
      !q ||
      String(t.name).toLowerCase().includes(q) ||
      (t.sizes || []).some((s) => String(s).toLowerCase().includes(q))
  );
  wrap.innerHTML = list.length
    ? list
        .map(
          (t) => `<div class="type-row">
        <span class="type-main"><strong>${esc(t.name)}</strong>
          <span class="muted small">${esc((t.sizes || []).join(', '))}${t.exchangeable ? '' : ' · not exchangeable'}</span></span>
        <span class="row">
          <button class="ghost type-edit icon-btn" type="button" data-id="${esc(t.id)}" title="Edit item type" aria-label="Edit item type">${editBtnHtml('Edit')}</button>
          <button class="ghost danger-text type-del" type="button" data-id="${esc(t.id)}">Remove</button>
        </span>
      </div>`
        )
        .join('')
    : `<p class="empty-tip">No item type matches "${esc(state.typeSearch)}".</p>`;
  $$('#types-list .type-edit').forEach((b) =>
    b.addEventListener('click', () => openTypeDialog(state.types.find((t) => t.id === b.dataset.id)))
  );
  $$('#types-list .type-del').forEach((b) =>
    b.addEventListener('click', async () => {
      const t = state.types.find((x) => x.id === b.dataset.id);
      if (!t) return;
      const go = await openAsk({
        title: 'Remove ' + esc(t.name) + '?',
        html: '<p>An item type that items still use cannot be removed. This cannot be undone.</p>',
        okText: 'Remove item type',
      });
      if (!go) return;
      try {
        await api('/item-types/' + t.id, { method: 'DELETE' });
        await refreshTypes();
        $('#type-msg').textContent = 'Item type removed.';
      } catch (err) {
        $('#type-msg').textContent = err.message;
      }
    })
  );
}

async function refreshTypes() {
  const data = await api('/item-types');
  state.types = Array.isArray(data) ? data : [];
  renderTypes();
  const filter = $('#stock-type');
  if (filter) filter.dataset.filled = '';
  fillTypeFilter();
  if (state.invTab === 'add') renderShipItems();
}

async function openTypeDialog(type) {
  const t = type || null;
  const values = await openAsk({
    title: t ? 'Edit item type' : 'Add item type',
    html: `<label>Name * <input data-field="name" value="${esc(t?.name || '')}" placeholder="e.g. Trousers" /></label>
      <label>Sizes, comma separated * <input data-field="sizes" value="${esc((t?.sizes || []).join(', '))}" placeholder="28, 30, 32, 34" /></label>
      <label class="check"><input type="checkbox" data-field="exchangeable" ${!t || t.exchangeable ? 'checked' : ''} /> Exchangeable</label>`,
    okText: t ? 'Save item type' : 'Add item type',
    validate: (v) => {
      if (!String(v.name || '').trim()) return 'The item type needs a name.';
      const sizes = String(v.sizes || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!sizes.length) return 'Add at least one size.';
      return '';
    },
  });
  if (!values) return;
  const body = {
    name: String(values.name).trim(),
    sizes: String(values.sizes)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    exchangeable: !!values.exchangeable,
  };
  try {
    if (t) await api('/item-types/' + t.id, { method: 'PATCH', body });
    else await api('/item-types', { body });
    await refreshTypes();
    $('#type-msg').textContent = t ? 'Item type saved.' : 'Item type added.';
    toast(t ? 'Item type saved.' : 'Item type added.');
  } catch (err) {
    $('#type-msg').textContent = err.message;
  }
}

/* ------------------------------ tab layout ------------------------------- */

function layoutDraft() {
  if (!state.tabLayoutDraft) {
    const saved = savedTabOrder();
    state.tabLayoutDraft = {};
    for (const [group, def] of Object.entries(TAB_ORDER_META)) {
      const keys = Array.isArray(saved[group]) ? saved[group].slice() : [];
      for (const key of Object.keys(def.labels)) if (!keys.includes(key)) keys.push(key);
      state.tabLayoutDraft[group] = keys.filter((k) => def.labels[k]);
    }
  }
  return state.tabLayoutDraft;
}

function renderTabLayout() {
  const out = $('#tab-layout-out');
  if (!out) return;
  if (state.me?.role !== 'admin') {
    out.innerHTML = '<p class="empty-tip">Only the owner can change the tab layout.</p>';
    return;
  }
  const draft = layoutDraft();
  out.innerHTML = Object.entries(TAB_ORDER_META)
    .map(([group, def]) => {
      const keys = draft[group];
      return `<div class="layout-group"><h4>${esc(def.group)}</h4>
        <div class="layout-list" data-group="${group}">${keys
          .map(
            (key, i) => `<div class="layout-item">
          <span><strong>${i + 1}.</strong> ${esc(def.labels[key])}</span>
          <span class="row">
            <button class="ghost layout-move" type="button" data-group="${group}" data-key="${key}" data-dir="-1" ${i === 0 ? 'disabled' : ''} title="Move up" aria-label="Move up" data-testid="layout-up-${group}-${key}">↑</button>
            <button class="ghost layout-move" type="button" data-group="${group}" data-key="${key}" data-dir="1" ${i === keys.length - 1 ? 'disabled' : ''} title="Move down" aria-label="Move down" data-testid="layout-down-${group}-${key}">↓</button>
          </span>
        </div>`
          )
          .join('')}</div></div>`;
    })
    .join('');
  out.querySelectorAll('.layout-move').forEach((b) =>
    b.addEventListener('click', () => {
      const arr = draft[b.dataset.group];
      const i = arr.indexOf(b.dataset.key);
      const j = i + Number(b.dataset.dir);
      if (i < 0 || j < 0 || j >= arr.length) return;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      renderTabLayout();
    })
  );
}

async function saveTabLayout(order, doneText) {
  const msg = $('#layout-msg');
  try {
    const res = await api('/settings/tab-order', { method: 'PATCH', body: { order } });
    state.settings.tab_order = JSON.stringify(res.tab_order || order);
    state.tabLayoutDraft = null;
    applyTabOrder();
    renderTabLayout();
    if (msg) msg.textContent = doneText || 'Tab layout saved.';
    toast(doneText || 'Tab layout saved.');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    toast(err.message, true);
  }
}

function showAdminTab(tab) {
  if (tab === 'backups' && !can('backups.manage')) tab = 'shop';
  if (tab === 'layout' && state.me?.role !== 'admin') tab = 'shop';
  state.adminTab = tab;
  $$('#admin-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.adm === tab));
  ['shop', 'users', 'codes', 'types', 'backups', 'tills', 'layout'].forEach((key) =>
    $('#tab-adm-' + key)?.classList.toggle('hidden', key !== tab)
  );
  if (tab === 'types') state.typeSearch = $('#type-search')?.value || '';
  $('#type-msg') && ($('#type-msg').textContent = '');
  if (tab === 'backups') return loadBackups();
  if (tab === 'tills') return loadTills();
  if (tab === 'layout') return renderTabLayout();
  loadAdmin();
}

/* --------------------------------- tills --------------------------------- */

async function loadTills() {
  const input = $('#till-code');
  if (input) input.value = currentTill();
  const urls = $('#till-urls');
  const note = $('#till-net-note');
  try {
    const net = await api('/network');
    const list = (net.addresses || []).map((a) => 'http://' + a + ':' + net.port);
    if (urls) {
      urls.innerHTML = list.length
        ? list.map((u) => `<div class="url-row">${esc(u)}</div>`).join('')
        : '<div class="url-row muted">No network address found yet.</div>';
    }
    if (note) {
      note.textContent = list.length
        ? 'These addresses belong to this computer on the shop network. Keep this computer switched on while another till sells.'
        : 'Connect this computer to the shop network to get an address for the second till.';
    }
  } catch (err) {
    if (note) note.textContent = err.message;
  }
}

$('#till-save')?.addEventListener('click', () => {
  const raw =
    String($('#till-code')?.value || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 3) || 'A';
  try {
    localStorage.setItem('surge_till', raw);
  } catch {}
  if ($('#till-code')) $('#till-code').value = raw;
  $('#till-msg').textContent = 'Till code saved: ' + raw + '. New bills from this browser use ' + raw + '.';
  toast('Till code saved.');
});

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
    if ($('#backup-mode')) $('#backup-mode').value = d.mode === 'hourly' ? 'hourly' : 'daily';
    if ($('#backup-copy-dir') && document.activeElement !== $('#backup-copy-dir')) $('#backup-copy-dir').value = d.copy_dir || '';
    const note = $('#backup-copy-note');
    if (note) {
      note.textContent = d.copy_dir
        ? d.copy_error
          ? 'The last copy to the extra folder failed: ' + d.copy_error
          : d.copy_at
            ? 'Last copy to the extra folder: ' + backupTime(d.copy_at) + (d.copy_file ? ' · ' + d.copy_file : '')
            : 'The extra copy folder is set. Each new backup is copied there.'
        : 'Set an extra copy folder to send each backup to a USB drive or a network folder.';
    }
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

$('#backup-save')?.addEventListener('click', async () => {
  const msg = $('#backup-msg');
  try {
    const res = await api('/settings', {
      method: 'PATCH',
      body: { backup_mode: $('#backup-mode')?.value || 'daily', backup_copy_dir: String($('#backup-copy-dir')?.value || '').trim() },
    });
    state.settings = res.settings;
    msg.textContent = 'Backup settings saved.';
    loadBackups();
  } catch (err) {
    msg.textContent = err.message;
  }
});
$('#backup-copy')?.addEventListener('click', async () => {
  const msg = $('#backup-msg');
  msg.textContent = 'Copying…';
  try {
    const res = await api('/backups/copy', { body: {} });
    msg.textContent = 'Copied ' + res.copied.file + ' to ' + res.copied.to;
    loadBackups();
  } catch (err) {
    msg.textContent = err.message;
  }
});

$$('#admin-tabs .tab').forEach((b) => b.addEventListener('click', () => showAdminTab(b.dataset.adm)));
$('#layout-save')?.addEventListener('click', () => {
  if (state.me?.role !== 'admin') return;
  saveTabLayout(layoutDraft(), 'Tab layout saved.');
});
$('#layout-reset')?.addEventListener('click', async () => {
  if (state.me?.role !== 'admin') return;
  const go = await openAsk({
    title: 'Reset the tab layout?',
    html: '<p>Every app tab bar goes back to its original order.</p>',
    okText: 'Reset layout',
  });
  if (!go) return;
  const order = Object.fromEntries(Object.entries(TAB_ORDER_DEFAULTS).map(([k, v]) => [k, v.slice()]));
  saveTabLayout(order, 'Tab layout reset to default.');
});

$('#settings-edit')?.addEventListener('click', () => {
  setSettingsLock(false);
  $('#settings-msg').textContent = 'Edit the values, then press Save.';
});
$('#settings-cancel')?.addEventListener('click', async () => {
  const settings = await api('/settings').catch(() => state.settings);
  state.settings = { ...state.settings, ...settings };
  fillSettingsForm(settings, true);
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
    fillSettingsForm(res.settings, true);
    setSettingsLock(true);
    $('#settings-msg').textContent = 'Settings saved.';
    toast('Settings saved.');
  } catch (err) {
    $('#settings-msg').textContent = err.message;
  }
});

$('#rd-tokens')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-token]');
  if (!btn) return;
  const token = '{' + btn.dataset.token + '}';
  let input = state.rdFocus;
  if (!input || !document.body.contains(input)) input = $('#rd-header-lines [data-rd-line]');
  if (!input) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, start) + token + input.value.slice(end);
  const pos = start + token.length;
  input.focus();
  input.setSelectionRange?.(pos, pos);
  state.rdFocus = input;
  paintReceiptPreview();
});
$('#rd-add-header')?.addEventListener('click', () => addReceiptLine('header'));
$('#rd-add-footer')?.addEventListener('click', () => addReceiptLine('footer'));
$('#rd-add-voucher')?.addEventListener('click', () => addReceiptLine('voucher'));
$('#receipt-save')?.addEventListener('click', async () => {
  const msg = $('#receipt-msg');
  const design = collectReceiptDesign();
  const taxNote = $('#rd-tax-note')?.value ?? state.settings.tax_note ?? '';
  try {
    const res = await api('/settings', {
      method: 'PATCH',
      body: { receipt_design: JSON.stringify(design), tax_note: taxNote },
    });
    state.settings = res.settings;
    msg.textContent = 'Receipt saved.';
    toast('Receipt saved.');
    paintReceiptPreview();
  } catch (err) {
    msg.textContent = err.message;
  }
});
$('#printer-test')?.addEventListener('click', async () => {
  const msg = $('#printer-test-msg');
  if (msg) msg.textContent = 'Sending…';
  try {
    await api('/print/test', { body: {} });
    if (msg) msg.textContent = 'Test page sent.';
    toast('Test page sent to the printer.');
  } catch (err) {
    if (msg) msg.textContent = err.message;
    toast(err.message, true);
  }
});

$('#cipher-eye')?.addEventListener('click', () => {
  const input = $('#cipher-input');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  $('#cipher-eye').textContent = show ? 'Hide' : 'View';
});

$('#type-new')?.addEventListener('click', () => openTypeDialog());
$('#type-search')?.addEventListener('input', () => {
  state.typeSearch = $('#type-search').value;
  renderTypes();
});
$('#type-search')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    state.typeSearch = $('#type-search').value;
    renderTypes();
  }
});

$('#user-new')?.addEventListener('click', async () => {
  const values = await openAsk({
    title: 'Add user',
    html: `<div class="grid2">
        <label>Username (the login) * <input data-field="username" /></label>
        <label>Name * <input data-field="name" /></label>
      </div>
      <label>Role <select data-field="role">
        ${state.tenantRoles.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}
      </select></label>
      <label>First password * <input data-field="password" type="password" /></label>
      <p class="muted small">The role sets what this user can do. Change it in the platform console under Roles.</p>`,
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
  if (state.totpOpen) {
    setTotpOpen(false);
    return;
  }
  try {
    const data = await api('/users/me/totp');
    setTotpOpen(true);
    showTotpSetup(data, state.me?.name);
  } catch (err) {
    $('#totp-msg').textContent = err.message;
  }
});

/* ------------------------------- platform -------------------------------- */

const APPS_FALLBACK = [
  { key: 'inventory', name: 'Inventory', blurb: 'Products, SKUs, stock and the stock ledger. Works on its own.' },
  { key: 'pos', name: 'POS', blurb: 'Sell, bills, returns, vouchers and reports. Needs Inventory.' },
  { key: 'labels', name: 'Labels', blurb: 'Make label sheets from a CSV and print them on any printer.' },
];

function isLocalTenant(t) {
  return !!t && !!state.platformTenant && t.id === state.platformTenant.id;
}

function platformApps() {
  return state.platformApps.length ? state.platformApps : APPS_FALLBACK;
}

async function loadTenants() {
  try {
    if (!state.platformApps.length) state.platformApps = await platformApi('/apps').catch(() => []);
    if (!state.platformTenant) state.platformTenant = (await platformApi('/me').catch(() => ({}))).tenant || null;
    state.tenants = await platformApi('/tenants');
    state.shopUsers = await platformApi('/shop-users').catch(() => []);
    if (!state.platformRoles.length || state.platformTab === 'roles' || state.platformTab === 'tenants') await refreshPlatformRoles();
    if (state.editTenant?.id) state.editTenant = state.tenants.find((t) => t.id === state.editTenant.id) || null;
    if (state.platformTab === 'overview') renderPlatformOverview();
    if (state.platformTab === 'tenants') {
      renderTenantList();
      renderTenantEdit();
    }
    if (state.platformTab === 'data') renderDataPanel();
    if (state.platformTab === 'roles') renderRolesPanel();
  } catch (err) {
    toast(err.message, true);
  }
}

function showPlatTab(tab) {
  state.platformTab = tab;
  $$('#plat-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['overview', 'tenants', 'data', 'roles'].forEach((k) => $('#plat-' + k)?.classList.toggle('hidden', k !== tab));
  const sub = $('#plat-sub');
  if (sub) {
    sub.textContent =
      tab === 'overview'
        ? 'How the platform stands.'
        : tab === 'tenants'
          ? 'Tenants on this platform.'
          : tab === 'roles'
            ? 'What each user role can do.'
            : 'Pick a tenant to see its data and delete test records.';
  }
  $('#tenant-new')?.classList.toggle('hidden', tab !== 'tenants');
  if (tab === 'data') {
    const el = $('#plat-data');
    if (el) el.innerHTML = '<div class="panel"><p class="muted small">Reading the data…</p></div>';
  }
  loadTenants();
}

$$('#plat-tabs .tab').forEach((b) => b.addEventListener('click', () => showPlatTab(b.dataset.tab)));

/* roles: the super admin sets what each user role can do */

async function refreshPlatformRoles() {
  const data = await platformApi('/roles');
  state.platformRoles = data.roles || [];
  state.platformPermissions = data.permissions || [];
}

function renderRolesPanel() {
  const el = $('#plat-roles');
  if (!el) return;
  el.innerHTML = `
    <div class="panel">
      <div class="row between wrap">
        <div>
          <h2 style="margin:0">Roles</h2>
          <p class="muted small">Pick what each role can do. Each shop user has one role.</p>
        </div>
        <div class="row wrap">
          <input id="new-role-name" placeholder="New role name" autocomplete="off" />
          <button id="new-role-add" class="primary" type="button">Add role</button>
        </div>
      </div>
      <p id="roles-msg" class="msg"></p>
    </div>
    ${state.platformRoles
      .map(
        (role) => `<div class="panel role-card" data-role="${esc(role.id)}">
        <div class="row between wrap">
          <label class="grow">Role name <input data-role-name value="${esc(role.name)}" /></label>
          <span class="pill">${role.builtin ? 'built in' : 'custom'}</span>
          ${role.builtin ? '' : `<button class="ghost danger-text role-del" data-id="${esc(role.id)}" type="button">Delete role</button>`}
        </div>
        <div class="perm-grid">
          ${state.platformPermissions
            .map(
              (p) => `<label class="check perm-check"><input type="checkbox" data-perm="${esc(p.key)}" ${
                role.permissions.includes('*') || role.permissions.includes(p.key) ? 'checked' : ''
              } /> <span><strong>${esc(p.label)}</strong><br><span class="muted small">${esc(p.help)}</span></span></label>`
            )
            .join('')}
        </div>
        <div class="row dialog-actions"><button class="primary role-save" data-id="${esc(role.id)}" type="button">Save role</button></div>
      </div>`
      )
      .join('')}`;
  $('#new-role-add')?.addEventListener('click', async () => {
    const name = String($('#new-role-name')?.value || '').trim();
    const msg = $('#roles-msg');
    if (!name) {
      msg.textContent = 'Type a role name first.';
      return;
    }
    try {
      await platformApi('/roles', { body: { name, permissions: [] } });
      await loadTenants();
      toast('Role added. Pick its permissions.');
    } catch (err) {
      msg.textContent = err.message;
    }
  });
  $$('#plat-roles .role-save').forEach((b) =>
    b.addEventListener('click', async () => {
      const card = b.closest('.role-card');
      const body = {
        name: card.querySelector('[data-role-name]').value,
        permissions: $$('#plat-roles .role-card[data-role="' + b.dataset.id + '"] [data-perm]')
          .filter((c) => c.checked)
          .map((c) => c.dataset.perm),
      };
      try {
        await platformApi('/roles/' + encodeURIComponent(b.dataset.id), { method: 'PATCH', body });
        await loadTenants();
        toast('Role saved.');
      } catch (err) {
        $('#roles-msg').textContent = err.message;
      }
    })
  );
  $$('#plat-roles .role-del').forEach((b) =>
    b.addEventListener('click', async () => {
      const role = state.platformRoles.find((r) => r.id === b.dataset.id);
      const go = await openAsk({
        title: 'Delete this role?',
        html: `<p>${esc(role?.name || 'This role')} will be removed. A role that users still have cannot be deleted.</p>`,
        okText: 'Delete role',
      });
      if (!go) return;
      try {
        await platformApi('/roles/' + encodeURIComponent(b.dataset.id), { method: 'DELETE' });
        await loadTenants();
        toast('Role deleted.');
      } catch (err) {
        $('#roles-msg').textContent = err.message;
      }
    })
  );
}

/* overview: counts, the tenant list and the app list */

function renderPlatformOverview() {
  const el = $('#plat-overview');
  if (!el) return;
  const tenants = state.tenants || [];
  const active = tenants.filter((t) => t.status === 'active').length;
  const local = tenants.find(isLocalTenant);
  const rows = tenants.length
    ? tenants
        .map(
          (t) => `<tr class="pick" data-id="${esc(t.id)}">
        <td>${esc(t.name)}${isLocalTenant(t) ? ' <span class="chip">this PC</span>' : ''}</td>
        <td>${esc(t.apps.join(', ') || '—')}</td>
        <td><span class="pill">${esc(t.status)}</span></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="3" class="muted">No tenants yet. Open Tenants to make the first one.</td></tr>';
  el.innerHTML = `
    <div class="panel">
      <div class="cards">
        <div class="card"><div class="label">Tenants</div><div class="value">${tenants.length}</div></div>
        <div class="card"><div class="label">Active</div><div class="value">${active}</div></div>
        <div class="card"><div class="label">Suspended</div><div class="value">${tenants.length - active}</div></div>
        <div class="card"><div class="label">On this PC</div><div class="value" style="font-size:16px">${esc(local?.name || '—')}</div></div>
      </div>
      <div class="table-wrap">
        <table class="list">
          <thead><tr><th>Business</th><th>Apps</th><th>Status</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="muted small">Press a tenant to open it in Tenants.</p>
    </div>
    <div class="panel">
      <h2>Apps</h2>
      <div class="types-list">
        ${platformApps()
          .map(
            (a) => `<div class="type-row"><span class="type-main"><strong>${esc(a.name)}</strong>
            <span class="muted small">${esc(a.blurb || '')}${a.needs && a.needs.length ? ' Needs ' + esc(a.needs.join(', ')) + '.' : ''}</span></span></div>`
          )
          .join('')}
      </div>
    </div>`;
  $$('#plat-overview tr.pick').forEach((tr) => tr.addEventListener('click', () => openTenant(tr.dataset.id)));
}

/* tenants list. No tenant is open until one is pressed. */

function renderTenantList() {
  const tbody = $('#tenant-table');
  if (!tbody) return;
  const q = String(state.tenantSearch || '').trim().toLowerCase();
  const list = (state.tenants || []).filter(
    (t) => !q || t.name.toLowerCase().includes(q) || String(t.code || '').toLowerCase().includes(q)
  );
  tbody.innerHTML = list.length
    ? list
        .map(
          (t) => `<tr class="pick" data-id="${esc(t.id)}">
        <td>${esc(t.name)}${isLocalTenant(t) ? ' <span class="chip">this PC</span>' : ''}</td>
        <td class="mono">${esc(t.code)}</td>
        <td>${esc(t.apps.join(', ') || '—')}</td>
        <td><span class="pill">${esc(t.status)}</span></td>
        <td class="num"><button class="ghost edit-tenant" type="button" data-id="${esc(t.id)}">Open</button></td>
      </tr>`
        )
        .join('')
    : `<tr><td colspan="5" class="muted">${
        state.tenants.length ? 'No tenant matches that search.' : 'No tenants yet. Press New tenant to make the first one.'
      }</td></tr>`;
  $$('#tenant-table .edit-tenant').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      openTenant(b.dataset.id);
    })
  );
  $$('#tenant-table tr.pick').forEach((tr) => tr.addEventListener('click', () => openTenant(tr.dataset.id)));
}

function openTenant(id) {
  const t = state.tenants.find((x) => x.id === id);
  if (!t) return;
  state.editTenant = t;
  renderTenantEdit();
  const dlg = $('#tenant-dialog');
  if (dlg && !dlg.open) dlg.showModal();
}

function closeTenantEdit() {
  const dlg = $('#tenant-dialog');
  if (dlg?.open) dlg.close();
  state.editTenant = null;
  const host = $('#tenant-edit-panel');
  if (host) host.innerHTML = '';
}

$('#tenant-search')?.addEventListener('input', () => {
  state.tenantSearch = $('#tenant-search').value;
  renderTenantList();
});

/* one tenant: tabs for General settings, Custom fields and Users */

function renderTenantEdit() {
  const host = $('#tenant-edit-panel');
  if (!host) return;
  const t = state.editTenant;
  if (!t) {
    host.innerHTML = '';
    return;
  }
  const isNew = !t.id;
  const title = $('#tenant-dialog-title');
  if (title) title.textContent = isNew ? 'New tenant' : t.name || 'Tenant';
  host.innerHTML = `
    <div class="tenant-section" id="tenant-tab-general">${tenantGeneralHtml(t)}</div>
    ${
      isNew
        ? ''
        : `<div class="tenant-section" id="tenant-tab-fields">${tenantFieldsHtml(t)}</div>
    <div class="tenant-section" id="tenant-tab-users">${tenantUsersHtml(t)}</div>`
    }`;
  bindTenantGeneral();
  bindTenantFields();
  bindTenantUsers();
}

function tenantGeneralHtml(t) {
  const isNew = !t.id;
  const apps = platformApps();
  return `
    <div class="panel">
      <form id="tenant-form" class="form">
        <div class="grid2" style="gap:8px">
          <label>Business name * <input name="name" value="${esc(t.name || '')}" required /></label>
          <label>Tenant code <input name="code" value="${esc(t.code || '')}" ${isNew ? '' : 'readonly'} placeholder="Automatic" /></label>
        </div>
        <label>Business address <input name="address" value="${esc((t.settings && t.settings.address) || '')}" /></label>
        <div class="grid2" style="gap:8px">
          <label>Contact name <input name="contact_name" value="${esc(t.contact_name || '')}" /></label>
          <label>Contact phone <input name="contact_phone" value="${esc(t.contact_phone || '')}" /></label>
        </div>
        <label>Contact email <input name="contact_email" value="${esc(t.contact_email || '')}" /></label>
        <label>Sell screen title <input name="pos_title" value="${esc((t.settings && t.settings.pos_title) || '')}" placeholder="Surge Point of Sales" /></label>
        ${
          isNew
            ? ''
            : `<label>Status <select name="status">
            <option value="active" ${t.status === 'active' ? 'selected' : ''}>Active</option>
            <option value="suspended" ${t.status === 'suspended' ? 'selected' : ''}>Suspended</option>
          </select></label>`
        }
        <label>Notes <input name="notes" value="${esc(t.notes || '')}" /></label>
        <div>
          <span class="muted small">Features for this tenant</span>
          <div class="grid2" style="gap:6px;margin-top:6px">
            <label class="check"><input type="checkbox" name="feat_day_close" ${t.settings?.day_close !== false ? 'checked' : ''}/> Day close, open and reopen control <span class="tip" title="On for every shop by default. The Reports app gets a Day close tab: close the day with a cash count, and open it again when the shop sells later. While the day is closed the till cannot sell until someone opens the day. The owner opens it without a code; a manager uses their own code; a cashier needs the code of the owner or a manager.">i</span></label>
            <label class="check"><input type="checkbox" name="feat_icon_buttons" ${t.settings?.icon_buttons ? 'checked' : ''}/> Icon-only Edit buttons <span class="tip" title="When on, Edit buttons across the shop show a pen icon only. When off, they keep the word Edit.">i</span></label>
          </div>
        </div>
        <div>
          <span class="muted small">Apps for this tenant
            <span class="tip" title="POS needs Inventory. The business name, address and phone fill the shop's Shop info until the owner saves their own values.">i</span>
          </span>
          <div class="grid2" style="gap:6px;margin-top:6px">
            ${apps
              .map(
                (a) =>
                  `<label class="check"><input type="checkbox" data-app="${esc(a.key)}" ${(t.apps || []).includes(a.key) ? 'checked' : ''}/> ${esc(a.name)}</label>`
              )
              .join('')}
          </div>
        </div>
        <button class="primary" type="submit">${isNew ? 'Make tenant' : 'Save tenant'}</button>
      </form>
      <p id="tenant-form-msg" class="msg"></p>
    </div>`;
}

// Shop users live with the tenant's own data. Only the tenant on this PC has users here.
function tenantUsersHtml(t) {
  if (!isLocalTenant(t)) {
    return `
      <div class="panel">
        <p class="empty-tip">${esc(t.name)} has no shop users on this PC. Only the tenant that runs on this PC keeps its shop users here.</p>
      </div>`;
  }
  const users = state.shopUsers || [];
  return `
    <div class="panel">
      <div class="row between">
        <span class="tip" title="Add or remove a shop user, change their role or set a new password here. Give the temporary password to the user; they choose their own in My profile.">i</span>
        <button id="platform-user-new" class="primary" type="button">Add user</button>
      </div>
      <div class="pick-list">
        ${
          users.length
            ? users
                .map(
                  (u) => `<div class="pick-row wrap"><span class="meta grow"><strong>${esc(u.name)}</strong>
              <span class="muted small">${esc(u.username)}${u.active ? '' : ' · turned off'}</span></span>
              <label class="inline">Role <select class="shop-role" data-id="${esc(u.id)}" data-name="${esc(u.name)}">${state.platformRoles
                .map((r) => `<option value="${esc(r.id)}" ${r.id === u.role ? 'selected' : ''}>${esc(r.name)}</option>`)
                .join('')}</select></label>
              <button class="ghost shop-pass" data-id="${esc(u.id)}" data-name="${esc(u.name)}">New password</button>
              <button class="ghost danger-text shop-remove" data-id="${esc(u.id)}" data-name="${esc(u.name)}">Remove</button></div>`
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
    <div class="panel">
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

function bindTenantGeneral() {
  $('#tenant-form')?.addEventListener('submit', saveTenant);
}

function bindTenantFields() {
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

function bindTenantUsers() {
  $$('.shop-role').forEach((sel) =>
    sel.addEventListener('change', async () => {
      const previous = state.shopUsers.find((u) => u.id === sel.dataset.id)?.role || '';
      try {
        await platformApi('/shop-users/' + encodeURIComponent(sel.dataset.id), { method: 'PATCH', body: { role: sel.value } });
        state.shopUsers = await platformApi('/shop-users');
        toast('Role changed for ' + sel.dataset.name + '.');
      } catch (err) {
        sel.value = previous;
        $('#shop-pass-msg').textContent = err.message;
      }
    })
  );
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
  $$('.shop-remove').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'Remove ' + b.dataset.name + '?',
        html: '<p>The login stops working at once. This cannot be undone.</p>',
        okText: 'Remove user',
      });
      if (!go) return;
      try {
        await platformApi('/shop-users/' + b.dataset.id, { method: 'DELETE' });
        state.shopUsers = await platformApi('/shop-users');
        await refreshEditTenant();
        toast('User removed.');
      } catch (err) {
        $('#shop-pass-msg').textContent = err.message;
      }
    })
  );
  $('#platform-user-new')?.addEventListener('click', async () => {
    const values = await openAsk({
      title: 'Add shop user',
      html: `<div class="grid2">
        <label>Username * <input data-field="username" /></label>
        <label>Name * <input data-field="name" /></label>
      </div>
      <label>Role <select data-field="role">
        ${state.platformRoles.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}
      </select></label>
      <label>First password * <input data-field="password" type="password" /></label>`,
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
      await platformApi('/shop-users', { body: values });
      state.shopUsers = await platformApi('/shop-users');
      await refreshEditTenant();
      toast('User added.');
    } catch (err) {
      $('#shop-pass-msg').textContent = err.message;
    }
  });
}

async function refreshEditTenant() {
  const id = state.editTenant?.id;
  state.tenants = await platformApi('/tenants');
  state.editTenant = id ? state.tenants.find((t) => t.id === id) || null : null;
  renderTenantList();
  renderTenantEdit();
  if (state.platformTab === 'overview') renderPlatformOverview();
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
    settings: {
      ...(state.editTenant?.settings || {}),
      pos_title: String(data.get('pos_title') || '').trim(),
      address: String(data.get('address') || '').trim(),
      day_close: data.get('feat_day_close') === 'on',
      icon_buttons: data.get('feat_icon_buttons') === 'on',
    },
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
/* Data control is for one tenant: the one picked in Tenants. */

function dataTenantLocal() {
  return (state.tenants || []).find(isLocalTenant) || null;
}

function renderDataPanel() {
  const el = $('#plat-data');
  if (!el) return;
  const tenants = state.tenants || [];
  if (!tenants.length) {
    el.innerHTML = `<div class="panel"><p class="empty-tip">No tenant yet. Open Tenants to make the first one.</p></div>`;
    return;
  }
  if (!state.dataTenantId || !tenants.some((t) => t.id === state.dataTenantId)) {
    const local = dataTenantLocal() || tenants[0];
    state.dataTenantId = local.id;
  }
  const selected = tenants.find((t) => t.id === state.dataTenantId);
  const tenantList = `<div class="panel">
    <div class="row between">
      <h2 style="margin:0">Tenants</h2>
      <span class="muted small">Pick a tenant to see its data.</span>
    </div>
    <div class="data-tenant-list">
      ${tenants
        .map(
          (t) => `<button type="button" class="data-tenant-row ${t.id === selected.id ? 'selected' : ''}" data-id="${esc(t.id)}">
        <span class="meta grow"><strong>${esc(t.name)}${isLocalTenant(t) ? ' <span class="chip">this PC</span>' : ''}</strong>
        <span class="muted small">${esc(t.code)} · ${esc(t.status)}${t.settings?.address ? ' · ' + esc(t.settings.address) : ''}</span></span>
      </button>`
        )
        .join('')}
    </div>
  </div>`;
  if (!isLocalTenant(selected)) {
    el.innerHTML = `${tenantList}
      <div class="panel">
        <h2>Data control · ${esc(selected.name)}</h2>
        <p class="empty-tip">${esc(selected.name)} has no shop data on this PC. Only the tenant that runs on this PC has live records.</p>
      </div>`;
    $$('#plat-data .data-tenant-row').forEach((b) =>
      b.addEventListener('click', () => {
        state.dataTenantId = b.dataset.id;
        renderDataPanel();
      })
    );
    return;
  }
  el.innerHTML = `${tenantList}<div id="data-detail"><div class="panel"><p class="muted small">Reading the data…</p></div></div>`;
  $$('#plat-data .data-tenant-row').forEach((b) =>
    b.addEventListener('click', () => {
      state.dataTenantId = b.dataset.id;
      renderDataPanel();
    })
  );
  loadDataPanel(selected);
}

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
    ['Customers', c.customers],
    ['Supplier credits', c.credits],
    ['Days closed', c.day_closes],
    ['Item types', c.item_types],
    ['Used approval codes', c.approvals],
    ['Audit log rows', c.audit],
  ];
  return rows
    .map(([label, value]) => `<div class="data-cell"><span class="muted small">${esc(label)}</span><strong>${esc(String(value ?? 0))}</strong></div>`)
    .join('');
}

async function loadDataPanel(t) {
  const host = $('#data-detail');
  if (!host) return;
  host.innerHTML = '<div class="panel"><p class="muted small">Reading the data…</p></div>';
  const q = '?tenant_id=' + encodeURIComponent(t.id);
  let d;
  let backups = null;
  try {
    d = await platformApi('/data' + q);
    backups = await platformApi('/backups').catch(() => null);
  } catch (err) {
    host.innerHTML = `<div class="panel"><p class="msg error">${esc(err.message)}</p></div>`;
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
        <td><strong>${esc(s.name || '—')}</strong><br><span class="mono small muted">${esc(s.number)}</span></td>
        <td class="num">${esc(String(s.items))} item(s)</td>
        <td class="num">${esc(String(s.pieces))} piece(s)</td>
        <td class="muted small">${esc((s.created_at || '').replace('T', ' ').slice(0, 16))}</td>
        <td class="num"><button class="ghost danger-text data-del-stock" data-id="${esc(s.id)}" data-number="${esc(s.number)}">Delete</button></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="muted">No stocks.</td></tr>';
  const backupText = backups
    ? `Last backup: ${backups.last_at ? esc(backupTime(backups.last_at)) + ' (' + esc(backups.last_reason) + ')' : 'none yet'} · ${backups.files.length} file(s) in ${esc(backups.dir)}`
    : '';
  host.innerHTML = `
    <div class="panel">
      <div class="row between">
        <div>
          <h2 style="margin:0">Data control · ${esc(t.name)}</h2>
          <p class="muted small">Deleting cannot be undone. Make a backup first.</p>
        </div>
        <div class="row">
          <button id="data-backup-run" class="ghost" type="button">Back up now</button>
          <button id="data-refresh" class="ghost" type="button">Refresh</button>
        </div>
      </div>
      <p class="muted small" id="data-backup-info">${backupText}</p>
      <div class="data-grid">${dataCountsHtml(d.counts)}</div>
      <p id="data-backup-msg" class="msg"></p>
    </div>
    <div class="panel">
      <h2>Delete one bill</h2>
      <p class="muted small">A deleted bill also removes its stock moves, payments and any voucher it made.</p>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Number</th><th>Kind</th><th>Status</th><th class="num">Total</th><th>Date</th><th></th></tr></thead>
        <tbody>${billRows}</tbody>
      </table></div>
    </div>
    <div class="panel">
      <h2>Delete one stock</h2>
      <p class="muted small">A stock with items on a bill cannot be deleted. Delete the bills first.</p>
      <div class="table-wrap"><table class="list">
        <thead><tr><th>Stock</th><th class="num">Items</th><th class="num">Pieces</th><th>Date</th><th></th></tr></thead>
        <tbody>${stockRows}</tbody>
      </table></div>
    </div>
    <div class="panel">
      <h2>Clear data</h2>
      <p class="muted small">Use this to start again with no test data. Login users and the business settings stay. Item types, items and bills go.</p>
      <div class="row wrap">
        <label class="check"><input type="checkbox" id="data-sales" checked /> Bills, returns, vouchers and loyalty credits</label>
        <label class="check"><input type="checkbox" id="data-stock" checked /> Stocks, items, item codes and item types</label>
        <label class="check"><input type="checkbox" id="data-audit" /> Audit log</label>
        <label class="check"><input type="checkbox" id="data-approvals" /> Used approval codes</label>
      </div>
      <label>Type DELETE to confirm <input id="data-confirm" autocomplete="off" placeholder="DELETE" /></label>
      <div class="row">
        <button id="data-clear" class="primary danger">Clear the selected data</button>
      </div>
      <p id="data-msg" class="msg"></p>
    </div>`;
  $('#data-refresh')?.addEventListener('click', () => loadDataPanel(t));
  $('#data-backup-run')?.addEventListener('click', async () => {
    const msg = $('#data-backup-msg');
    if (msg) msg.textContent = 'Saving backup…';
    try {
      const res = await platformApi('/backups/run', { method: 'POST', body: {} });
      if (msg) msg.textContent = 'Backup saved: ' + res.backup.file;
      const infoEl = $('#data-backup-info');
      if (infoEl && res.info) {
        infoEl.textContent = `Last backup: ${backupTime(res.info.last_at)} (${res.info.last_reason}) · ${res.info.files.length} file(s) in ${res.info.dir}`;
      }
    } catch (err) {
      if (msg) msg.textContent = err.message;
    }
  });
  $$('.data-del-bill').forEach((b) =>
    b.addEventListener('click', async () => {
      const go = await openAsk({
        title: 'Delete bill ' + b.dataset.number + '?',
        html: '<p>Its lines, payments and stock moves go too. This cannot be undone.</p>',
        okText: 'Delete bill',
      });
      if (!go) return;
      try {
        await platformApi('/data/bills/' + b.dataset.id + q, { method: 'DELETE' });
        toast('Bill deleted.');
        loadDataPanel(t);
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
        await platformApi('/data/stocks/' + b.dataset.id + q, { method: 'DELETE' });
        toast('Stock deleted.');
        loadDataPanel(t);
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
      html: `<p>This deletes ${esc(scopes.join(', '))} for ${esc(t.name)}. It cannot be undone.</p>`,
      okText: 'Clear the data',
    });
    if (!go) return;
    try {
      await platformApi('/data/reset', { body: { scopes, confirm: 'DELETE', tenant_id: t.id } });
      toast('Data cleared.');
      loadDataPanel(t);
    } catch (err) {
      msg.textContent = err.message;
    }
  });
}

$('#tenant-new')?.addEventListener('click', () => {
  state.editTenant = {
    name: '',
    code: '',
    contact_name: '',
    contact_email: '',
    contact_phone: '',
    notes: '',
    settings: {},
    apps: ['inventory'],
    fields: [],
    status: 'active',
  };
  renderTenantEdit();
  const dlg = $('#tenant-dialog');
  if (dlg && !dlg.open) dlg.showModal();
  setTimeout(() => $('#tenant-form')?.elements.name.focus(), 0);
});

$('#tenant-dialog')?.addEventListener('close', () => {
  state.editTenant = null;
});

/* --------------------------------- start --------------------------------- */

// A live clock in the side bar. It shows only while the rail is open.
function startClock() {
  const el = $('#rail-clock');
  if (!el) return;
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const tick = () => {
    const d = new Date();
    el.textContent =
      days[d.getDay()] + ' ' + d.getDate() + ' ' + months[d.getMonth()] + ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  };
  tick();
  setInterval(tick, 1000);
}

initLabelControls();
startClock();
boot();
