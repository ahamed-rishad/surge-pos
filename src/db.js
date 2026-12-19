import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPin, newId, nowIso, randomCode, randomSecret, tillStore, verifyPin } from './util.js';
import { DEFAULT_ROLES, cleanPermissions } from './permissions.js';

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

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  permissions TEXT NOT NULL DEFAULT '[]',
  builtin INTEGER NOT NULL DEFAULT 0,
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
  name TEXT,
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
  bucket TEXT NOT NULL DEFAULT 'sellable',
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
  customer_id TEXT,
  opened_by TEXT,
  closed_by TEXT,
  discount_pct REAL NOT NULL DEFAULT 0,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_total INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  loyalty_amount INTEGER NOT NULL DEFAULT 0,
  device_id TEXT,
  override_reason TEXT,
  override_by TEXT,
  override_at TEXT,
  layaway_deposit INTEGER NOT NULL DEFAULT 0,
  layaway_expires_at TEXT,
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
  original_qty INTEGER,
  returned_qty INTEGER NOT NULL DEFAULT 0,
  source_line_id TEXT,
  condition TEXT,
  voucher_id TEXT,
  loyalty_id TEXT,
  voucher_amount INTEGER,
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
  kind TEXT NOT NULL DEFAULT 'return',
  expires_at TEXT,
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
  original_amount INTEGER,
  deducted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  redeemed_at TEXT
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS supplier_credits (
  id TEXT PRIMARY KEY,
  credit_no TEXT NOT NULL UNIQUE,
  stock_id TEXT NOT NULL,
  supplier TEXT,
  invoice_no TEXT,
  amount INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  items TEXT NOT NULL DEFAULT '[]',
  created_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_supplier_credits_stock ON supplier_credits(stock_id);

CREATE TABLE IF NOT EXISTS day_closes (
  date TEXT PRIMARY KEY,
  counted_cash INTEGER NOT NULL DEFAULT 0,
  expected_cash INTEGER NOT NULL DEFAULT 0,
  difference INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  user_id TEXT,
  user_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Each time the shop opens or closes its till is one session. A day can have more than one.
CREATE TABLE IF NOT EXISTS day_sessions (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  opened_at TEXT NOT NULL,
  opened_by TEXT,
  opened_by_name TEXT,
  closed_at TEXT,
  closed_by TEXT,
  closed_by_name TEXT,
  counted_cash INTEGER,
  expected_cash INTEGER,
  difference INTEGER,
  note TEXT,
  reopened_at TEXT,
  reopened_by_name TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_day_sessions_date ON day_sessions(date);

-- Stocktake sessions: count a stock or the whole shop, then post one adjustment per size.
CREATE TABLE IF NOT EXISTS stocktakes (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  stock_id TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_by TEXT,
  created_by_name TEXT,
  created_at TEXT NOT NULL,
  closed_by TEXT,
  closed_by_name TEXT,
  closed_at TEXT
);
CREATE TABLE IF NOT EXISTS stocktake_lines (
  id TEXT PRIMARY KEY,
  stocktake_id TEXT NOT NULL,
  sku_id TEXT NOT NULL,
  expected_qty INTEGER NOT NULL DEFAULT 0,
  counted_qty INTEGER,
  counted_by TEXT,
  counted_by_name TEXT,
  counted_at TEXT,
  UNIQUE(stocktake_id, sku_id)
);
CREATE INDEX IF NOT EXISTS idx_stocktake_lines_stocktake ON stocktake_lines(stocktake_id);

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
if (!hasColumn('bills', 'customer_id')) db.exec('ALTER TABLE bills ADD COLUMN customer_id TEXT');
if (!hasColumn('stocks', 'name')) db.exec('ALTER TABLE stocks ADD COLUMN name TEXT');
// v1.4: exact return tracking, stock condition, voucher/loyalty ledger links and exchange override.
if (!hasColumn('stock_moves', 'bucket')) db.exec("ALTER TABLE stock_moves ADD COLUMN bucket TEXT NOT NULL DEFAULT 'sellable'");
if (!hasColumn('bills', 'override_reason')) db.exec('ALTER TABLE bills ADD COLUMN override_reason TEXT');
if (!hasColumn('bills', 'override_by')) db.exec('ALTER TABLE bills ADD COLUMN override_by TEXT');
if (!hasColumn('bills', 'override_at')) db.exec('ALTER TABLE bills ADD COLUMN override_at TEXT');
if (!hasColumn('bill_lines', 'original_qty')) db.exec('ALTER TABLE bill_lines ADD COLUMN original_qty INTEGER');
if (!hasColumn('bill_lines', 'returned_qty')) db.exec('ALTER TABLE bill_lines ADD COLUMN returned_qty INTEGER NOT NULL DEFAULT 0');
if (!hasColumn('bill_lines', 'source_line_id')) db.exec('ALTER TABLE bill_lines ADD COLUMN source_line_id TEXT');
if (!hasColumn('bill_lines', 'condition')) db.exec('ALTER TABLE bill_lines ADD COLUMN condition TEXT');
if (!hasColumn('bill_lines', 'voucher_id')) db.exec('ALTER TABLE bill_lines ADD COLUMN voucher_id TEXT');
if (!hasColumn('bill_lines', 'loyalty_id')) db.exec('ALTER TABLE bill_lines ADD COLUMN loyalty_id TEXT');
if (!hasColumn('bill_lines', 'voucher_amount')) db.exec('ALTER TABLE bill_lines ADD COLUMN voucher_amount INTEGER');
if (!hasColumn('vouchers', 'kind')) db.exec("ALTER TABLE vouchers ADD COLUMN kind TEXT NOT NULL DEFAULT 'return'");
if (!hasColumn('vouchers', 'expires_at')) db.exec('ALTER TABLE vouchers ADD COLUMN expires_at TEXT');
if (!hasColumn('loyalty_credits', 'original_amount')) db.exec('ALTER TABLE loyalty_credits ADD COLUMN original_amount INTEGER');
if (!hasColumn('loyalty_credits', 'deducted')) db.exec('ALTER TABLE loyalty_credits ADD COLUMN deducted INTEGER NOT NULL DEFAULT 0');
// v1.5: layaway deposit and expiry date on the bill.
if (!hasColumn('bills', 'layaway_deposit')) db.exec('ALTER TABLE bills ADD COLUMN layaway_deposit INTEGER NOT NULL DEFAULT 0');
if (!hasColumn('bills', 'layaway_expires_at')) db.exec('ALTER TABLE bills ADD COLUMN layaway_expires_at TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_moves_stock ON stock_moves(stock_id)');

/* ------------------------------- settings -------------------------------- */

export const DEFAULT_SETTINGS = {
  // The business name, address and phone come from the tenant record until the owner edits them.
  business_name: '',
  address: '',
  phone: '',
  currency: 'Rs.',
  // No discount and no loyalty scheme until the owner turns one on.
  default_discount: '',
  marked_markup_pct: '25',
  loyalty_pct: '',
  loyalty_min: '',
  exchange_days: '4',
  cost_cipher: 'ABCDEFGHIJ',
  device_code: 'A',
  device_id: '',
  bill_counter: '0',
  // Empty means the receipt prints the standard footer. The owner can type their own.
  receipt_footer: '',
  tax_note: 'Prices include all taxes.',
  // JSON design for the receipt builder. Empty means the standard receipt.
  receipt_design: '',
  low_stock: '3',
  address_line1: '',
  label_business_name: '',
  // JSON list of up to five label layouts, and the one the Labels screen prints.
  label_layouts: '',
  label_layout_id: 'default',
  // Label and paper settings.
  label_w: '2',
  label_h: '2',
  label_paper: 'A4',
  label_paper_w: '210',
  label_paper_h: '297',
  label_margin: '8',
  label_gap: '2',
  label_cols: '0',
  label_font: '1',
  label_rotate: '0',
  // Direct printing to a thermal receipt printer. Empty means the browser print window.
  printer_name: '',
  printer_chars: '32',
  // Backups: one copy a day or one an hour, and an extra copy folder (USB or network).
  backup_mode: 'daily',
  backup_copy_dir: '',
  // Days a layaway holds the reserved pieces before the app releases them.
  layaway_days: '14',
};

export const STANDARD_RECEIPT_FOOTER =
  'Thank you. Exchange within 4 days with the receipt. Innerwear cannot be exchanged.';

// Settings the shop staff may edit in Shop settings, in order.
export const SHOP_SETTING_KEYS = [
  'business_name',
  'phone',
  'address',
  'default_discount',
  'marked_markup_pct',
  'exchange_days',
  'low_stock',
  'loyalty_pct',
  'loyalty_min',
  'receipt_footer',
  'tax_note',
  'receipt_design',
  'label_business_name',
  'label_layouts',
  'label_layout_id',
  'label_w',
  'label_h',
  'label_paper',
  'label_paper_w',
  'label_paper_h',
  'label_margin',
  'label_gap',
  'label_cols',
  'label_font',
  'label_rotate',
  'printer_name',
  'printer_chars',
  'backup_mode',
  'backup_copy_dir',
  'layaway_days',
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

// The till that made this request. The browser sends its own till code.
export function currentTill() {
  const t = tillStore.getStore();
  if (t) return t;
  return String(getSetting('device_code', 'A') || 'A').toUpperCase();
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
  ).run(opId, entity, entityId, op, JSON.stringify(payload || {}), currentTill(), nowIso());
  return opId;
}

// Sellable stock on hand. Damaged pieces sit in quarantine and layaway pieces in reserved;
// neither bucket counts as sellable.
export function stockOnHand(skuId) {
  const row = db
    .prepare("SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ? AND COALESCE(bucket,'sellable') = 'sellable'")
    .get(skuId);
  return row ? Number(row.q) : 0;
}

export function quarantineOnHand(skuId) {
  const row = db
    .prepare("SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ? AND bucket = 'quarantine'")
    .get(skuId);
  return row ? Number(row.q) : 0;
}

export function reservedOnHand(skuId) {
  const row = db
    .prepare("SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ? AND bucket = 'reserved'")
    .get(skuId);
  return row ? Number(row.q) : 0;
}

export function addStockMove(move) {
  const id = newId('mv');
  const bucket = move.bucket === 'quarantine' ? 'quarantine' : move.bucket === 'reserved' ? 'reserved' : 'sellable';
  db.prepare(
    'INSERT INTO stock_moves (id, sku_id, qty, kind, reason, bill_id, user_id, device_id, bucket, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
  ).run(
    id,
    move.sku_id,
    move.qty,
    move.kind,
    move.reason || null,
    move.bill_id || null,
    move.user_id || null,
    currentTill(),
    bucket,
    nowIso()
  );
  if (move.stock_id) db.prepare('UPDATE stock_moves SET stock_id = ? WHERE id = ?').run(move.stock_id, id);
  logOp('stock_move', id, 'insert', move);
  return id;
}

export function nextBillNumber() {
  const n = Number(getSetting('bill_counter') || 0) + 1;
  setSetting('bill_counter', String(n));
  return currentTill() + String(n).padStart(6, '0');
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

export function listRoles() {
  seedRoles();
  return db
    .prepare('SELECT id, name, permissions, builtin FROM roles ORDER BY builtin DESC, name')
    .all()
    .map((r) => ({
      id: r.id,
      name: r.name,
      builtin: !!r.builtin,
      permissions: safeJson(r.permissions, []),
    }));
}

export function roleRow(roleKey) {
  seedRoles();
  return db.prepare('SELECT * FROM roles WHERE id = ?').get(String(roleKey || '')) || null;
}

export function rolePermissions(roleKey) {
  const row = roleRow(roleKey);
  if (row) return safeJson(row.permissions, []);
  return DEFAULT_ROLES.find((r) => r.id === roleKey)?.permissions || [];
}

export function roleName(roleKey) {
  const row = roleRow(roleKey);
  return row ? row.name : roleKey;
}

export function roleCan(roleKey, perm) {
  const perms = rolePermissions(roleKey);
  return perms.includes('*') || perms.includes(perm);
}

export function canPermission(user, perm) {
  return !!user && roleCan(user.role, perm);
}

function seedRoles() {
  const count = Number(db.prepare('SELECT COUNT(*) AS c FROM roles').get().c || 0);
  if (count) return;
  const created = nowIso();
  const insert = db.prepare(
    'INSERT INTO roles (id, name, permissions, builtin, created_at, updated_at) VALUES (?,?,?,?,?,?)'
  );
  for (const role of DEFAULT_ROLES) {
    insert.run(role.id, role.name, JSON.stringify(role.permissions), role.builtin, created, created);
  }
}

function seed() {
  if (!getSetting('device_id')) setSetting('device_id', newId('dev'));
  seedRoles();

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
}
// A new shop has no item types. The owner makes the types the shop needs in Shop settings.

// Older shops stored the marked price as a multiplier (1.25). It becomes a percent (25).
function ensureMarkedMarkup() {
  if (db.prepare("SELECT value FROM settings WHERE key = 'marked_markup_pct'").get()) return;
  const old = db.prepare("SELECT value FROM settings WHERE key = 'marked_multiplier'").get();
  let pct = 25;
  if (old) {
    const n = Number(old.value);
    if (Number.isFinite(n) && n > 0) pct = Math.round((n - 1) * 10000) / 100;
  }
  setSetting('marked_markup_pct', String(pct));
}

seed();
ensureMarkedMarkup();
ensureOpeningStock();
flagDefaultPasswords();
migrateDayCloses();
migrateV14();

// v1.4: every sale line gets original_qty and returned_qty. Old closed returns are
// counted once so a line cannot be returned more than it was sold.
function migrateV14() {
  if (getSetting('v14_migrated') === '1') return;
  db.exec('UPDATE bill_lines SET original_qty = qty WHERE original_qty IS NULL');
  db.exec('UPDATE loyalty_credits SET original_amount = amount WHERE original_amount IS NULL');
  const returns = db
    .prepare(
      `SELECT l.id, l.sku_id, l.description, l.qty, b.original_bill_id FROM bill_lines l
         JOIN bills b ON b.id = l.bill_id
        WHERE b.kind = 'return' AND b.status = 'closed' AND l.kind = 'return' AND b.original_bill_id IS NOT NULL`
    )
    .all();
  for (const r of returns) {
    const desc = String(r.description || '').replace(/^RETURN · /, '');
    const orig = db
      .prepare(
        `SELECT id FROM bill_lines WHERE bill_id = ? AND kind = 'sale' AND ((? IS NOT NULL AND sku_id = ?) OR (? IS NULL AND description = ?))
          ORDER BY rowid LIMIT 1`
      )
      .get(r.original_bill_id, r.sku_id, r.sku_id, r.sku_id, desc);
    if (!orig) continue;
    db.prepare('UPDATE bill_lines SET source_line_id = ? WHERE id = ?').run(orig.id, r.id);
    db.prepare('UPDATE bill_lines SET returned_qty = returned_qty + ? WHERE id = ?').run(r.qty, orig.id);
  }
  setSetting('v14_migrated', '1');
}

export function nextStocktakeNumber() {
  let n = Number(getSetting('stocktake_counter') || 0) + 1;
  for (let i = 0; i < 99999; i++) {
    const number = 'ST-' + String(n).padStart(6, '0');
    if (!db.prepare('SELECT id FROM stocktakes WHERE number = ?').get(number)) {
      setSetting('stocktake_counter', String(n));
      return number;
    }
    n++;
  }
  return 'ST-' + randomCode(6);
}

// Older shops kept one close row per day. Move those rows into the day sessions.
function migrateDayCloses() {
  if (getSetting('day_sessions_migrated') === '1') return;
  const rows = db.prepare('SELECT * FROM day_closes').all();
  if (rows.length) {
    const insert = db.prepare(
      `INSERT OR IGNORE INTO day_sessions (id, date, opened_at, closed_at, closed_by, closed_by_name, counted_cash, expected_cash, difference, note, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    );
    for (const r of rows) {
      const at = r.created_at || r.updated_at || nowIso();
      insert.run(
        newId('day'),
        r.date,
        at,
        r.updated_at || at,
        r.user_id,
        r.user_name,
        r.counted_cash,
        r.expected_cash,
        r.difference,
        r.note,
        at,
        r.updated_at || at
      );
    }
  }
  setSetting('day_sessions_migrated', '1');
}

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
      getSetting('business_name') || 'My Shop',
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
export function nextSupplierCreditNumber() {
  let n = Number(getSetting('credit_counter') || 0) + 1;
  for (let i = 0; i < 99999; i++) {
    const number = 'SC-' + String(n).padStart(6, '0');
    if (!db.prepare('SELECT id FROM supplier_credits WHERE credit_no = ?').get(number)) {
      setSetting('credit_counter', String(n));
      return number;
    }
    n++;
  }
  return 'SC-' + randomCode(6);
}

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
