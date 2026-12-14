import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPin, newId, nowIso, randomCode, randomSecret, verifyPin } from './util.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.POS_DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const DB_FILE = path.join(DATA_DIR, 'pos.db');
export const db = new DatabaseSync(DB_FILE);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  must_change_pin INTEGER NOT NULL DEFAULT 0,
  totp_secret TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS item_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sizes TEXT NOT NULL,
  exchangeable INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- A stock is one shipment: many items arrive together in it.
CREATE TABLE IF NOT EXISTS stocks (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  supplier TEXT,
  invoice_no TEXT,
  note TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  pieces INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id TEXT PRIMARY KEY,
  supplier TEXT,
  invoice_no TEXT,
  received_on TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  item_type_id TEXT NOT NULL,
  brand TEXT,
  origin TEXT,
  material TEXT,
  custom_name TEXT,
  cost INTEGER NOT NULL DEFAULT 0,
  marked_price INTEGER NOT NULL DEFAULT 0,
  custom TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  device_id TEXT
);

CREATE TABLE IF NOT EXISTS skus (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  size TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  device_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_skus_product ON skus(product_id);

CREATE TABLE IF NOT EXISTS stock_moves (
  id TEXT PRIMARY KEY,
  sku_id TEXT NOT NULL,
  qty INTEGER NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT,
  bill_id TEXT,
  user_id TEXT,
  device_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moves_sku ON stock_moves(sku_id);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY,
  number TEXT UNIQUE,
  kind TEXT NOT NULL DEFAULT 'sale',
  status TEXT NOT NULL DEFAULT 'open',
  label TEXT,
  note TEXT,
  original_bill_id TEXT,
  opened_by TEXT,
  closed_by TEXT,
  discount_pct REAL NOT NULL DEFAULT 0,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_total INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  loyalty_amount INTEGER NOT NULL DEFAULT 0,
  device_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_bills_status ON bills(status);

CREATE TABLE IF NOT EXISTS bill_lines (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL,
  sku_id TEXT,
  description TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  marked_price INTEGER NOT NULL DEFAULT 0,
  discount_pct REAL NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  selling_price INTEGER NOT NULL DEFAULT 0,
  cost_snapshot INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'sale',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lines_bill ON bill_lines(bill_id);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  bill_id TEXT NOT NULL,
  method TEXT NOT NULL,
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vouchers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued',
  source_bill_id TEXT,
  redeemed_bill_id TEXT,
  created_at TEXT NOT NULL,
  redeemed_at TEXT
);

CREATE TABLE IF NOT EXISTS loyalty_credits (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  bill_id TEXT NOT NULL,
  amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'issued',
  redeemed_bill_id TEXT,
  created_at TEXT NOT NULL,
  redeemed_at TEXT
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  used_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  detail TEXT
);

-- Platform layer: the super admin makes and controls tenant instances.
CREATE TABLE IF NOT EXISTS platform_users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  must_change_pin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  notes TEXT,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tenant_apps (
  tenant_id TEXT NOT NULL,
  app_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, app_key)
);

-- Custom fields the super admin allows for a tenant (inventory and labels).
CREATE TABLE IF NOT EXISTS tenant_fields (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  app_key TEXT NOT NULL DEFAULT 'inventory',
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text',
  options TEXT NOT NULL DEFAULT '[]',
  required INTEGER NOT NULL DEFAULT 0,
  show_on_label INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fields_tenant ON tenant_fields(tenant_id);

-- Append-only queue used by the future cloud sync. Never updated in place.
CREATE TABLE IF NOT EXISTS op_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL UNIQUE,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL,
  payload TEXT NOT NULL,
  device_id TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT
);
`);

// Older databases get the new columns. Nothing else is touched.
function hasColumn(table, column) {
  const rows = db.prepare('PRAGMA table_info(' + table + ')').all();
  return rows.some((r) => r.name === column);
}

// A default password must not stay. Older databases get the same rule.
if (!hasColumn('users', 'must_change_pin')) db.exec('ALTER TABLE users ADD COLUMN must_change_pin INTEGER NOT NULL DEFAULT 0');
if (!hasColumn('platform_users', 'must_change_pin')) {
  db.exec('ALTER TABLE platform_users ADD COLUMN must_change_pin INTEGER NOT NULL DEFAULT 0');
}
if (!hasColumn('stock_moves', 'stock_id')) db.exec('ALTER TABLE stock_moves ADD COLUMN stock_id TEXT');
if (!hasColumn('products', 'stock_id')) db.exec('ALTER TABLE products ADD COLUMN stock_id TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_moves_stock ON stock_moves(stock_id)');

/* ------------------------------- settings -------------------------------- */

export const DEFAULT_SETTINGS = {
  business_name: 'Menswear Shop',
  address: 'No. 1 Main Street',
  phone: '07X XXX XXXX',
  currency: 'Rs.',
  default_discount: '20',
  marked_multiplier: '1.25',
  loyalty_pct: '5',
  loyalty_min: '3000',
  exchange_days: '4',
  cost_cipher: 'ABCDEFGHIJ',
  device_code: 'A',
  device_id: '',
  bill_counter: '0',
  receipt_footer: 'Thank you. Exchange within 4 days with the receipt. Innerwear cannot be exchanged.',
  tax_note: 'Prices include all taxes.',
  low_stock: '3',
  address_line1: '',
  label_business_name: '',
};

// Settings the shop staff may edit in Shop settings, in order.
export const SHOP_SETTING_KEYS = [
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

export function getSetting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback === null ? DEFAULT_SETTINGS[key] ?? null : fallback;
}

export function getNumber(key, fallback = 0) {
  const v = getSetting(key);
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const setSettingStmt = db.prepare(
  'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
);

export function setSetting(key, value) {
  setSettingStmt.run(key, String(value), nowIso());
}

export function deviceId() {
  let id = getSetting('device_id');
  if (!id) {
    id = newId('dev');
    setSetting('device_id', id);
  }
  return id;
}

/* -------------------------------- helpers -------------------------------- */

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function audit(user, action, entity, entityId, detail) {
  db.prepare(
    'INSERT INTO audit_log (id, at, user_id, user_name, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?,?,?)'
  ).run(
    newId('aud'),
    nowIso(),
    user ? user.id : null,
    user ? user.name : null,
    action,
    entity || null,
    entityId || null,
    detail ? JSON.stringify(detail) : null
  );
}

// Append to the sync queue. The cloud sync will replay these in seq order.
export function logOp(entity, entityId, op, payload) {
  const opId = newId('op');
  db.prepare(
    'INSERT INTO op_log (op_id, entity, entity_id, op, payload, device_id, created_at) VALUES (?,?,?,?,?,?,?)'
  ).run(opId, entity, entityId, op, JSON.stringify(payload || {}), deviceId(), nowIso());
  return opId;
}

export function stockOnHand(skuId) {
  const row = db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ?').get(skuId);
  return row ? Number(row.q) : 0;
}

export function addStockMove(move) {
  const id = newId('mv');
  db.prepare(
    'INSERT INTO stock_moves (id, sku_id, qty, kind, reason, bill_id, user_id, device_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)'
  ).run(
    id,
    move.sku_id,
    move.qty,
    move.kind,
    move.reason || null,
    move.bill_id || null,
    move.user_id || null,
    deviceId(),
    nowIso()
  );
  if (move.stock_id) db.prepare('UPDATE stock_moves SET stock_id = ? WHERE id = ?').run(move.stock_id, id);
  logOp('stock_move', id, 'insert', move);
  return id;
}

export function nextBillNumber() {
  const n = Number(getSetting('bill_counter') || 0) + 1;
  setSetting('bill_counter', String(n));
  return getSetting('device_code', 'A') + String(n).padStart(6, '0');
}

/* ------------------------------- tenants --------------------------------- */

// The tenant this PC runs. Cloud installs can hold more than one.
export function tenantContext() {
  const id = getSetting('tenant_id');
  const tenant = id ? db.prepare('SELECT * FROM tenants WHERE id = ?').get(id) : null;
  if (!tenant) {
    return {
      tenant: { id: '', name: getSetting('business_name', 'Shop'), code: '', status: 'active' },
      apps: ['inventory', 'pos', 'labels'],
      fields: [],
    };
  }
  return { tenant, apps: tenantApps(tenant.id), fields: tenantFields(tenant.id) };
}

export function tenantApps(tenantId) {
  const rows = db
    .prepare('SELECT app_key FROM tenant_apps WHERE tenant_id = ? AND enabled = 1 ORDER BY app_key')
    .all(tenantId);
  return rows.map((r) => r.app_key);
}

export function setTenantApps(tenantId, keys) {
  const wanted = new Set(keys);
  if (wanted.has('pos')) wanted.add('inventory'); // the POS needs stock
  for (const key of ['inventory', 'pos', 'labels']) {
    db.prepare(
      'INSERT INTO tenant_apps (tenant_id, app_key, enabled) VALUES (?,?,?) ON CONFLICT(tenant_id, app_key) DO UPDATE SET enabled = excluded.enabled'
    ).run(tenantId, key, wanted.has(key) ? 1 : 0);
  }
  return tenantApps(tenantId);
}

export function tenantFields(tenantId, appKey = null) {
  const rows = appKey
    ? db.prepare('SELECT * FROM tenant_fields WHERE tenant_id = ? AND app_key = ? ORDER BY sort, label').all(tenantId, appKey)
    : db.prepare('SELECT * FROM tenant_fields WHERE tenant_id = ? ORDER BY sort, label').all(tenantId);
  return rows.map((f) => ({
    ...f,
    options: safeJson(f.options, []),
    required: !!f.required,
    show_on_label: !!f.show_on_label,
  }));
}

function safeJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

/* --------------------------------- seed ---------------------------------- */

function seed() {
  if (!getSetting('device_id')) setSetting('device_id', newId('dev'));

  const hasUsers = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (Number(hasUsers) === 0) {
    const created = nowIso();
    const insert = db.prepare(
      'INSERT INTO users (id, username, name, role, pin_hash, must_change_pin, totp_secret, active, created_at, updated_at) VALUES (?,?,?,?,?,1,?,1,?,?)'
    );
    insert.run(newId('usr'), 'owner', 'Owner (Admin)', 'admin', hashPin('1234'), randomSecret(), created, created);
    insert.run(newId('usr'), 'manager', 'Manager', 'manager', hashPin('2222'), randomSecret(), created, created);
    insert.run(newId('usr'), 'cashier', 'Cashier', 'cashier', hashPin('3333'), null, created, created);
    console.log('First run: users owner/1234, manager/2222, cashier/3333. Each one must set a new password.');
  }

  seedPlatform();

  const hasTypes = db.prepare('SELECT COUNT(*) AS c FROM item_types').get().c;
  if (Number(hasTypes) === 0) {
    const created = nowIso();
    const insert = db.prepare(
      'INSERT INTO item_types (id, name, sizes, exchangeable, created_at, updated_at) VALUES (?,?,?,?,?,?)'
    );
    insert.run(newId('itp'), 'Trousers', JSON.stringify(['28', '30', '32', '34', '36']), 1, created, created);
    insert.run(newId('itp'), 'Shirts', JSON.stringify(['S', 'M', 'L', 'XL', 'XXL']), 1, created, created);
    insert.run(newId('itp'), 'Innerwear', JSON.stringify(['S', 'M', 'L', 'XL']), 0, created, created);
  }
}

seed();
ensureOpeningStock();
flagDefaultPasswords();

// Any user who still has a default password must change it before the shop opens.
function flagDefaultPasswords() {
  if (getSetting('default_password_check') === '1') return;
  const known = [['owner', '1234'], ['manager', '2222'], ['cashier', '3333']];
  for (const [username, pin] of known) {
    const row = db.prepare('SELECT id, pin_hash FROM users WHERE username = ?').get(username);
    if (row && verifyPin(pin, row.pin_hash)) {
      db.prepare('UPDATE users SET must_change_pin = 1 WHERE id = ?').run(row.id);
    }
  }
  const superRow = db.prepare('SELECT id, pin_hash FROM platform_users WHERE username = ?').get('superadmin');
  if (superRow && verifyPin('9999', superRow.pin_hash)) {
    db.prepare('UPDATE platform_users SET must_change_pin = 1 WHERE id = ?').run(superRow.id);
  }
  setSetting('default_password_check', '1');
}

function seedPlatform() {
  const hasPlatform = db.prepare('SELECT COUNT(*) AS c FROM platform_users').get().c;
  if (Number(hasPlatform) === 0) {
    const created = nowIso();
    db.prepare(
      'INSERT INTO platform_users (id, username, name, pin_hash, must_change_pin, active, created_at, updated_at) VALUES (?,?,?,?,1,1,?,?)'
    ).run(newId('psu'), 'superadmin', 'Super Admin', hashPin('9999'), created, created);
    console.log('Platform login: superadmin / 9999. It must set a new password at the first login.');
  }

  if (!getSetting('tenant_id')) {
    const id = newId('tnt');
    const created = nowIso();
    db.prepare(
      `INSERT INTO tenants (id, name, code, status, contact_name, contact_email, contact_phone, notes, settings, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      getSetting('business_name', 'Menswear Shop'),
      'T-0001',
      'active',
      '',
      '',
      '',
      'This PC. Made on the first run.',
      '{}',
      created,
      created
    );
    setSetting('tenant_id', id);
    setTenantApps(id, ['inventory', 'pos', 'labels']);
  }
}

// Stock numbers are sequential: S-000001, S-000002 and so on.
export function nextStockNumber() {
  let n = Number(getSetting('stock_counter') || 0) + 1;
  for (let i = 0; i < 99999; i++) {
    const number = 'S-' + String(n).padStart(6, '0');
    if (!db.prepare('SELECT id FROM stocks WHERE number = ?').get(number)) {
      setSetting('stock_counter', String(n));
      return number;
    }
    n++;
  }
  return 'S-' + randomCode(6);
}

// Put every item that was made before stocks existed into one opening stock.
// It runs one time and keeps all data as it is.
export function ensureOpeningStock() {
  if (getSetting('opening_stock_done') === '1') return null;
  const products = Number(db.prepare('SELECT COUNT(*) AS c FROM products').get().c);
  const loose = Number(db.prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE stock_id IS NULL').get().c);
  if (!products && !loose) {
    setSetting('opening_stock_done', '1');
    return null;
  }
  const id = newId('stk');
  const number = nextStockNumber();
  const pieces = Number(
    db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE stock_id IS NULL').get().q
  );
  db.prepare(
    "INSERT INTO stocks (id, number, supplier, invoice_no, note, source, pieces, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)"
  ).run(id, number, '', '', 'Opening stock. Every item that was in the shop before stocks were grouped.', 'opening', pieces, null, nowIso());
  db.prepare('UPDATE stock_moves SET stock_id = ? WHERE stock_id IS NULL').run(id);
  db.prepare('UPDATE products SET stock_id = ? WHERE stock_id IS NULL').run(id);
  setSetting('opening_stock_done', '1');
  console.log('Opening stock ' + number + ' holds the items that were already in the shop.');
  return id;
}

// Item codes are sequential and the code is the SKU primary key.
export function nextSkuCode() {
  let n = Number(getSetting('sku_counter') || 100000) + 1;
  for (let i = 0; i < 100000; i++) {
    const code = String(n).padStart(6, '0');
    if (!db.prepare('SELECT id FROM skus WHERE code = ?').get(code)) {
      setSetting('sku_counter', String(n));
      return code;
    }
    n++;
  }
  return randomCode(8);
}

export function skuCodeUnique() {
  for (let i = 0; i < 20; i++) {
    const code = randomCode(6);
    const existing = db.prepare('SELECT id FROM skus WHERE code = ?').get(code);
    if (!existing) return code;
  }
  return randomCode(8);
}
