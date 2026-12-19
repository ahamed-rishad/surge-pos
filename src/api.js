import os from 'node:os';
import {
  db,
  tx,
  audit,
  logOp,
  addStockMove,
  stockOnHand,
  quarantineOnHand,
  reservedOnHand,
  nextBillNumber,
  nextStocktakeNumber,
  getSetting,
  getNumber,
  setSetting,
  deviceId,
  nextSkuCode,
  nextStockNumber,
  nextSupplierCreditNumber,
  SHOP_SETTING_KEYS,
  DEFAULT_SETTINGS,
  tenantContext,
  tenantApps,
  tenantFields,
  listRoles,
  rolePermissions,
  roleName,
  roleCan,
  canPermission,
  currentTill,
} from './db.js';
import { backupInfo, copyLatestBackup, makeBackup, restoreBackup } from './backup.js';
import { buildBillEscpos, buildTestEscpos, buildVoucherEscpos, sendToPrinter } from './printer.js';
import {
  costCode,
  csvEscape,
  hashPin,
  moneyString,
  newId,
  nowIso,
  parseMoney,
  randomCode,
  tillStore,
  totpWindowMatch,
} from './util.js';

export class HttpError extends Error {
  constructor(status, message, extra = null) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function fail(status, message, extra = null) {
  throw new HttpError(status, message, extra);
}

// Every protected route names the permission it needs. The super admin sets
// permissions for each role. A role with * may do everything.
function need(user, permission = null) {
  if (!user) fail(401, 'Please log in.');
  if (permission && !canPermission(user, permission)) fail(403, 'Your role cannot do this.');
  return user;
}

// A route that any one of these permissions opens.
function needAny(user, permissions) {
  if (!user) fail(401, 'Please log in.');
  if (!permissions.some((p) => canPermission(user, p))) fail(403, 'Your role cannot do this.');
  return user;
}

const SUSPENDED_MSG = 'Your account has been suspended. Please contact your service provider (Surge).';

function canSeeCost(user) {
  return canPermission(user, 'costs.view');
}

// A feature the super admin turns on for this tenant. Day close is on for every shop by default.
function featureOn(key) {
  const ts = tenantSettings(tenantContext().tenant);
  if (key === 'day_close') return ts.day_close !== false;
  return !!ts[key];
}

/* --------------------------------- helpers -------------------------------- */

function setting(key) {
  return getSetting(key);
}

function settingsObject() {
  // The shop always sees a full set of values. Defaults come first, saved values win.
  const out = { ...DEFAULT_SETTINGS };
  delete out.device_id;
  const rows = db.prepare('SELECT key, value FROM settings').all();
  for (const r of rows) {
    if (r.key === 'device_id') continue;
    out[r.key] = r.value;
  }
  // A fresh shop takes the business name, address and phone from its tenant record
  // until the owner saves their own values in Shop settings.
  const tenantId = getSetting('tenant_id');
  const tenant = tenantId ? db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId) : null;
  if (tenant) {
    let ts = {};
    try {
      ts = JSON.parse(tenant.settings || '{}') || {};
    } catch {
      ts = {};
    }
    if (!out.business_name) out.business_name = tenant.name || '';
    if (!out.phone) out.phone = tenant.contact_phone || '';
    if (!out.address) out.address = String(ts.address || '');
  }
  return out;
}

// The owner runs the shop and never needs an approval code.
// A manager can use their own code. A cashier can use an owner or manager code.
function checkApproval(code, action, user) {
  if (canPermission(user, 'approvals.bypass')) {
    audit(user, 'approval_owner', 'action', action, { note: 'no code needed' });
    return user;
  }
  const clean = String(code || '').replace(/[^0-9]/g, '');
  if (!clean) fail(400, 'An approval code is needed. Ask the owner or a manager.');
  const candidates = db
    .prepare('SELECT * FROM users WHERE active = 1 AND totp_secret IS NOT NULL')
    .all()
    .filter((c) => roleCan(c.role, 'approvals.give'));
  for (const c of candidates) {
    if (!totpWindowMatch(c.totp_secret, clean)) continue;
    const used = db.prepare('SELECT id FROM approvals WHERE code = ? AND user_id = ?').get(clean, c.id);
    if (used) fail(400, 'That code was already used. Wait for the next code.');
    db.prepare('INSERT INTO approvals (id, code, user_id, action, used_at) VALUES (?,?,?,?,?)').run(
      newId('apv'),
      clean,
      c.id,
      action,
      nowIso()
    );
    audit(user, 'approval_used', 'action', action, { approved_by: c.name });
    return c;
  }
  fail(400, 'That approval code is not valid. Check the clock on the phone and the PC, or ask for a new code.');
}

function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    role: user.role,
    role_name: roleName(user.role),
    permissions: rolePermissions(user.role),
    scope: user.scope || 'tenant',
    must_change_password: !!user.must_change_pin,
  };
}

// The shop on this PC. Every tenant-scoped call checks it.
function shopContext() {
  return tenantContext();
}

function tenantSettings(tenant) {
  try {
    return JSON.parse((tenant && tenant.settings) || '{}') || {};
  } catch {
    return {};
  }
}

function requireApp(key) {
  const ctx = shopContext();
  if (!ctx.apps.includes(key)) {
    fail(403, 'This shop does not have the ' + key + ' app. Ask the platform admin to turn it on.');
  }
  return ctx;
}

function customFieldErrors(custom, tenantId) {
  const errors = [];
  for (const f of tenantFields(tenantId, 'inventory')) {
    if (!f.required) continue;
    const value = custom ? custom[f.field_key] : undefined;
    if (value === undefined || value === null || String(value).trim() === '') {
      errors.push(f.label + ' is needed.');
    }
  }
  return errors;
}

function skuRow(skuId, user) {
  const row = db
    .prepare(
      `SELECT s.id, s.code, s.size, s.product_id, p.custom_name, p.brand, p.material, p.marked_price, p.cost,
              t.name AS item_type, t.exchangeable, t.id AS item_type_id
         FROM skus s
         JOIN products p ON p.id = s.product_id
         JOIN item_types t ON t.id = p.item_type_id
        WHERE s.id = ?`
    )
    .get(skuId);
  if (!row) return null;
  return decorateSku(row, user);
}

function decorateSku(row, user) {
  const qty = stockOnHand(row.id);
  const out = {
    id: row.id,
    code: row.code,
    size: row.size,
    product_id: row.product_id,
    custom_name: row.custom_name,
    brand: row.brand,
    material: row.material,
    marked_price: row.marked_price,
    item_type: row.item_type,
    item_type_id: row.item_type_id,
    exchangeable: !!row.exchangeable,
    qty,
    damaged_qty: quarantineOnHand(row.id),
    reserved_qty: reservedOnHand(row.id),
    cost_code: costCode(row.cost, setting('cost_cipher')),
  };
  if (user && canSeeCost(user)) out.cost = row.cost;
  return out;
}

function getBillOrFail(id) {
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
  if (!bill) fail(404, 'Bill not found.');
  return bill;
}

function billWithLines(id) {
  const bill = getBillOrFail(id);
  const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ? ORDER BY created_at').all(id);
  const payments = db.prepare('SELECT * FROM payments WHERE bill_id = ?').all(id);
  return { ...bill, lines, payments };
}

// The full bill the screens, the receipt and the printer use.
function billDetails(id) {
  const bill = billWithLines(id);
  bill.loyalty = db.prepare('SELECT * FROM loyalty_credits WHERE bill_id = ?').get(bill.id) || null;
  bill.vouchers = db.prepare('SELECT * FROM vouchers WHERE source_bill_id = ?').all(bill.id);
  const who = db.prepare('SELECT name FROM users WHERE id = ?').get(bill.closed_by || bill.opened_by || '');
  bill.cashier = who ? who.name : null;
  bill.customer = bill.customer_id ? db.prepare('SELECT * FROM customers WHERE id = ?').get(bill.customer_id) || null : null;
  bill.balance_due = bill.status === 'layaway' ? Math.max(0, Number(bill.total || 0) - Number(bill.layaway_deposit || 0)) : 0;
  return bill;
}

function findOrMakeCustomer(phone, name) {
  const cleanPhone = String(phone || '').trim().slice(0, 40);
  if (!cleanPhone) return null;
  const cleanName = String(name || '').trim().slice(0, 80);
  const existing = db.prepare('SELECT * FROM customers WHERE phone = ?').get(cleanPhone);
  if (existing) {
    if (cleanName && cleanName !== existing.name) {
      db.prepare('UPDATE customers SET name = ?, updated_at = ? WHERE id = ?').run(cleanName, nowIso(), existing.id);
      return db.prepare('SELECT * FROM customers WHERE id = ?').get(existing.id);
    }
    return existing;
  }
  const id = newId('cus');
  db.prepare('INSERT INTO customers (id, phone, name, created_at, updated_at) VALUES (?,?,?,?,?)').run(
    id,
    cleanPhone,
    cleanName,
    nowIso(),
    nowIso()
  );
  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
}

function recalcBill(billId) {
  const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(billId);
  let subtotal = 0;
  let discountTotal = 0;
  let total = 0;
  for (const line of lines) {
    subtotal += line.marked_price * line.qty;
    if (line.kind === 'sale') discountTotal += line.discount_amount * line.qty;
    total += line.selling_price * line.qty;
  }
  db.prepare('UPDATE bills SET subtotal = ?, discount_total = ?, total = ?, updated_at = ? WHERE id = ?').run(
    subtotal,
    discountTotal,
    total,
    nowIso(),
    billId
  );
  return { subtotal, discountTotal, total };
}

function validateNotClosed(bill) {
  if (bill.status === 'closed') fail(400, 'This bill is already closed.');
  if (bill.status === 'void') fail(400, 'This bill was voided.');
  if (bill.status === 'layaway') fail(400, 'This is an open layaway. Collect the balance or cancel it from Held bills.');
  if (bill.status === 'cancelled' || bill.status === 'expired') fail(400, 'This bill was closed.');
}

function effectiveDiscount(bill, override) {
  if (override === undefined || override === null || override === '') return bill.discount_pct;
  const pct = Number(override);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) fail(400, 'Discount must be between 0 and 100.');
  return pct;
}

// Saved label layouts: fields placed on a 12 x 8 grid, with a fixed size and font.
// The default layout always stays.
const LABEL_GRID = { cols: 12, rows: 8 };
function cleanLabelLayouts(layouts) {
  const sizes = ['sm', 'md', 'lg', 'xl'];
  const fonts = ['sans', 'serif', 'mono'];
  const aligns = ['left', 'center', 'right'];
  const clampInt = (v, min, max, fallback) => {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };
  return (Array.isArray(layouts) ? layouts : []).slice(0, 5).map((l) => ({
    id: String(l.id || newId('lay')),
    name: String(l.name || 'Layout').trim().slice(0, 40) || 'Layout',
    fields: (Array.isArray(l.fields) ? l.fields : [])
      .map((f) => {
        const w = clampInt(f.w, 1, LABEL_GRID.cols, LABEL_GRID.cols);
        const h = clampInt(f.h, 1, LABEL_GRID.rows, 1);
        return {
          key: String(f.key || ''),
          size: sizes.includes(f.size) ? f.size : 'md',
          font: fonts.includes(f.font) ? f.font : 'sans',
          align: aligns.includes(f.align) ? f.align : 'left',
          x: Math.min(clampInt(f.x, 0, LABEL_GRID.cols - 1, 0), LABEL_GRID.cols - w),
          y: Math.min(clampInt(f.y, 0, LABEL_GRID.rows - 1, 0), LABEL_GRID.rows - h),
          w,
          h,
        };
      })
      .filter((f) => f.key),
  }));
}

function localDate() {
  return new Date().toISOString().slice(0, 10);
}

function latestDaySession(day) {
  return (
    db
      .prepare('SELECT * FROM day_sessions WHERE date = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(day) || null
  );
}

function dayIsClosed(day) {
  const s = latestDaySession(day);
  return !!(s && s.closed_at);
}

// Selling stops while today's till is closed. The screen asks to open the day again.
function ensureDayOpen() {
  if (!featureOn('day_close')) return;
  const day = localDate();
  if (dayIsClosed(day)) {
    fail(409, 'The till is closed for ' + day + '. Open the day again to keep selling.', { code: 'day_closed', date: day });
  }
}

function dayCloseView(day) {
  const sessions = db.prepare('SELECT * FROM day_sessions WHERE date = ? ORDER BY opened_at DESC, rowid DESC').all(day);
  const latest = sessions[0] || null;
  const history = db.prepare('SELECT * FROM day_sessions ORDER BY opened_at DESC, rowid DESC LIMIT 40').all();
  return {
    enabled: true,
    date: day,
    open: !(latest && latest.closed_at),
    session: latest,
    ...dayCashFigures(day),
    history,
  };
}

// Expected cash in the drawer for one day: cash kept from the bills, minus the change paid out.
function dayCashFigures(day) {
  const bills = db
    .prepare("SELECT id, total FROM bills WHERE status = 'closed' AND substr(closed_at,1,10) = ?")
    .all(day);
  // Money is counted on the day it moved: a layaway deposit counts on deposit day,
  // the balance on pickup day, and a refund on the day it was paid out.
  const payments = db
    .prepare(
      `SELECT p.bill_id, p.method, p.amount FROM payments p JOIN bills b ON b.id = p.bill_id
        WHERE b.status != 'void' AND substr(p.created_at,1,10) = ?`
    )
    .all(day);
  let cashTotal = 0;
  let cardTotal = 0;
  for (const p of payments) {
    if (p.method === 'cash') cashTotal += p.amount;
    else if (p.method === 'card') cardTotal += p.amount;
  }
  // Change is the overpayment on bills that closed today (the deposit is part of paid).
  let changePaid = 0;
  const paidStmt = db.prepare('SELECT COALESCE(SUM(amount),0) AS t FROM payments WHERE bill_id = ?');
  for (const b of bills) {
    const paid = Number(paidStmt.get(b.id).t || 0);
    changePaid += Math.max(0, paid - Math.max(0, b.total));
  }
  return { expected_cash: cashTotal - changePaid, cash_payments: cashTotal, card_payments: cardTotal, change_paid: changePaid };
}

function addLine(bill, opts = {}) {
  const { sku, description, qty, marked_price, discount_pct, selling_price, cost_snapshot, kind } = opts;
  const pct = Number(discount_pct) || 0;
  const marked = marked_price || 0;
  const selling = selling_price === undefined ? Math.round(marked * (1 - pct / 100)) : selling_price;
  const lineKind = kind || 'sale';
  const id = newId('ln');
  db.prepare(
    `INSERT INTO bill_lines (id, bill_id, sku_id, description, qty, marked_price, discount_pct, discount_amount, selling_price,
       cost_snapshot, kind, original_qty, returned_qty, source_line_id, condition, voucher_id, loyalty_id, voucher_amount, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    bill.id,
    sku ? sku.id : null,
    description,
    qty,
    marked,
    pct,
    lineKind === 'sale' ? Math.max(0, marked - selling) : 0,
    selling,
    opts.cost_snapshot || cost_snapshot || 0,
    lineKind,
    opts.original_qty !== undefined ? opts.original_qty : lineKind === 'sale' ? qty : null,
    opts.returned_qty || 0,
    opts.source_line_id || null,
    opts.condition || null,
    opts.voucher_id || null,
    opts.loyalty_id || null,
    opts.voucher_amount !== undefined ? opts.voucher_amount : null,
    nowIso()
  );
  recalcBill(bill.id);
  return id;
}

// Sale lines before credits: the base for vouchers and loyalty checks.
function billBaseTotal(billId) {
  return Number(
    db
      .prepare("SELECT COALESCE(SUM(selling_price*qty),0) AS t FROM bill_lines WHERE bill_id = ? AND kind IN ('sale','return','deduct')")
      .get(billId).t || 0
  );
}

function billSaleTotal(billId) {
  return Number(
    db.prepare("SELECT COALESCE(SUM(selling_price*qty),0) AS t FROM bill_lines WHERE bill_id = ? AND kind = 'sale'").get(billId).t || 0
  );
}

function billLoyaltyApplied(billId) {
  return Number(
    db
      .prepare(
        "SELECT COALESCE(SUM(-selling_price*qty),0) AS t FROM bill_lines WHERE bill_id = ? AND kind = 'credit' AND (loyalty_id IS NOT NULL OR description LIKE 'Loyalty credit %')"
      )
      .get(billId).t || 0
  );
}

function billVoucherApplied(billId) {
  return Number(
    db
      .prepare(
        "SELECT COALESCE(SUM(-selling_price*qty),0) AS t FROM bill_lines WHERE bill_id = ? AND kind = 'credit' AND (voucher_id IS NOT NULL OR description LIKE 'Voucher %')"
      )
      .get(billId).t || 0
  );
}

// Net paid factor for a bill: item prices after the loyalty discount applied to that bill.
// Vouchers are real tender, so they do not reduce the return value.
function netPaidFactor(billId) {
  const sale = billSaleTotal(billId);
  if (sale <= 0) return 1;
  const loyalty = Math.min(sale, billLoyaltyApplied(billId));
  return (sale - loyalty) / sale;
}

// The part of a return credit that was paid with a voucher on the original bill.
// That part goes back as voucher credit, not cash.
function voucherShare(originalBillId, creditCents) {
  const sale = billSaleTotal(originalBillId);
  const loyalty = Math.min(sale, billLoyaltyApplied(originalBillId));
  const base = sale - loyalty;
  const voucher = billVoucherApplied(originalBillId);
  if (base <= 0 || voucher <= 0) return 0;
  return Math.min(creditCents, Math.round((creditCents * Math.min(voucher, base)) / base));
}

// The earliest expiry of the vouchers used on a bill. A change voucher inherits it.
function earliestExpiry(billId) {
  const rows = db
    .prepare(
      `SELECT v.expires_at FROM bill_lines l JOIN vouchers v ON v.id = l.voucher_id
        WHERE l.bill_id = ? AND l.voucher_id IS NOT NULL AND v.expires_at IS NOT NULL AND v.expires_at != ''`
    )
    .all(billId);
  if (!rows.length) return null;
  return rows.map((r) => r.expires_at).sort()[0];
}

function makeVoucher({ amount, sourceBillId, kind, expiresAt }) {
  const code = randomCode(8);
  db.prepare(
    'INSERT INTO vouchers (id, code, amount, status, source_bill_id, kind, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?)'
  ).run(newId('vch'), code, amount, 'issued', sourceBillId || null, kind || 'return', expiresAt || null, nowIso());
  return { code, amount, expires_at: expiresAt || null, kind: kind || 'return' };
}

// Redeem the vouchers and loyalty code used on a bill. A voucher is used in full;
// any unspent rest becomes a new single-use voucher with the earliest expiry.
// Returns the change vouchers. Must run inside a transaction.
function applyBillCredits(bill, lines, closedAt, user, number) {
  const changeVouchers = [];
  for (const line of lines) {
    if (line.kind !== 'credit') continue;
    const applied = Math.abs(line.selling_price * line.qty);
    const isVoucher = line.voucher_id || /^Voucher /i.test(line.description);
    if (isVoucher) {
      let voucher = line.voucher_id ? db.prepare('SELECT * FROM vouchers WHERE id = ?').get(line.voucher_id) : null;
      if (!voucher) {
        const m = /^Voucher\s+([A-Z0-9]+)/i.exec(line.description);
        voucher = m ? db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(m[1].toUpperCase()) : null;
      }
      if (!voucher) continue;
      if (voucher.status !== 'issued') fail(400, 'Voucher ' + voucher.code + ' was already used.');
      db.prepare("UPDATE vouchers SET status = 'redeemed', redeemed_bill_id = ?, redeemed_at = ? WHERE id = ? AND status = 'issued'").run(
        bill.id,
        closedAt,
        voucher.id
      );
      const value = Number(line.voucher_amount ?? voucher.amount);
      const left = value - applied;
      if (left > 0) {
        const nv = makeVoucher({ amount: left, sourceBillId: bill.id, kind: 'change', expiresAt: earliestExpiry(bill.id) });
        changeVouchers.push(nv);
        audit(user, 'voucher_change_issued', 'voucher', nv.code, {
          from: voucher.code,
          amount: left,
          bill: number,
          expires_at: nv.expires_at,
        });
      }
    } else {
      let loy = line.loyalty_id ? db.prepare('SELECT * FROM loyalty_credits WHERE id = ?').get(line.loyalty_id) : null;
      if (!loy) {
        const m = /^Loyalty credit\s+([A-Z0-9]+)/i.exec(line.description);
        loy = m ? db.prepare('SELECT * FROM loyalty_credits WHERE upper(code) = ?').get(m[1].toUpperCase()) : null;
      }
      if (loy) {
        if (loy.status !== 'issued') fail(400, 'Loyalty code ' + loy.code + ' was already used.');
        db.prepare(
          "UPDATE loyalty_credits SET status = 'redeemed', redeemed_bill_id = ?, redeemed_at = ? WHERE id = ? AND status = 'issued'"
        ).run(bill.id, closedAt, loy.id);
      }
    }
  }
  return changeVouchers;
}

/* ------------------------------- layaways --------------------------------- */
// A layaway keeps its pieces in the reserved bucket and takes a deposit.
// The balance is collected later. When a layaway expires or is cancelled, the
// reserved pieces go back to sellable stock.

function moveLayawayStock(bill, mode, user, reason) {
  // mode: 'reserve' (sellable -> reserved), 'release' (reserved -> sellable),
  // 'collect' (reserved -> sold).
  const lines = db.prepare("SELECT * FROM bill_lines WHERE bill_id = ? AND kind = 'sale'").all(bill.id);
  if (mode === 'reserve') {
    const need = new Map();
    for (const l of lines) {
      if (!l.sku_id) continue;
      need.set(l.sku_id, (need.get(l.sku_id) || 0) + l.qty);
    }
    for (const [skuId, qty] of need) {
      if (stockOnHand(skuId) < qty) {
        const sku = db.prepare('SELECT code FROM skus WHERE id = ?').get(skuId);
        fail(400, 'Not enough stock for ' + (sku ? sku.code : skuId) + '.');
      }
    }
    for (const [skuId, qty] of need) {
      addStockMove({ sku_id: skuId, qty: -qty, kind: 'layaway_reserve', bill_id: bill.id, user_id: user ? user.id : null });
      addStockMove({ sku_id: skuId, qty, kind: 'layaway_reserve', bill_id: bill.id, user_id: user ? user.id : null, bucket: 'reserved' });
    }
    return;
  }
  for (const l of lines) {
    if (!l.sku_id) continue;
    if (mode === 'collect') {
      addStockMove({ sku_id: l.sku_id, qty: -l.qty, kind: 'sale', bill_id: bill.id, user_id: user ? user.id : null, bucket: 'reserved' });
    } else {
      addStockMove({ sku_id: l.sku_id, qty: -l.qty, kind: 'layaway_release', reason, bill_id: bill.id, user_id: user ? user.id : null, bucket: 'reserved' });
      addStockMove({ sku_id: l.sku_id, qty: l.qty, kind: 'layaway_release', reason, bill_id: bill.id, user_id: user ? user.id : null });
    }
  }
}

// Release every layaway that passed its expiry date and turn the deposit into a voucher.
export function expireLayaways() {
  const now = nowIso();
  const due = db
    .prepare("SELECT * FROM bills WHERE status = 'layaway' AND layaway_expires_at IS NOT NULL AND layaway_expires_at != '' AND layaway_expires_at <= ?")
    .all(now);
  if (!due.length) return 0;
  return tx(() => {
    let count = 0;
    for (const bill of due) {
      const still = db.prepare("SELECT * FROM bills WHERE id = ? AND status = 'layaway'").get(bill.id);
      if (!still) continue;
      moveLayawayStock(still, 'release', null, 'layaway expired ' + still.id);
      const deposit = Number(still.layaway_deposit || 0);
      let voucher = null;
      if (deposit > 0) {
        voucher = makeVoucher({ amount: deposit, sourceBillId: still.id, kind: 'layaway_deposit', expiresAt: null });
      }
      db.prepare("UPDATE bills SET status = 'expired', closed_at = ?, updated_at = ? WHERE id = ?").run(now, now, still.id);
      audit(null, 'layaway_expired', 'bill', still.id, {
        deposit,
        voucher: voucher ? voucher.code : null,
      });
      count++;
    }
    return count;
  });
}

// Return/exchange bills reverse the loyalty credit of the original bill.
// Active code: reduce it in proportion to the value returned (or void it).
// Redeemed code: deduct its value from this return once, so it cannot be double-dipped.
function adjustLoyaltyOnReturn(bill, user) {
  if (!bill.original_bill_id) return null;
  const returnLines = db.prepare("SELECT * FROM bill_lines WHERE bill_id = ? AND kind = 'return'").all(bill.id);
  if (!returnLines.length) return null;
  const loyalty = db
    .prepare('SELECT * FROM loyalty_credits WHERE bill_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(bill.original_bill_id);
  if (!loyalty) return null;
  if (loyalty.status === 'issued') {
    const originalSale = billSaleTotal(bill.original_bill_id);
    if (originalSale <= 0) return null;
    const returnedNow = returnLines.reduce((s, l) => s + Math.abs(l.selling_price) * l.qty, 0);
    const prior = Number(
      db
        .prepare(
          `SELECT COALESCE(SUM(-l.selling_price*l.qty),0) AS t FROM bill_lines l JOIN bills b ON b.id = l.bill_id
            WHERE b.original_bill_id = ? AND b.status = 'closed' AND b.id != ? AND l.kind = 'return'`
        )
        .get(bill.original_bill_id, bill.id).t || 0
    );
    const ratio = Math.min(1, (prior + returnedNow) / originalSale);
    const base = Number(loyalty.original_amount ?? loyalty.amount);
    let next = Math.max(0, Math.round(base * (1 - ratio)));
    if (next > loyalty.amount) next = loyalty.amount;
    if (next <= 0) {
      db.prepare("UPDATE loyalty_credits SET status = 'void', amount = 0 WHERE id = ?").run(loyalty.id);
      audit(user, 'loyalty_voided_on_return', 'loyalty', loyalty.code, { bill: bill.id, original: bill.original_bill_id });
      return { code: loyalty.code, action: 'void', amount: 0 };
    }
    if (next < loyalty.amount) {
      db.prepare('UPDATE loyalty_credits SET amount = ? WHERE id = ?').run(next, loyalty.id);
      audit(user, 'loyalty_reduced_on_return', 'loyalty', loyalty.code, {
        bill: bill.id,
        from: loyalty.amount,
        to: next,
      });
      return { code: loyalty.code, action: 'reduced', amount: next, from: loyalty.amount };
    }
    return null;
  }
  if (loyalty.status === 'redeemed') {
    const remaining = Math.max(0, Number(loyalty.amount || 0) - Number(loyalty.deducted || 0));
    if (!remaining) return null;
    const netCredit = Math.max(0, -billBaseTotal(bill.id));
    const deduction = Math.min(remaining, netCredit);
    if (deduction <= 0) return null;
    addLine(bill, {
      sku: null,
      description: 'Loyalty ' + loyalty.code + ' already used on another bill',
      qty: 1,
      marked_price: 0,
      selling_price: deduction,
      kind: 'deduct',
    });
    db.prepare('UPDATE loyalty_credits SET deducted = deducted + ? WHERE id = ?').run(deduction, loyalty.id);
    audit(user, 'loyalty_deducted_on_return', 'loyalty', loyalty.code, { bill: bill.id, amount: deduction });
    return { code: loyalty.code, action: 'deducted', amount: deduction };
  }
  return null;
}

/* ---------------------------------- api ----------------------------------- */

// Each request carries the code of the till that sent it (the x-till header).
function requestTill(req) {
  const raw = String((req.headers && req.headers['x-till']) || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  return raw || String(getSetting('device_code', 'A') || 'A').toUpperCase();
}

export function handleApi(req, res, url, body, user) {
  return tillStore.run(requestTill(req), () => handleApiRoute(req, res, url, body, user));
}

async function handleApiRoute(req, res, url, body, user) {
  const path = url.pathname.replace(/^\/api/, '');
  const parts = path.split('/').filter(Boolean);
  const method = req.method;

  /* ------------------------------ auth ----------------------------------- */
  if (path === '/login' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    const pin = String(body.pin || '').trim();
    const row = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
    const { verifyPin } = await import('./util.js');
    if (!row || !verifyPin(pin, row.pin_hash)) fail(401, 'Wrong username or password.');
    const ctx = shopContext();
    if (ctx.tenant.status === 'suspended') fail(403, SUSPENDED_MSG);
    const token = newId('ses') + randomCode(10, 'abcdefghijkmnpqrstuvwxyz23456789');
    db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)').run(token, row.id, nowIso());
    audit(row, 'login', 'user', row.id, { device: currentTill() });
    return { token, user: publicUser(row) };
  }

  if (path === '/logout' && method === 'POST') {
    if (user) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
    return { ok: true };
  }

  if (path === '/me' && method === 'GET') {
    return { user: user ? publicUser(user) : null, settings: settingsObject() };
  }

  if (path === '/bootstrap' && method === 'GET') {
    if (user && user.scope === 'platform') {
      return { user: publicUser(user), scope: 'platform', settings: {}, item_types: [], apps: [], fields: [], tenant: null };
    }
    const ctx = shopContext();
    if (ctx.tenant.status === 'suspended') fail(403, SUSPENDED_MSG);
    const ts = tenantSettings(ctx.tenant);
    return {
      user: user ? publicUser(user) : null,
      scope: user ? 'tenant' : null,
      settings: settingsObject(),
      tenant: {
        id: ctx.tenant.id,
        name: ctx.tenant.name,
        code: ctx.tenant.code,
        status: ctx.tenant.status,
        pos_title: String(ts.pos_title || ''),
        features: { day_close: ts.day_close !== false, icon_buttons: !!ts.icon_buttons },
      },
      apps: ctx.apps,
      fields: ctx.fields,
      item_types: db.prepare('SELECT * FROM item_types ORDER BY name').all().map((t) => ({
        ...t,
        sizes: JSON.parse(t.sizes),
        exchangeable: !!t.exchangeable,
      })),
    };
  }

  // A platform login must not act as a shop user.
  if (user && user.scope === 'platform') {
    fail(403, 'This is a platform login. Use a shop login to use the shop apps.');
  }

  // The first start makes default passwords. Nothing else works until they change.
  const PASSWORD_ROUTES = ['/users/me/password', '/users/me/pin'];
  if (user && user.must_change_pin && !PASSWORD_ROUTES.includes(path)) {
    fail(403, 'Choose your own password first. The shop opens after that.');
  }

  // A suspended tenant loses its shop apps. The super admin can turn it back on.
  if (user) {
    const ctx = shopContext();
    if (ctx.tenant.status === 'suspended') fail(403, SUSPENDED_MSG);
  }

  /* ---------------------------- item types -------------------------------- */
  if (path === '/item-types' && method === 'GET') {
    need(user, 'inventory.view');
    requireApp('inventory');
    return db
      .prepare('SELECT * FROM item_types ORDER BY name')
      .all()
      .map((t) => ({ ...t, sizes: JSON.parse(t.sizes), exchangeable: !!t.exchangeable }));
  }

  if (path === '/item-types' && method === 'POST') {
    need(user, 'settings.manage');
    const name = String(body.name || '').trim();
    if (!name) fail(400, 'Name is needed.');
    const sizes = (Array.isArray(body.sizes) ? body.sizes : String(body.sizes || '').split(','))
      .map((s) => String(s).trim())
      .filter(Boolean);
    if (!sizes.length) fail(400, 'At least one size is needed.');
    const same = db.prepare('SELECT id FROM item_types WHERE lower(name) = lower(?)').get(name);
    if (same) fail(400, 'An item type with that name already exists.');
    const id = newId('itp');
    db.prepare(
      'INSERT INTO item_types (id, name, sizes, exchangeable, created_at, updated_at) VALUES (?,?,?,?,?,?)'
    ).run(id, name, JSON.stringify(sizes), body.exchangeable === false ? 0 : 1, nowIso(), nowIso());
    logOp('item_type', id, 'insert', { name, sizes });
    audit(user, 'item_type_created', 'item_type', id, { name });
    return { id };
  }

  if (parts[0] === 'item-types' && parts[1] && method === 'PATCH') {
    need(user, 'settings.manage');
    const t = db.prepare('SELECT * FROM item_types WHERE id = ?').get(parts[1]);
    if (!t) fail(404, 'Item type not found.');
    const name = body.name !== undefined ? String(body.name).trim() || t.name : t.name;
    const sizes =
      body.sizes !== undefined
        ? JSON.stringify(
            (Array.isArray(body.sizes) ? body.sizes : String(body.sizes).split(','))
              .map((s) => String(s).trim())
              .filter(Boolean)
          )
        : t.sizes;
    const exch = body.exchangeable !== undefined ? (body.exchangeable ? 1 : 0) : t.exchangeable;
    const clash = db.prepare('SELECT id FROM item_types WHERE lower(name) = lower(?) AND id <> ?').get(name, t.id);
    if (clash) fail(400, 'An item type with that name already exists.');
    db.prepare('UPDATE item_types SET name = ?, sizes = ?, exchangeable = ?, updated_at = ? WHERE id = ?').run(
      name,
      sizes,
      exch,
      nowIso(),
      t.id
    );
    logOp('item_type', t.id, 'update', { name, sizes });
    audit(user, 'item_type_changed', 'item_type', t.id, { name });
    return { ok: true };
  }

  // An item type that items still use cannot go.
  if (parts[0] === 'item-types' && parts[1] && method === 'DELETE' && parts.length === 2) {
    need(user, 'settings.manage');
    const t = db.prepare('SELECT * FROM item_types WHERE id = ?').get(parts[1]);
    if (!t) fail(404, 'Item type not found.');
    const used = Number(db.prepare('SELECT COUNT(*) AS c FROM products WHERE item_type_id = ?').get(t.id).c || 0);
    if (used) fail(400, 'This item type is used by ' + used + ' item(s). Delete those items first.');
    db.prepare('DELETE FROM item_types WHERE id = ?').run(t.id);
    audit(user, 'item_type_deleted', 'item_type', t.id, { name: t.name });
    return { ok: true };
  }

  /* ----------------------------- products --------------------------------- */
  if (path === '/products' && method === 'GET') {
    need(user, 'inventory.view');
    requireApp('inventory');
    const q = '%' + String(url.searchParams.get('q') || '').trim().toLowerCase() + '%';
    const rows = db
      .prepare(
        `SELECT p.*, t.name AS item_type
           FROM products p JOIN item_types t ON t.id = p.item_type_id
          WHERE lower(p.custom_name) LIKE ? OR lower(p.brand) LIKE ? OR lower(t.name) LIKE ?
          ORDER BY p.created_at DESC LIMIT 200`
      )
      .all(q, q, q);
    const sizesStmt = db.prepare('SELECT id, code, size FROM skus WHERE product_id = ? ORDER BY size');
    return rows.map((p) => {
      const row = {
        ...p,
        custom: JSON.parse(p.custom || '{}'),
        cost_code: costCode(p.cost, setting('cost_cipher')),
        skus: sizesStmt.all(p.id).map((s) => ({ ...s, qty: stockOnHand(s.id) })),
      };
      if (!canSeeCost(user)) delete row.cost;
      return row;
    });
  }

  /* --------------------------- stock shipments ---------------------------- */
  // A stock is one shipment. Many items can come in one stock.

  function jsonOr(text, fallback) {
    try {
      return JSON.parse(text || '') || fallback;
    } catch {
      return fallback;
    }
  }

  function makeShipment(fields, who, source) {
    const id = newId('stk');
    const number = nextStockNumber();
    const name = String(fields.name || '').trim();
    db.prepare(
      'INSERT INTO stocks (id, number, name, supplier, invoice_no, note, source, pieces, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
    ).run(
      id,
      number,
      name,
      String(fields.supplier || ''),
      String(fields.invoice_no || ''),
      String(fields.note || ''),
      source || 'manual',
      0,
      who ? who.id : null,
      nowIso()
    );
    logOp('stock', id, 'insert', { number, name, source: source || 'manual' });
    return { id, number, name };
  }

  // One item of a shipment: the product, its sizes, and the pieces of each size.
  function addItemToShipment(stock, body, who, errors) {
    const name = String(body.custom_name || '').trim();
    if (!name) {
      errors.push('An item needs a name.');
      return null;
    }
    const type = db.prepare('SELECT * FROM item_types WHERE id = ?').get(String(body.item_type_id || ''));
    if (!type) {
      errors.push(name + ': pick an item type.');
      return null;
    }
    const fieldErrors = customFieldErrors(body.custom || {}, shopContext().tenant.id);
    if (fieldErrors.length) {
      errors.push(name + ': ' + fieldErrors.join(' '));
      return null;
    }
    const cost = parseMoney(body.cost);
    let marked = parseMoney(body.marked_price);
    if (!marked && body.target_price) {
      const markup = getNumber('marked_markup_pct', 25);
      marked = Math.round(parseMoney(body.target_price) * (1 + markup / 100));
    }
    if (marked <= 0) {
      errors.push(name + ': enter a marked price or a target price.');
      return null;
    }
    // Two ways to receive an item: pieces for each size, or one simple quantity.
    const qtyMode = String(body.mode || '').toLowerCase() === 'qty';
    let sizes;
    if (qtyMode) {
      const qty = Math.max(0, Math.round(Number(body.qty ?? body.quantity) || 0));
      if (qty <= 0) {
        errors.push(name + ': enter a quantity of pieces.');
        return null;
      }
      sizes = [{ size: '', qty }];
    } else {
      // A size is stock only when it has pieces.
      sizes = (Array.isArray(body.sizes) ? body.sizes : [])
        .map((s) => ({ size: String(s.size || '').trim(), qty: Math.max(0, Math.round(Number(s.qty) || 0)) }))
        .filter((s) => s.size && s.qty > 0);
      if (!sizes.length) {
        errors.push(name + ': add at least one size with pieces.');
        return null;
      }
    }
    const productId = newId('prd');
    db.prepare(
      `INSERT INTO products (id, item_type_id, brand, origin, material, custom_name, cost, marked_price, custom, created_at, updated_at, device_id, stock_id)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      productId,
      type.id,
      String(body.brand || ''),
      String(body.origin || ''),
      String(body.material || ''),
      name,
      cost,
      marked,
      JSON.stringify(body.custom || {}),
      nowIso(),
      nowIso(),
      deviceId(),
      stock.id
    );
    logOp('product', productId, 'insert', { item_type_id: type.id, cost, marked_price: marked, stock_id: stock.id });

    const created = [];
    for (const s of sizes) {
      // The sequential code is also the SKU primary key.
      const code = nextSkuCode();
      db.prepare('INSERT INTO skus (id, product_id, size, code, created_at, updated_at, device_id) VALUES (?,?,?,?,?,?,?)').run(
        code,
        productId,
        s.size,
        code,
        nowIso(),
        nowIso(),
        deviceId()
      );
      logOp('sku', code, 'insert', { product_id: productId, size: s.size, code });
      addStockMove({
        sku_id: code,
        qty: s.qty,
        kind: 'receive',
        reason: 'stock:' + stock.number,
        user_id: who ? who.id : null,
        stock_id: stock.id,
      });
      created.push({ id: code, code, size: s.size, qty: s.qty });
    }
    return { id: productId, name, mode: qtyMode ? 'qty' : 'sizes', skus: created };
  }

  // One item in its own new stock. Kept for the single-item form.
  if (path === '/products' && method === 'POST') {
    need(user, 'inventory.add');
    requireApp('inventory');
    return tx(() => {
      const stock = makeShipment(
        {
          name: body.name || body.supplier || String(body.custom_name || '').trim() || 'Stock',
          supplier: body.supplier,
          source: 'manual',
        },
        user
      );
      const errors = [];
      const made = addItemToShipment(stock, body, user, errors);
      if (!made) fail(400, errors.join(' ') || 'The item was not added.');
      const pieces = made.skus.reduce((s, x) => s + x.qty, 0);
      db.prepare('UPDATE stocks SET pieces = ? WHERE id = ?').run(pieces, stock.id);
      audit(user, 'product_created', 'product', made.id, { name: made.name, stock: stock.number, pieces });
      return { id: made.id, skus: made.skus, stock_id: stock.id, stock_number: stock.number };
    });
  }

  // A whole shipment in one go: supplier, invoice and many items.
  if (path === '/stocks' && method === 'POST') {
    need(user, 'inventory.add');
    requireApp('inventory');
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) fail(400, 'Add at least one item to this stock.');
    return tx(() => {
      const suggestedName =
        String(body.name || '').trim() ||
        String(body.supplier || '').trim() ||
        String(items[0]?.custom_name || '').trim() ||
        'Stock';
      const stock = makeShipment({ ...body, name: suggestedName }, user, 'manual');
      const errors = [];
      const made = [];
      for (const item of items) {
        const row = addItemToShipment(stock, item, user, errors);
        if (row) made.push(row);
      }
      if (!made.length) fail(400, errors.join(' ') || 'No item was added.');
      const pieces = made.reduce((s, it) => s + it.skus.reduce((a, x) => a + x.qty, 0), 0);
      db.prepare('UPDATE stocks SET pieces = ? WHERE id = ?').run(pieces, stock.id);
      audit(user, 'stock_created', 'stock', stock.id, { number: stock.number, items: made.length, pieces });
      return { stock_id: stock.id, number: stock.number, pieces, items: made, errors };
    });
  }

  if (path === '/stocks' && method === 'GET') {
    need(user, 'inventory.view');
    requireApp('inventory');
    const raw = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const q = '%' + raw + '%';
    return db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM products p WHERE p.stock_id = s.id) AS item_count
           FROM stocks s
          WHERE ? = '' OR lower(COALESCE(s.name,'')) LIKE ? OR lower(s.number) LIKE ?
             OR lower(COALESCE(s.supplier,'')) LIKE ? OR lower(COALESCE(s.invoice_no,'')) LIKE ?
             OR lower(COALESCE(s.note,'')) LIKE ?
          ORDER BY s.created_at DESC LIMIT 300`
      )
      .all(raw, q, q, q, q, q);
  }

  if (parts[0] === 'stocks' && parts[1] && parts.length === 2 && method === 'GET') {
    need(user, 'inventory.view');
    requireApp('inventory');
    const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(parts[1]);
    if (!stock) fail(404, 'Stock not found.');
    const sizesStmt = db.prepare('SELECT id, code, size FROM skus WHERE product_id = ? ORDER BY size');
    const receivedStmt = db.prepare(
      "SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ? AND stock_id = ? AND kind IN ('receive','adjustment','purchase_return')"
    );
    const items = db
      .prepare(
        `SELECT p.*, t.name AS item_type FROM products p JOIN item_types t ON t.id = p.item_type_id
          WHERE p.stock_id = ? ORDER BY p.custom_name`
      )
      .all(stock.id)
      .map((p) => {
        const skus = sizesStmt.all(p.id).map((s) => ({
          ...s,
          qty: stockOnHand(s.id),
          stock_qty: Number(receivedStmt.get(s.id, stock.id)?.q || 0),
        }));
        const row = {
          ...p,
          custom: jsonOr(p.custom, {}),
          cost_code: costCode(p.cost, setting('cost_cipher')),
          mode: skus.length === 1 && skus[0].size === '' ? 'qty' : 'sizes',
          skus,
        };
        if (!canSeeCost(user)) delete row.cost;
        return row;
      });
    const credits = db
      .prepare('SELECT * FROM supplier_credits WHERE stock_id = ? ORDER BY created_at DESC')
      .all(stock.id)
      .map((c) => ({ ...c, items: jsonOr(c.items, []) }));
    return { ...stock, items, credits };
  }

  // Send pieces back to the supplier. Stock goes down and a supplier credit note is made.
  if (parts[0] === 'stocks' && parts[1] && parts[2] === 'returns' && method === 'POST') {
    need(user, 'inventory.add');
    requireApp('inventory');
    const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(parts[1]);
    if (!stock) fail(404, 'Stock not found.');
    const rows = Array.isArray(body.items) ? body.items : [];
    const note = String(body.note || '').trim().slice(0, 200);
    if (!rows.length) fail(400, 'Choose at least one piece to return.');
    return tx(() => {
      const lines = [];
      let total = 0;
      for (const entry of rows) {
        const skuId = String(entry.sku_id || '');
        const qty = Math.round(Number(entry.qty) || 0);
        if (!skuId || qty <= 0) continue;
        const info = db
          .prepare(
            `SELECT s.id, s.size, s.product_id, p.custom_name, p.cost, p.stock_id
               FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?`
          )
          .get(skuId);
        if (!info || info.stock_id !== stock.id) fail(400, 'That piece is not on this stock.');
        const received = Number(
          db
            .prepare(
              "SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ? AND stock_id = ? AND kind IN ('receive','adjustment','purchase_return')"
            )
            .get(skuId, stock.id).q || 0
        );
        const available = Math.max(0, Math.min(received, stockOnHand(skuId)));
        if (qty > available) {
          fail(400, info.custom_name + (info.size ? ' ' + info.size : '') + ': only ' + available + ' piece(s) can go back.');
        }
        addStockMove({
          sku_id: skuId,
          qty: -qty,
          kind: 'purchase_return',
          reason: 'purchase return: ' + stock.number + (note ? ' · ' + note : ''),
          user_id: user.id,
          stock_id: stock.id,
        });
        const value = qty * (info.cost || 0);
        lines.push({ sku_id: skuId, size: info.size || '', custom_name: info.custom_name, qty, cost: info.cost || 0, value });
        total += value;
      }
      if (!lines.length) fail(400, 'Choose at least one piece to return.');
      const creditNo = nextSupplierCreditNumber();
      const id = newId('scr');
      const createdAt = nowIso();
      db.prepare(
        'INSERT INTO supplier_credits (id, credit_no, stock_id, supplier, invoice_no, amount, note, items, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)'
      ).run(id, creditNo, stock.id, stock.supplier || '', stock.invoice_no || '', total, note, JSON.stringify(lines), user.id, createdAt);
      const pieces = Number(
        db
          .prepare(
            "SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE stock_id = ? AND kind IN ('receive','adjustment','purchase_return')"
          )
          .get(stock.id).q || 0
      );
      db.prepare('UPDATE stocks SET pieces = ? WHERE id = ?').run(pieces, stock.id);
      logOp('stock', stock.id, 'update', { pieces, credit: creditNo });
      audit(user, 'purchase_return', 'stock', stock.id, {
        number: stock.number,
        credit: creditNo,
        amount: total,
        items: lines.length,
      });
      return {
        credit: {
          id,
          credit_no: creditNo,
          stock_id: stock.id,
          supplier: stock.supplier || '',
          invoice_no: stock.invoice_no || '',
          amount: total,
          note,
          items: lines,
          created_at: createdAt,
        },
        pieces,
      };
    });
  }

  // Edit a stock shipment (owner only): its name, supplier, note and each item.
  function setStockReceived(stock, skuId, targetQty, user, productName) {
    const current = Number(
      db
        .prepare(
          "SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE sku_id = ? AND stock_id = ? AND kind IN ('receive','adjustment','purchase_return')"
        )
        .get(skuId, stock.id)?.q || 0
    );
    const delta = targetQty - current;
    if (!delta) return 0;
    addStockMove({
      sku_id: skuId,
      qty: delta,
      kind: 'adjustment',
      reason: 'stock edit: ' + stock.number + (productName ? ' · ' + productName : ''),
      user_id: user.id,
      stock_id: stock.id,
    });
    return delta;
  }

  if (parts[0] === 'stocks' && parts[1] && parts.length === 2 && method === 'PATCH') {
    need(user, 'stocks.edit');
    requireApp('inventory');
    const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(parts[1]);
    if (!stock) fail(404, 'Stock not found.');
    const name = body.name !== undefined ? String(body.name).trim() : stock.name || '';
    if (!name) fail(400, 'A stock name is needed.');
    const supplier = body.supplier !== undefined ? String(body.supplier || '') : stock.supplier || '';
    const invoiceNo = body.invoice_no !== undefined ? String(body.invoice_no || '') : stock.invoice_no || '';
    const note = body.note !== undefined ? String(body.note || '') : stock.note || '';
    const items = Array.isArray(body.items) ? body.items : [];
    tx(() => {
      db.prepare('UPDATE stocks SET name = ?, supplier = ?, invoice_no = ?, note = ? WHERE id = ?').run(
        name.slice(0, 120),
        supplier,
        invoiceNo,
        note,
        stock.id
      );
      let piecesDelta = 0;
      for (const item of items) {
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(String(item.id || ''));
        if (!product || product.stock_id !== stock.id) continue;
        const itemName = item.custom_name !== undefined ? String(item.custom_name).trim() : product.custom_name;
        if (!itemName) fail(400, 'An item needs a name.');
        const marked =
          item.marked_price !== undefined && String(item.marked_price).trim() !== ''
            ? parseMoney(item.marked_price)
            : product.marked_price;
        const cost =
          canSeeCost(user) && item.cost !== undefined && String(item.cost).trim() !== ''
            ? parseMoney(item.cost)
            : product.cost;
        db.prepare(
          'UPDATE products SET custom_name = ?, brand = ?, material = ?, origin = ?, marked_price = ?, cost = ?, updated_at = ? WHERE id = ?'
        ).run(
          itemName,
          item.brand !== undefined ? String(item.brand || '') : product.brand,
          item.material !== undefined ? String(item.material || '') : product.material,
          item.origin !== undefined ? String(item.origin || '') : product.origin,
          marked,
          cost,
          nowIso(),
          product.id
        );
        const existingSkus = db.prepare('SELECT * FROM skus WHERE product_id = ? ORDER BY size').all(product.id);
        const mode = String(item.mode || '').toLowerCase() === 'qty' ? 'qty' : 'sizes';
        if (mode === 'qty') {
          const target = Math.max(0, Math.round(Number(item.qty) || 0));
          let sku = existingSkus[0];
          if (!sku) {
            const code = nextSkuCode();
            db.prepare('INSERT INTO skus (id, product_id, size, code, created_at, updated_at, device_id) VALUES (?,?,?,?,?,?,?)').run(
              code,
              product.id,
              '',
              code,
              nowIso(),
              nowIso(),
              deviceId()
            );
            logOp('sku', code, 'insert', { product_id: product.id, size: '', code });
            sku = db.prepare('SELECT * FROM skus WHERE id = ?').get(code);
          }
          piecesDelta += setStockReceived(stock, sku.id, target, user, itemName);
        } else {
          const rows = Array.isArray(item.sizes) ? item.sizes : [];
          for (const row of rows) {
            const size = String(row.size || '').trim();
            if (!size) continue;
            const target = Math.max(0, Math.round(Number(row.qty) || 0));
            let sku = existingSkus.find((s) => s.size === size);
            if (!sku) {
              if (target <= 0) continue;
              const code = nextSkuCode();
              db.prepare('INSERT INTO skus (id, product_id, size, code, created_at, updated_at, device_id) VALUES (?,?,?,?,?,?,?)').run(
                code,
                product.id,
                size,
                code,
                nowIso(),
                nowIso(),
                deviceId()
              );
              logOp('sku', code, 'insert', { product_id: product.id, size, code });
              sku = db.prepare('SELECT * FROM skus WHERE id = ?').get(code);
              existingSkus.push(sku);
            }
            piecesDelta += setStockReceived(stock, sku.id, target, user, itemName);
          }
        }
      }
      const pieces = Number(
        db
          .prepare(
            "SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE stock_id = ? AND kind IN ('receive','adjustment','purchase_return')"
          )
          .get(stock.id)?.q || 0
      );
      db.prepare('UPDATE stocks SET pieces = ? WHERE id = ?').run(pieces, stock.id);
      logOp('stock', stock.id, 'update', { name, pieces, piecesDelta });
      audit(user, 'stock_edited', 'stock', stock.id, { number: stock.number, name, pieces, items: items.length });
    });
    const fresh = db.prepare('SELECT * FROM stocks WHERE id = ?').get(stock.id);
    return { ok: true, id: fresh.id, number: fresh.number, name: fresh.name, pieces: fresh.pieces };
  }

  /* -------------------------------- skus ---------------------------------- */
  if (path === '/skus' && method === 'GET') {
    needAny(user, ['inventory.view', 'sell.use']);
    requireApp('inventory');
    const raw = String(url.searchParams.get('q') || '').trim();
    const q = '%' + raw.toLowerCase() + '%';
    const typeId = String(url.searchParams.get('type') || '').trim();
    const sort = String(url.searchParams.get('sort') || 'name').trim();
    const order =
      sort === 'added'
        ? 'p.created_at DESC, s.code DESC'
        : sort === 'stock'
          ? 'st.number DESC, p.custom_name COLLATE NOCASE'
          : 'p.custom_name COLLATE NOCASE, s.size';
    const where = [
      `(upper(s.code) LIKE upper(?) OR lower(p.custom_name) LIKE ? OR lower(p.brand) LIKE ?
        OR lower(p.material) LIKE ? OR lower(t.name) LIKE ? OR lower(s.size) LIKE ?)`,
    ];
    const args = [q, q, q, q, q, q];
    if (typeId) {
      where.push('t.id = ?');
      args.push(typeId);
    }
    if (String(url.searchParams.get('hide_zero') || '') === '1') {
      where.push("COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.sku_id = s.id AND COALESCE(m.bucket,'sellable') = 'sellable'),0) <> 0");
    }
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, s.product_id, s.created_at, p.stock_id, p.custom_name, p.brand,
                p.custom, p.material, p.marked_price, p.cost, t.name AS item_type, t.exchangeable,
                t.id AS item_type_id, st.number AS stock_number
           FROM skus s
           JOIN products p ON p.id = s.product_id
           JOIN item_types t ON t.id = p.item_type_id
           LEFT JOIN stocks st ON st.id = p.stock_id
          WHERE ${where.join(' AND ')}
          ORDER BY ${order}
          LIMIT 500`
      )
      .all(...args);
    return rows.map((r) => {
      const out = decorateSku(r, user);
      out.created_at = r.created_at;
      out.stock_id = r.stock_id || '';
      out.stock_number = r.stock_number || '';
      out.custom = jsonOr(r.custom, {});
      return out;
    });
  }

  if (path === '/sku-by-code' && method === 'GET') {
    needAny(user, ['inventory.view', 'sell.use']);
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const row = db.prepare('SELECT id FROM skus WHERE upper(code) = ?').get(code);
    if (!row) fail(404, 'No item with that code.');
    return skuRow(row.id, user);
  }

  /* -------------------------------- stock --------------------------------- */
  // Change the stock of one item and edit the item information in the same pop-up.
  if (path === '/stock/adjust' && method === 'POST') {
    need(user, 'inventory.edit');
    requireApp('inventory');
    let sku = body.sku_id ? db.prepare('SELECT * FROM skus WHERE id = ?').get(String(body.sku_id)) : null;
    const productId = String(body.product_id || '');
    const size = String(body.size || '').trim();
    let made = false;

    // A size can get its first stock later. The SKU is made then, not when the product is made.
    if (!sku && productId && size) {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
      if (!product) fail(404, 'Product not found.');
      sku = db.prepare('SELECT * FROM skus WHERE product_id = ? AND size = ?').get(productId, size);
      if (!sku) {
        const code = nextSkuCode();
        db.prepare(
          'INSERT INTO skus (id, product_id, size, code, created_at, updated_at, device_id) VALUES (?,?,?,?,?,?,?)'
        ).run(code, productId, size, code, nowIso(), nowIso(), deviceId());
        logOp('sku', code, 'insert', { product_id: productId, size, code });
        sku = db.prepare('SELECT * FROM skus WHERE id = ?').get(code);
        made = true;
      }
    }
    if (!sku) fail(404, 'SKU not found.');
    const product = db.prepare('SELECT * FROM products WHERE id = ?').get(sku.product_id);
    if (!product) fail(404, 'Product not found.');

    // The item information is editable here too.
    const name = body.custom_name !== undefined ? String(body.custom_name).trim() : product.custom_name;
    if (!name) fail(400, 'The item needs a name.');
    const nextInfo = {
      custom_name: name,
      brand: body.brand !== undefined ? String(body.brand) : product.brand,
      material: body.material !== undefined ? String(body.material) : product.material,
      origin: body.origin !== undefined ? String(body.origin) : product.origin,
      cost: canSeeCost(user) && body.cost !== undefined && String(body.cost).trim() !== '' ? parseMoney(body.cost) : product.cost,
      marked_price:
        body.marked_price !== undefined && String(body.marked_price).trim() !== ''
          ? parseMoney(body.marked_price)
          : product.marked_price,
      item_type_id: body.item_type_id ? String(body.item_type_id) : product.item_type_id,
      custom: body.custom !== undefined ? JSON.stringify(body.custom) : product.custom,
    };
    if (!db.prepare('SELECT id FROM item_types WHERE id = ?').get(nextInfo.item_type_id)) {
      fail(400, 'Pick a known item type.');
    }

    const current = stockOnHand(sku.id);
    const hasTarget = body.set_qty !== undefined && body.set_qty !== null && body.set_qty !== '';
    let delta;
    if (hasTarget) {
      const target = Number(body.set_qty);
      if (!Number.isFinite(target) || target < 0) fail(400, 'The quantity must be 0 or more.');
      delta = Math.round(target) - current;
    } else {
      delta = Math.round(Number(body.qty) || 0);
    }

    const infoChanged =
      nextInfo.custom_name !== product.custom_name ||
      nextInfo.brand !== product.brand ||
      nextInfo.material !== product.material ||
      nextInfo.origin !== product.origin ||
      nextInfo.cost !== product.cost ||
      nextInfo.marked_price !== product.marked_price ||
      nextInfo.item_type_id !== product.item_type_id ||
      nextInfo.custom !== product.custom;

    if (!delta && !made && !infoChanged) return { sku: skuRow(sku.id, user), qty: current, changed: false };

    const reason = String(body.reason || 'correction');
    const note = String(body.note || '').trim();
    tx(() => {
      if (infoChanged) {
        db.prepare(
          'UPDATE products SET item_type_id = ?, brand = ?, origin = ?, material = ?, custom_name = ?, cost = ?, marked_price = ?, custom = ?, updated_at = ? WHERE id = ?'
        ).run(
          nextInfo.item_type_id,
          nextInfo.brand,
          nextInfo.origin,
          nextInfo.material,
          nextInfo.custom_name,
          nextInfo.cost,
          nextInfo.marked_price,
          nextInfo.custom,
          nowIso(),
          product.id
        );
        logOp('product', product.id, 'update', { name: nextInfo.custom_name, marked_price: nextInfo.marked_price });
        audit(user, 'product_edited', 'product', product.id, { name: nextInfo.custom_name, marked_price: nextInfo.marked_price });
      }
      if (delta) {
        addStockMove({ sku_id: sku.id, qty: delta, kind: 'adjustment', reason: note ? reason + ': ' + note : reason, user_id: user.id });
      }
      audit(user, 'stock_adjust', 'sku', sku.id, { delta, reason, note });
    });
    return { sku: skuRow(sku.id, user), qty: stockOnHand(sku.id), changed: !!delta, info_changed: infoChanged };
  }

  if (path === '/stock/moves' && method === 'GET') {
    need(user, 'inventory.view');
    const skuId = String(url.searchParams.get('sku_id') || '');
    return db
      .prepare(
        `SELECT m.*, u.name AS user_name, st.number AS stock_number
           FROM stock_moves m
           LEFT JOIN users u ON u.id = m.user_id
           LEFT JOIN stocks st ON st.id = m.stock_id
          WHERE m.sku_id = ? ORDER BY m.created_at DESC LIMIT 200`
      )
      .all(skuId);
  }

  /* ------------------------------ stocktakes ------------------------------- */
  // Count a stock or the whole shop, then post one adjustment per size.
  function stocktakeDetails(id) {
    const st = db
      .prepare(
        `SELECT st.*, s.number AS stock_number FROM stocktakes st
           LEFT JOIN stocks s ON s.id = st.stock_id WHERE st.id = ?`
      )
      .get(id);
    if (!st) fail(404, 'Stocktake not found.');
    const lines = db
      .prepare(
        `SELECT l.id, l.sku_id, l.expected_qty, l.counted_qty, l.counted_at, l.counted_by_name,
                s.code, s.size, p.custom_name, p.brand, p.marked_price, p.cost, t.name AS item_type, t.id AS item_type_id
           FROM stocktake_lines l JOIN skus s ON s.id = l.sku_id
           JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          WHERE l.stocktake_id = ? ORDER BY p.custom_name, s.size`
      )
      .all(id);
    for (const l of lines) {
      l.difference = l.counted_qty === null || l.counted_qty === undefined ? null : Number(l.counted_qty) - Number(l.expected_qty);
      l.damaged_qty = quarantineOnHand(l.sku_id);
      if (!canSeeCost(user)) delete l.cost;
    }
    return { ...st, lines, counted: lines.filter((l) => l.counted_qty !== null && l.counted_qty !== undefined).length, total: lines.length };
  }

  if (path === '/stocktakes' && method === 'GET') {
    needAny(user, ['inventory.view', 'inventory.edit']);
    requireApp('inventory');
    return db
      .prepare(
        `SELECT st.*, s.number AS stock_number,
                (SELECT COUNT(*) FROM stocktake_lines l WHERE l.stocktake_id = st.id) AS total,
                (SELECT COUNT(*) FROM stocktake_lines l WHERE l.stocktake_id = st.id AND l.counted_qty IS NOT NULL) AS counted
           FROM stocktakes st LEFT JOIN stocks s ON s.id = st.stock_id
          ORDER BY st.created_at DESC LIMIT 50`
      )
      .all();
  }

  if (path === '/stocktakes' && method === 'POST') {
    need(user, 'inventory.edit');
    requireApp('inventory');
    const stockId = body.stock_id ? String(body.stock_id) : null;
    if (stockId && !db.prepare('SELECT id FROM stocks WHERE id = ?').get(stockId)) fail(404, 'Stock not found.');
    const skus = stockId
      ? db.prepare('SELECT s.id FROM skus s JOIN products p ON p.id = s.product_id WHERE p.stock_id = ?').all(stockId)
      : db.prepare('SELECT id FROM skus').all();
    if (!skus.length) fail(400, 'There are no items to count.');
    const id = newId('stk_t');
    const number = nextStocktakeNumber();
    return tx(() => {
      db.prepare(
        'INSERT INTO stocktakes (id, number, stock_id, note, status, created_by, created_by_name, created_at) VALUES (?,?,?,?,?,?,?,?)'
      ).run(id, number, stockId, String(body.note || '').trim().slice(0, 300) || null, 'open', user.id, user.name, nowIso());
      const ins = db.prepare('INSERT INTO stocktake_lines (id, stocktake_id, sku_id, expected_qty) VALUES (?,?,?,?)');
      for (const s of skus) ins.run(newId('stl'), id, s.id, stockOnHand(s.id));
      audit(user, 'stocktake_started', 'stocktake', id, { number, stock_id: stockId, lines: skus.length });
      return stocktakeDetails(id);
    });
  }

  if (parts[0] === 'stocktakes' && parts[1] && method === 'GET' && parts.length === 2) {
    needAny(user, ['inventory.view', 'inventory.edit']);
    requireApp('inventory');
    return stocktakeDetails(parts[1]);
  }

  if (parts[0] === 'stocktakes' && parts[1] && parts[2] === 'count' && method === 'POST') {
    need(user, 'inventory.edit');
    requireApp('inventory');
    const st = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(parts[1]);
    if (!st) fail(404, 'Stocktake not found.');
    if (st.status !== 'open') fail(400, 'This stocktake is closed.');
    let skuId = String(body.sku_id || '');
    if (!skuId && body.code) {
      const row = db.prepare('SELECT id FROM skus WHERE upper(code) = ?').get(String(body.code).trim().toUpperCase());
      if (!row) fail(404, 'No item with that code.');
      skuId = row.id;
    }
    const line = db.prepare('SELECT * FROM stocktake_lines WHERE stocktake_id = ? AND sku_id = ?').get(st.id, skuId);
    if (!line) fail(404, 'That item is not in this stocktake.');
    let counted = null;
    if (body.counted_qty !== undefined && body.counted_qty !== null && String(body.counted_qty).trim() !== '') {
      counted = Math.round(Number(body.counted_qty));
      if (!Number.isFinite(counted) || counted < 0) fail(400, 'The counted pieces must be 0 or more.');
    }
    db.prepare(
      'UPDATE stocktake_lines SET counted_qty = ?, counted_by = ?, counted_by_name = ?, counted_at = ? WHERE id = ?'
    ).run(counted, counted === null ? null : user.id, counted === null ? null : user.name, counted === null ? null : nowIso(), line.id);
    return stocktakeDetails(st.id);
  }

  if (parts[0] === 'stocktakes' && parts[1] && parts[2] === 'commit' && method === 'POST') {
    need(user, 'inventory.edit');
    requireApp('inventory');
    const st = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(parts[1]);
    if (!st) fail(404, 'Stocktake not found.');
    if (st.status !== 'open') fail(400, 'This stocktake is closed.');
    const lines = db.prepare('SELECT * FROM stocktake_lines WHERE stocktake_id = ?').all(st.id);
    if (!lines.some((l) => l.counted_qty !== null)) fail(400, 'Count at least one item before you post the stocktake.');
    return tx(() => {
      let adjusted = 0;
      for (const l of lines) {
        if (l.counted_qty === null) continue;
        const delta = Number(l.counted_qty) - Number(l.expected_qty);
        if (!delta) continue;
        addStockMove({ sku_id: l.sku_id, qty: delta, kind: 'adjustment', reason: 'stocktake ' + st.number, user_id: user.id });
        adjusted++;
      }
      const now = nowIso();
      db.prepare("UPDATE stocktakes SET status = 'closed', closed_by = ?, closed_by_name = ?, closed_at = ? WHERE id = ?").run(user.id, user.name, now, st.id);
      audit(user, 'stocktake_committed', 'stocktake', st.id, { number: st.number, adjusted, lines: lines.length });
      return stocktakeDetails(st.id);
    });
  }

  if (parts[0] === 'stocktakes' && parts[1] && parts[2] === 'cancel' && method === 'POST') {
    need(user, 'inventory.edit');
    requireApp('inventory');
    const st = db.prepare('SELECT * FROM stocktakes WHERE id = ?').get(parts[1]);
    if (!st) fail(404, 'Stocktake not found.');
    if (st.status !== 'open') fail(400, 'This stocktake is closed.');
    const now = nowIso();
    db.prepare("UPDATE stocktakes SET status = 'cancelled', closed_by = ?, closed_by_name = ?, closed_at = ? WHERE id = ?").run(user.id, user.name, now, st.id);
    audit(user, 'stocktake_cancelled', 'stocktake', st.id, { number: st.number });
    return stocktakeDetails(st.id);
  }

  // One CSV, one new stock. Rows with the same item name become one item with many sizes.
  if (path === '/stock/import' && method === 'POST') {
    need(user, 'inventory.add');
    requireApp('inventory');
    const lines = String(body.csv || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) fail(400, 'The CSV is empty.');
    const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const idx = (name) => header.indexOf(name);
    const colType = idx('item_type');
    const colName = idx('custom_name');
    const colSize = idx('size');
    const colQty = idx('quantity');
    const colCost = idx('cost');
    const colMarked = idx('marked_price');
    const colBrand = idx('brand');
    const colMaterial = idx('material');
    const colOrigin = idx('country_of_origin');
    const colSupplier = idx('supplier');
    const colInvoice = idx('invoice_no');
    if (colType < 0 || colName < 0 || colSize < 0 || colQty < 0) {
      fail(400, 'The CSV needs the columns: item_type, custom_name, size, quantity. Optional: brand, material, country_of_origin, cost, marked_price, supplier, invoice_no.');
    }

    const errors = [];
    const groups = new Map();
    let supplier = String(body.supplier || '');
    let invoice = String(body.invoice_no || '');
    let rowCount = 0;
    for (let i = 1; i < lines.length; i++) {
      const cells = splitCsvLine(lines[i]);
      const typeName = (cells[colType] || '').trim();
      const name = (cells[colName] || '').trim();
      const size = (cells[colSize] || '').trim();
      const qty = Math.round(Number(cells[colQty]) || 0);
      if (!name || !size) {
        errors.push('Row ' + (i + 1) + ': name and size are needed.');
        continue;
      }
      if (qty <= 0) {
        errors.push('Row ' + (i + 1) + ': ' + name + ' size ' + size + ' has no pieces.');
        continue;
      }
      if (!supplier && colSupplier >= 0) supplier = (cells[colSupplier] || '').trim();
      if (!invoice && colInvoice >= 0) invoice = (cells[colInvoice] || '').trim();
      const key = (name + '|' + (typeName || 'Trousers')).toLowerCase();
      let group = groups.get(key);
      if (!group) {
        group = {
          item_type_name: typeName || 'Trousers',
          custom_name: name,
          brand: colBrand >= 0 ? (cells[colBrand] || '').trim() : '',
          material: colMaterial >= 0 ? (cells[colMaterial] || '').trim() : '',
          origin: colOrigin >= 0 ? (cells[colOrigin] || '').trim() : '',
          cost: colCost >= 0 ? (cells[colCost] || '').trim() : '',
          marked_price: colMarked >= 0 ? (cells[colMarked] || '').trim() : '',
          sizes: new Map(),
        };
        groups.set(key, group);
      }
      group.sizes.set(size, (group.sizes.get(size) || 0) + qty);
      rowCount++;
    }
    if (!groups.size) fail(400, errors.join(' ') || 'No row had an item with pieces.');

    return tx(() => {
      const stock = makeShipment(
        {
          name: String(body.name || '').trim() || supplier || 'Imported stock',
          supplier,
          invoice_no: invoice,
          note: 'Imported from a CSV file',
          source: 'import',
        },
        user,
        'import'
      );
      const made = [];
      for (const group of groups.values()) {
        let type = db.prepare('SELECT * FROM item_types WHERE lower(name) = lower(?)').get(group.item_type_name);
        if (!type) {
          const id = newId('itp');
          db.prepare('INSERT INTO item_types (id, name, sizes, exchangeable, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(
            id,
            group.item_type_name,
            JSON.stringify([...group.sizes.keys()]),
            1,
            nowIso(),
            nowIso()
          );
          type = db.prepare('SELECT * FROM item_types WHERE id = ?').get(id);
        }
        const item = addItemToShipment(
          stock,
          {
            item_type_id: type.id,
            custom_name: group.custom_name,
            brand: group.brand,
            material: group.material,
            origin: group.origin,
            cost: group.cost,
            marked_price: group.marked_price,
            target_price: group.marked_price ? '' : '',
            sizes: [...group.sizes.entries()].map(([size, qty]) => ({ size, qty })),
          },
          user,
          errors
        );
        if (item) made.push(item);
      }
      if (!made.length) fail(400, errors.join(' ') || 'Nothing was imported.');
      const pieces = made.reduce((s, it) => s + it.skus.reduce((a, x) => a + x.qty, 0), 0);
      db.prepare('UPDATE stocks SET pieces = ? WHERE id = ?').run(pieces, stock.id);
      audit(user, 'stock_import', 'stock', stock.id, { number: stock.number, items: made.length, pieces });
      return { stock_id: stock.id, number: stock.number, rows: rowCount, items: made.length, pieces, errors };
    });
  }

  // A CSV the shop can fill in and import.
  if (path === '/stock/import-template' && method === 'GET') {
    need(user, 'inventory.add');
    const types = db.prepare('SELECT * FROM item_types ORDER BY name').all();
    const header = [
      'item_type',
      'custom_name',
      'brand',
      'material',
      'country_of_origin',
      'size',
      'quantity',
      'cost',
      'marked_price',
      'supplier',
      'invoice_no',
    ];
    const rows = [header.join(',')];
    const first = types[0] || { name: 'Trousers', sizes: JSON.stringify(['30', '32']) };
    const sizes = jsonOr(first.sizes, ['30', '32']);
    const second = types[1] || first;
    rows.push(
      [first.name, 'Slim fit chino', 'Acme', 'Cotton', 'Sri Lanka', sizes[0] || '30', 2, 1500, 2500, 'City Textiles', 'INV-1001']
        .map(csvEscape)
        .join(',')
    );
    rows.push(
      [first.name, 'Slim fit chino', 'Acme', 'Cotton', 'Sri Lanka', sizes[1] || '32', 1, 1500, 2500, 'City Textiles', 'INV-1001']
        .map(csvEscape)
        .join(',')
    );
    rows.push([second.name, 'Formal shirt', 'Acme', 'Linen', 'Sri Lanka', 'M', 3, 1200, 2200, '', ''].map(csvEscape).join(','));
    return { csv: '\uFEFF' + rows.join('\r\n'), filename: 'stock-import-template.csv' };
  }

  /* ------------------------------- labels --------------------------------- */
  // Label rows for the label app. One row per SKU. Copies follow the stock on hand.
  if (path === '/labels/rows' && method === 'GET') {
    need(user, 'labels.use');
    requireApp('labels');
    const ids = String(url.searchParams.get('stock_id') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, p.custom_name, p.brand, p.material, p.origin, p.marked_price, p.cost, p.custom,
                p.stock_id, st.number AS stock_number, t.name AS item_type,
                COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.sku_id = s.id),0) AS qty
           FROM skus s
           JOIN products p ON p.id = s.product_id
           JOIN item_types t ON t.id = p.item_type_id
           LEFT JOIN stocks st ON st.id = p.stock_id
          ${ids.length ? 'WHERE p.stock_id IN (' + ids.map(() => '?').join(',') + ')' : ''}
          ORDER BY p.custom_name, s.size`
      )
      .all(...ids);
    return rows.map((r) => ({
      sku_code: r.code,
      barcode_value: r.code,
      custom_name: r.custom_name,
      item_type: r.item_type,
      brand: r.brand,
      material: r.material,
      size: r.size,
      country_of_origin: r.origin,
      marked_price: moneyString(r.marked_price),
      cost_code: costCode(r.cost, setting('cost_cipher')),
      copies: Math.max(0, r.qty),
      stock_id: r.stock_id || '',
      stock_number: r.stock_number || '',
      custom: jsonOr(r.custom, {}),
      in_stock: true,
    }));
  }

  // Saved label layouts (up to five, default included). Stored as JSON in settings.
  if (path === '/label-layouts' && method === 'PUT') {
    need(user, 'labels.manage');
    const clean = cleanLabelLayouts(body.layouts);
    if ((Array.isArray(body.layouts) ? body.layouts : []).length > 5) fail(400, 'Save up to five label layouts.');
    if (!clean.some((l) => l.id === 'default')) fail(400, 'The default layout cannot be removed.');
    const active = clean.some((l) => l.id === body.active) ? body.active : 'default';
    setSetting('label_layouts', JSON.stringify(clean));
    setSetting('label_layout_id', active);
    audit(user, 'label_layouts_changed', 'labels', null, { count: clean.length, active });
    return { layouts: clean, active };
  }

  // Label and paper settings can be saved by anyone who may use Labels.
  if (path === '/label-paper' && method === 'PUT') {
    need(user, 'labels.use');
    const keys = [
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
    ];
    const changed = {};
    for (const key of keys) {
      if (body[key] === undefined) continue;
      const value = String(body[key]).trim().slice(0, 20);
      setSetting(key, value);
      changed[key] = value;
    }
    audit(user, 'label_paper_changed', 'labels', null, changed);
    return { settings: settingsObject() };
  }

  if (path === '/labels.csv' && method === 'GET') {
    need(user, 'labels.manage');
    requireApp('labels');
    const ids = String(url.searchParams.get('stock_id') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const cipher = setting('cost_cipher');
    const rows = db
      .prepare(
        `SELECT s.code, s.size, p.custom_name, p.material, p.origin, p.marked_price, p.cost,
                t.name AS item_type, st.number AS stock_number,
                COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.sku_id = s.id),0) AS qty
           FROM skus s
           JOIN products p ON p.id = s.product_id
           JOIN item_types t ON t.id = p.item_type_id
           LEFT JOIN stocks st ON st.id = p.stock_id
          ${ids.length ? 'WHERE p.stock_id IN (' + ids.map(() => '?').join(',') + ')' : ''}
          ORDER BY p.custom_name, s.size`
      )
      .all(...ids);
    const header = [
      'schema_version',
      'sku_code',
      'barcode_value',
      'barcode_type',
      'custom_name',
      'item_type',
      'material',
      'size',
      'country_of_origin',
      'marked_price',
      'cost_code',
      'stock_number',
      'copies',
    ];
    const out = [header.join(',')];
    for (const r of rows) {
      out.push(
        [
          1,
          r.code,
          r.code,
          'CODE39',
          r.custom_name,
          r.item_type,
          r.material,
          r.size,
          r.origin,
          moneyString(r.marked_price),
          costCode(r.cost, cipher),
          r.stock_number || '',
          Math.max(0, r.qty),
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    audit(user, 'label_export', 'labels', null, { rows: rows.length, stocks: ids });
    return { csv: '\uFEFF' + out.join('\r\n'), filename: 'labels.csv' };
  }

  /* -------------------------------- bills --------------------------------- */
  if (path === '/bills' && method === 'GET') {
    need(user, 'sell.use');
    requireApp('pos');
    expireLayaways();
    const status = String(url.searchParams.get('status') || '').trim();
    const rows = status
      ? db.prepare('SELECT * FROM bills WHERE status = ? ORDER BY created_at DESC LIMIT 100').all(status)
      : db.prepare("SELECT * FROM bills WHERE status != 'open' ORDER BY created_at DESC LIMIT 100").all();
    return rows;
  }

  // Search closed bills and vouchers for the Returns, Exchanges and Duplicate bill tabs.
  if (path === '/bills/search' && method === 'GET') {
    need(user, 'sell.use');
    requireApp('pos');
    const p = url.searchParams;
    const q = String(p.get('q') || '').trim().toUpperCase();
    const like = '%' + q.replace(/[%_]/g, '') + '%';
    const type = String(p.get('type') || 'all').trim();
    const from = String(p.get('from') || '').trim();
    const to = String(p.get('to') || '').trim();
    const sort = String(p.get('sort') || 'newest').trim();
    const returnable = p.get('returnable') === '1';
    const status = String(p.get('status') || 'closed').trim();
    const where = [];
    const args = [];
    if (status === 'any') where.push("b.status IN ('closed','void')");
    else if (status === 'closed') where.push("b.status = 'closed'");
    else if (status === 'void') where.push("b.status = 'void'");
    if (returnable) where.push("EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale')");
    if (type === 'sale') where.push("b.kind = 'sale'");
    if (type === 'return') {
      where.push("b.kind = 'return' AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale')");
    }
    if (type === 'exchange') {
      where.push("b.kind = 'return' AND EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale')");
    }
    if (type === 'all' && returnable) where.push("b.kind IN ('sale','return')");
    if (from) {
      where.push('substr(COALESCE(b.closed_at, b.created_at),1,10) >= ?');
      args.push(from);
    }
    if (to) {
      where.push('substr(COALESCE(b.closed_at, b.created_at),1,10) <= ?');
      args.push(to);
    }
    if (q) {
      where.push(
        `(upper(COALESCE(b.number,'')) LIKE ? OR upper(b.id) = ? OR EXISTS (SELECT 1 FROM vouchers v WHERE v.source_bill_id = b.id AND upper(v.code) LIKE ?)
          OR EXISTS (SELECT 1 FROM customers c WHERE c.id = b.customer_id AND (c.phone LIKE ? OR upper(COALESCE(c.name,'')) LIKE ?)))`
      );
      args.push(like, q, like, like, like);
    }
    const order = sort === 'oldest' ? 'b.closed_at ASC, b.rowid ASC' : sort === 'number' ? 'b.number DESC' : 'b.closed_at DESC, b.rowid DESC';
    const rows = db
      .prepare(
        `SELECT b.id, b.number, b.kind, b.status, b.total, b.closed_at, b.created_at, b.original_bill_id,
                (SELECT COALESCE(u.name,'') FROM users u WHERE u.id = b.closed_by) AS cashier,
                CASE WHEN b.kind = 'sale' THEN 'sale'
                     WHEN EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale') THEN 'exchange'
                     ELSE 'return' END AS bill_type,
                (SELECT GROUP_CONCAT(v.code, ', ') FROM vouchers v WHERE v.source_bill_id = b.id) AS voucher_codes,
                (SELECT p.number FROM bills p WHERE p.id = b.original_bill_id) AS parent_number,
                (SELECT c.name FROM customers c WHERE c.id = b.customer_id) AS customer_name,
                (SELECT c.phone FROM customers c WHERE c.id = b.customer_id) AS customer_phone,
                (SELECT COUNT(*) FROM bill_lines l WHERE l.bill_id = b.id) AS line_count
           FROM bills b
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY ${order}
          LIMIT 200`
      )
      .all(...args);
    let vouchers = [];
    // Vouchers belong to the unfiltered "All types" list. A type filter shows bills only.
    if (p.get('vouchers') === '1' && type === 'all') {
      const vWhere = [];
      const vArgs = [];
      if (from) {
        vWhere.push('substr(v.created_at,1,10) >= ?');
        vArgs.push(from);
      }
      if (to) {
        vWhere.push('substr(v.created_at,1,10) <= ?');
        vArgs.push(to);
      }
      if (q) {
        vWhere.push(
          `(upper(v.code) LIKE ? OR EXISTS (SELECT 1 FROM bills sb WHERE sb.id = v.source_bill_id AND (upper(COALESCE(sb.number,'')) LIKE ?
            OR EXISTS (SELECT 1 FROM customers c WHERE c.id = sb.customer_id AND (c.phone LIKE ? OR upper(COALESCE(c.name,'')) LIKE ?)))))`
        );
        vArgs.push(like, like, like, like);
      }
      vouchers = db
        .prepare(
          `SELECT v.*, (SELECT number FROM bills b WHERE b.id = v.source_bill_id) AS source_number
             FROM vouchers v
            ${vWhere.length ? 'WHERE ' + vWhere.join(' AND ') : ''}
            ORDER BY v.created_at DESC LIMIT 200`
        )
        .all(...vArgs);
    }
    return { bills: rows, vouchers };
  }

  if (path === '/bills' && method === 'POST') {
    need(user, 'sell.use');
    requireApp('pos');
    ensureDayOpen();
    const kind = body.kind === 'return' ? 'return' : 'sale';
    const id = newId('bil');
    db.prepare(
      `INSERT INTO bills (id, number, kind, status, label, note, original_bill_id, opened_by, discount_pct, device_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      null,
      kind,
      'open',
      body.label || null,
      body.note || null,
      body.original_bill_id || null,
      user.id,
      kind === 'sale' ? getNumber('default_discount', 20) : 0,
      deviceId(),
      nowIso(),
      nowIso()
    );
    return billWithLines(id);
  }

  // Find a bill by its number or id. A voucher code finds the bill that issued it.
  if (path === '/bills/by-number' && method === 'GET') {
    need(user, 'sell.use');
    requireApp('pos');
    const key = String(url.searchParams.get('number') || '').trim().toUpperCase();
    if (!key) fail(400, 'Type a bill number.');
    const row = db
      .prepare("SELECT id FROM bills WHERE status != 'open' AND number IS NOT NULL AND (upper(number) = ? OR id = ?)")
      .get(key, key);
    if (row) return billDetails(row.id);
    const voucher = db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(key);
    if (voucher) {
      const bill = voucher.source_bill_id ? db.prepare('SELECT id FROM bills WHERE id = ?').get(voucher.source_bill_id) : null;
      const details = bill ? billDetails(bill.id) : null;
      return { ...(details || {}), matched_voucher: voucher };
    }
    fail(404, 'No bill or voucher with that number.');
  }

  if (parts[0] === 'bills' && parts[1] && parts.length === 2 && method === 'GET') {
    need(user, 'sell.use');
    return billDetails(parts[1]);
  }

  // Link a customer phone to this bill. The records live in the Customers report.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'customer' && method === 'PATCH') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const phone = String(body.phone || '').trim();
    if (!phone) {
      db.prepare('UPDATE bills SET customer_id = NULL, updated_at = ? WHERE id = ?').run(nowIso(), bill.id);
    } else {
      const customer = findOrMakeCustomer(phone, body.name);
      db.prepare('UPDATE bills SET customer_id = ?, updated_at = ? WHERE id = ?').run(customer.id, nowIso(), bill.id);
      audit(user, 'bill_customer', 'bill', bill.id, { phone: customer.phone, name: customer.name || '' });
    }
    return billDetails(bill.id);
  }

  if (path === '/voucher' && method === 'GET') {
    need(user, 'sell.use');
    requireApp('pos');
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const voucher = db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(code);
    if (!voucher) fail(404, 'Voucher not found.');
    const source = voucher.source_bill_id
      ? db.prepare('SELECT number, closed_at FROM bills WHERE id = ?').get(voucher.source_bill_id)
      : null;
    return { voucher, source };
  }

  // add a scanned / typed item
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'scan' && method === 'POST') {
    need(user, 'sell.use');
    ensureDayOpen();
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const code = String(body.code || '').trim().toUpperCase();
    const qty = Math.max(1, Math.round(Number(body.qty) || 1));
    const sku = db.prepare('SELECT id FROM skus WHERE upper(code) = ?').get(code);
    if (!sku) fail(404, 'No item with code ' + code + '.');
    const item = skuRow(sku.id, user);
    const costRow = db
      .prepare('SELECT p.cost FROM skus s JOIN products p ON p.id = s.product_id WHERE s.id = ?')
      .get(sku.id);
    const pct = effectiveDiscount(bill, body.discount_pct);

    // stock guard, counting pieces already on other open bills
    if (item.qty < qty) fail(400, item.custom_name + ' ' + item.size + ': only ' + item.qty + ' in stock.');

    const existing = db
      .prepare("SELECT * FROM bill_lines WHERE bill_id = ? AND sku_id = ? AND kind = 'sale'")
      .get(bill.id, item.id);
    if (existing) {
      db.prepare('UPDATE bill_lines SET qty = qty + ? WHERE id = ?').run(qty, existing.id);
    } else {
      addLine(bill, {
        sku: item,
        description: [item.custom_name, item.brand, item.size].filter(Boolean).join(' · '),
        qty,
        marked_price: item.marked_price,
        discount_pct: pct,
        cost_snapshot: costRow ? costRow.cost : 0,
      });
    }
    recalcBill(bill.id);
    return { bill: billWithLines(bill.id), item };
  }

  // change a line
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'lines' && parts[3] && method === 'PATCH') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const line = db.prepare('SELECT * FROM bill_lines WHERE id = ? AND bill_id = ?').get(parts[3], bill.id);
    if (!line) fail(404, 'Line not found.');

    if (body.qty !== undefined) {
      const qty = Math.round(Number(body.qty));
      if (qty <= 0) fail(400, 'Quantity must be at least 1.');
      if (line.sku_id) {
        const item = skuRow(line.sku_id, user);
        if (item && qty > item.qty) fail(400, 'Only ' + item.qty + ' in stock.');
      }
      db.prepare('UPDATE bill_lines SET qty = ? WHERE id = ?').run(qty, line.id);
    }

    // Any user can edit the price of this bill. The marked price never changes.
    if (body.selling_price !== undefined && body.selling_price !== null && body.selling_price !== '') {
      const selling = Math.max(0, parseMoney(body.selling_price));
      if (selling < 0) fail(400, 'Selling price cannot be negative.');
      // A price above the marked price is not a discount. Keep the discount at 0.
      const pct =
        line.marked_price > 0 && selling < line.marked_price
          ? Math.round(((line.marked_price - selling) / line.marked_price) * 10000) / 100
          : 0;
      db.prepare('UPDATE bill_lines SET selling_price = ?, discount_pct = ?, discount_amount = ? WHERE id = ?').run(
        selling,
        pct,
        Math.max(0, line.marked_price - selling),
        line.id
      );
      audit(user, 'custom_price', 'bill_line', line.id, { selling, bill: bill.id });
    } else if (body.discount_pct !== undefined) {
      const pct = effectiveDiscount(bill, body.discount_pct);
      const selling = Math.round(line.marked_price * (1 - pct / 100));
      db.prepare('UPDATE bill_lines SET discount_pct = ?, selling_price = ?, discount_amount = ? WHERE id = ?').run(
        pct,
        selling,
        line.marked_price - selling,
        line.id
      );
      audit(user, 'line_discount', 'bill_line', line.id, { pct });
    }
    recalcBill(bill.id);
    return billWithLines(bill.id);
  }

  if (parts[0] === 'bills' && parts[1] && parts[2] === 'lines' && parts[3] && method === 'DELETE') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    db.prepare('DELETE FROM bill_lines WHERE id = ? AND bill_id = ?').run(parts[3], bill.id);
    recalcBill(bill.id);
    return billWithLines(bill.id);
  }

  // whole-bill discount
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'discount' && method === 'POST') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const pct = effectiveDiscount(bill, body.discount_pct);
    const creditTotal = (db.prepare("SELECT COALESCE(SUM(selling_price * qty),0) AS t FROM bill_lines WHERE bill_id = ? AND kind = 'credit'").get(bill.id).t || 0);
    let nextTotal = creditTotal;
    for (const l of db.prepare("SELECT marked_price, qty FROM bill_lines WHERE bill_id = ? AND kind = 'sale'").all(bill.id)) {
      nextTotal += Math.round(l.marked_price * (1 - pct / 100)) * l.qty;
    }
    tx(() => {
      db.prepare('UPDATE bills SET discount_pct = ? WHERE id = ?').run(pct, bill.id);
      const lines = db.prepare("SELECT * FROM bill_lines WHERE bill_id = ? AND kind = 'sale'").all(bill.id);
      for (const l of lines) {
        const selling = Math.round(l.marked_price * (1 - pct / 100));
        db.prepare('UPDATE bill_lines SET discount_pct = ?, selling_price = ?, discount_amount = ? WHERE id = ?').run(
          pct,
          selling,
          l.marked_price - selling,
          l.id
        );
      }
      audit(user, 'bill_discount', 'bill', bill.id, { pct });
    });
    recalcBill(bill.id);
    return billWithLines(bill.id);
  }

  // hold / resume / discard
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'status' && method === 'POST') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    const next = String(body.status || '');
    if (!['open', 'held', 'discarded'].includes(next)) fail(400, 'Unknown status.');
    if (bill.status === 'layaway') fail(400, 'This is an open layaway. Collect the balance or cancel it from Held bills.');
    if (bill.status === 'cancelled' || bill.status === 'expired') fail(400, 'This bill was closed.');
    if (next === 'discarded' && bill.status === 'closed') fail(400, 'A closed bill cannot be discarded.');
    db.prepare('UPDATE bills SET status = ?, label = COALESCE(?, label), updated_at = ? WHERE id = ?').run(
      next === 'discarded' ? 'void' : next,
      body.label || null,
      nowIso(),
      bill.id
    );
    return billWithLines(bill.id);
  }

  // Remove an open or held bill that was never paid. Returns and exchanges use this
  // when the user goes back to the list without closing the bill.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'discard' && method === 'POST') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    if (bill.status !== 'open' && bill.status !== 'held') fail(400, 'Only an open or held bill can be discarded.');
    const lineCount = Number(db.prepare('SELECT COUNT(*) AS c FROM bill_lines WHERE bill_id = ?').get(bill.id).c || 0);
    if (bill.kind !== 'return' && lineCount > 0) fail(400, 'This bill has items. Use Discard on the Sell screen.');
    const moves = Number(db.prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE bill_id = ?').get(bill.id).c || 0);
    const pays = Number(db.prepare('SELECT COUNT(*) AS c FROM payments WHERE bill_id = ?').get(bill.id).c || 0);
    if (moves || pays) fail(400, 'This bill has records and cannot be discarded.');
    tx(() => {
      db.prepare('DELETE FROM bill_lines WHERE bill_id = ?').run(bill.id);
      db.prepare('DELETE FROM bills WHERE id = ?').run(bill.id);
    });
    return { ok: true };
  }

  // Redeem a voucher or a loyalty credit.
  // One loyalty code per bill. Vouchers stack. The loyalty code goes first, before
  // any voucher. A voucher is used in full; any unspent rest becomes a new voucher
  // when the bill closes. The old voucher code is never changed.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'redeem' && method === 'POST') {
    need(user, 'sell.use');
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const code = String(body.code || '').trim().toUpperCase();
    const voucher = db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(code);
    const loyalty = voucher ? null : db.prepare('SELECT * FROM loyalty_credits WHERE upper(code) = ?').get(code);
    if (!voucher && !loyalty) fail(404, 'No voucher or credit with that code.');
    const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
    const voucherLines = lines.filter((l) => l.kind === 'credit' && (l.voucher_id || /^Voucher /i.test(l.description)));
    const loyaltyLine = lines.find((l) => l.kind === 'credit' && (l.loyalty_id || /^Loyalty credit /i.test(l.description)));
    const base = billBaseTotal(bill.id);
    const creditTotal = lines.filter((l) => l.kind === 'credit').reduce((s, l) => s + l.selling_price * l.qty, 0);
    const payable = base + creditTotal;
    if (loyalty) {
      if (loyalty.status !== 'issued') fail(400, 'This credit was already used.');
      const loyaltyOnOpen = db
        .prepare("SELECT b.number FROM bill_lines l JOIN bills b ON b.id = l.bill_id WHERE l.loyalty_id = ? AND b.status IN ('open','held','layaway') AND b.id != ?")
        .get(loyalty.id, bill.id);
      if (loyaltyOnOpen) fail(400, 'This loyalty code is already on another open bill.');
      if (loyaltyLine) fail(400, 'Only one loyalty code is allowed on a bill.');
      if (voucherLines.length) fail(400, 'Apply the loyalty code before any voucher.');
      if (base <= 0) fail(400, 'Add at least one item before using the loyalty code.');
      if (base < loyalty.amount) {
        fail(
          400,
          'The item subtotal must be at least ' + moneyString(loyalty.amount) + ' before the loyalty code. Now ' + moneyString(base) + '.'
        );
      }
      addLine(bill, {
        sku: null,
        description: 'Loyalty credit ' + code,
        qty: 1,
        marked_price: 0,
        selling_price: -loyalty.amount,
        kind: 'credit',
        loyalty_id: loyalty.id,
      });
      audit(user, 'loyalty_applied', 'loyalty', code, { bill: bill.id, amount: loyalty.amount });
      return billWithLines(bill.id);
    }
    if (voucher.status !== 'issued') fail(400, 'This voucher was already used.');
    if (voucher.expires_at && voucher.expires_at < nowIso()) fail(400, 'This voucher has expired.');
    const voucherOnOpen = db
      .prepare("SELECT b.number FROM bill_lines l JOIN bills b ON b.id = l.bill_id WHERE l.voucher_id = ? AND b.status IN ('open','held','layaway') AND b.id != ?")
      .get(voucher.id, bill.id);
    if (voucherOnOpen) fail(400, 'This voucher is already on another open bill.');
    if (payable <= 0) fail(400, 'There is nothing left to pay on this bill.');
    if (voucherLines.some((l) => l.voucher_id === voucher.id)) fail(400, 'This voucher is already on the bill.');
    const applied = Math.min(payable, voucher.amount);
    addLine(bill, {
      sku: null,
      description: 'Voucher ' + code,
      qty: 1,
      marked_price: 0,
      selling_price: -applied,
      kind: 'credit',
      voucher_id: voucher.id,
      voucher_amount: voucher.amount,
    });
    audit(user, 'voucher_applied', 'voucher', code, { bill: bill.id, value: voucher.amount, applied });
    return billWithLines(bill.id);
  }

  // Close a bill. Three refund paths:
  // - Sale bill below zero: cash refund with approval.
  // - Exchange below zero (default): no cash leaves the till; a new credit voucher is issued.
  // - Exchange below zero with refund_cash: manager override + reason code. The voucher-paid
  //   part of the original bill still goes back as voucher credit.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'close' && method === 'POST') {
    need(user, 'sell.use');
    ensureDayOpen();
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
    if (!lines.length) fail(400, 'The bill has no items.');
    const isReturnBill = bill.kind === 'return';
    if (isReturnBill && body.refund_cash === true && !String(body.reason || '').trim()) {
      fail(400, 'A reason code is needed for a cash refund on an exchange.');
    }
    const reason = String(body.reason || '').trim().slice(0, 200);
    return tx(() => {
      // Reverse the loyalty credit of the original bill before the exchange balance settles.
      const loyaltyAdj = isReturnBill ? adjustLoyaltyOnReturn(bill, user) : null;
      const freshLines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
      const totals = recalcBill(bill.id);
      const refund = totals.total < 0;
      let payments = [];
      const changeVouchers = [];
      let cashRefund = 0;
      let voucherRefund = 0;
      let override = null;
      if (refund) {
        if (isReturnBill) {
          if (body.refund_cash === true) {
            override = checkApproval(body.approval, 'refund', user);
            const share = voucherShare(bill.original_bill_id, -totals.total);
            voucherRefund = share;
            cashRefund = -totals.total - share;
            if (voucherRefund > 0) {
              const v = makeVoucher({ amount: voucherRefund, sourceBillId: bill.id, kind: 'exchange_cash_override' });
              changeVouchers.push(v);
              audit(user, 'voucher_issued', 'voucher', v.code, { amount: voucherRefund, bill: bill.id, note: 'voucher-paid part of a cash refund' });
            }
            if (cashRefund > 0) payments = [{ method: 'cash', amount: -cashRefund }];
            audit(user, 'exchange_cash_refund_override', 'bill', bill.id, { reason, approved_by: override ? override.name : '', cash: cashRefund, voucher: voucherRefund });
          } else {
            const v = makeVoucher({ amount: -totals.total, sourceBillId: bill.id, kind: 'exchange', expiresAt: earliestExpiry(bill.id) });
            changeVouchers.push(v);
            voucherRefund = -totals.total;
            audit(user, 'voucher_issued', 'voucher', v.code, { amount: voucherRefund, bill: bill.id, note: 'exchange difference' });
          }
        } else {
          checkApproval(body.approval, 'refund', user);
          cashRefund = -totals.total;
          payments = [{ method: 'cash', amount: totals.total }];
        }
      } else {
        payments = Array.isArray(body.payments) && body.payments.length
          ? body.payments.map((p) => ({ method: String(p.method || 'cash'), amount: parseMoney(p.amount) }))
          : totals.total > 0
            ? [{ method: String(body.method || 'cash'), amount: totals.total }]
            : [];
        payments = payments.filter((p) => p.amount !== 0);
        const paidSum = payments.reduce((s, p) => s + p.amount, 0);
        if (totals.total > 0 && paidSum < totals.total) fail(400, 'Payment is less than the total.');
      }
      const paid = payments.reduce((s, p) => s + p.amount, 0);
      const number = nextBillNumber();
      const closedAt = nowIso();
      let changeVoucher = null;

      // Stock moves and exact return tracking.
      for (const line of freshLines) {
        if (line.kind === 'return') {
          if (line.source_line_id) {
            const src = db.prepare('SELECT * FROM bill_lines WHERE id = ?').get(line.source_line_id);
            if (!src) fail(400, 'The original bill line is missing.');
            const origQty = Number(src.original_qty ?? src.qty);
            const already = Number(src.returned_qty || 0);
            if (already + line.qty > origQty) fail(400, 'Only ' + Math.max(0, origQty - already) + ' piece(s) can still be returned.');
            db.prepare('UPDATE bill_lines SET returned_qty = returned_qty + ? WHERE id = ?').run(line.qty, src.id);
          }
          if (line.sku_id) {
            addStockMove({
              sku_id: line.sku_id,
              qty: Math.abs(line.qty),
              kind: 'return',
              bill_id: bill.id,
              user_id: user.id,
              bucket: line.condition === 'damaged' ? 'quarantine' : 'sellable',
            });
          }
          continue;
        }
        if (line.kind !== 'sale' || !line.sku_id) continue;
        const onHand = stockOnHand(line.sku_id);
        if (onHand - line.qty < 0) {
          const sku = db.prepare('SELECT code FROM skus WHERE id = ?').get(line.sku_id);
          fail(400, 'Not enough stock for ' + (sku ? sku.code : line.sku_id) + '.');
        }
        addStockMove({ sku_id: line.sku_id, qty: -line.qty, kind: 'sale', bill_id: bill.id, user_id: user.id });
      }
      for (const p of payments) {
        db.prepare('INSERT INTO payments (id, bill_id, method, amount, created_at) VALUES (?,?,?,?,?)').run(
          newId('pay'),
          bill.id,
          p.method,
          p.amount,
          closedAt
        );
      }
      // Redeem the vouchers and loyalty code used on this bill. A voucher is used in full;
      // any unspent rest becomes a new single-use voucher with the earliest expiry.
      for (const line of freshLines) {
        if (line.kind !== 'credit') continue;
        const applied = Math.abs(line.selling_price * line.qty);
        const isVoucher = line.voucher_id || /^Voucher /i.test(line.description);
        if (isVoucher) {
          let voucher = line.voucher_id ? db.prepare('SELECT * FROM vouchers WHERE id = ?').get(line.voucher_id) : null;
          if (!voucher) {
            const m = /^Voucher\s+([A-Z0-9]+)/i.exec(line.description);
            voucher = m ? db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(m[1].toUpperCase()) : null;
          }
          if (!voucher) continue;
          if (voucher.status !== 'issued') fail(400, 'Voucher ' + voucher.code + ' was already used.');
          db.prepare("UPDATE vouchers SET status = 'redeemed', redeemed_bill_id = ?, redeemed_at = ? WHERE id = ? AND status = 'issued'").run(
            bill.id,
            closedAt,
            voucher.id
          );
          const value = Number(line.voucher_amount ?? voucher.amount);
          const left = value - applied;
          if (left > 0) {
            const nv = makeVoucher({ amount: left, sourceBillId: bill.id, kind: 'change', expiresAt: earliestExpiry(bill.id) });
            changeVouchers.push(nv);
            if (!changeVoucher) changeVoucher = nv;
            audit(user, 'voucher_change_issued', 'voucher', nv.code, {
              from: voucher.code,
              amount: left,
              bill: number,
              expires_at: nv.expires_at,
            });
          }
        } else {
          let loy = line.loyalty_id ? db.prepare('SELECT * FROM loyalty_credits WHERE id = ?').get(line.loyalty_id) : null;
          if (!loy) {
            const m = /^Loyalty credit\s+([A-Z0-9]+)/i.exec(line.description);
            loy = m ? db.prepare('SELECT * FROM loyalty_credits WHERE upper(code) = ?').get(m[1].toUpperCase()) : null;
          }
          if (loy) {
            if (loy.status !== 'issued') fail(400, 'Loyalty code ' + loy.code + ' was already used.');
            db.prepare(
              "UPDATE loyalty_credits SET status = 'redeemed', redeemed_bill_id = ?, redeemed_at = ? WHERE id = ? AND status = 'issued'"
            ).run(bill.id, closedAt, loy.id);
          }
        }
      }

      changeVoucher = changeVouchers[0] || null;
      let loyaltyAmount = 0;
      if (bill.kind === 'sale' && totals.total > 0) {
        const pct = getNumber('loyalty_pct', 5);
        loyaltyAmount = Math.floor((totals.total * pct) / 100 / 100) * 100;
        if (loyaltyAmount > 0) {
          const code = randomCode(8);
          db.prepare(
            'INSERT INTO loyalty_credits (id, code, bill_id, amount, original_amount, status, created_at) VALUES (?,?,?,?,?,?,?)'
          ).run(newId('loy'), code, bill.id, loyaltyAmount, loyaltyAmount, 'issued', closedAt);
        }
      }

      db.prepare(
        `UPDATE bills SET status = 'closed', number = ?, closed_by = ?, closed_at = ?, updated_at = ?, loyalty_amount = ?,
           override_reason = ?, override_by = ?, override_at = ? WHERE id = ?`
      ).run(
        number,
        user.id,
        closedAt,
        closedAt,
        loyaltyAmount,
        override ? reason : bill.override_reason || null,
        override ? override.id : bill.override_by || null,
        override ? closedAt : bill.override_at || null,
        bill.id
      );
      logOp('bill', bill.id, 'close', { number, total: totals.total, refund: cashRefund, voucher: voucherRefund });
      audit(user, 'bill_closed', 'bill', bill.id, {
        number,
        total: totals.total,
        payments,
        refund: cashRefund,
        voucher_for_difference: voucherRefund,
        change_vouchers: changeVouchers.map((v) => ({ code: v.code, amount: v.amount })),
        loyalty_adjustment: loyaltyAdj,
        override: override ? { reason, by: override.name } : null,
      });
      if (isReturnBill) {
        audit(user, 'exchange_closed', 'bill', bill.id, {
          number,
          parent_bill_id: bill.original_bill_id || null,
          returned: freshLines.filter((l) => l.kind === 'return').reduce((s, l) => s + Math.abs(l.selling_price) * l.qty, 0),
          replacement: freshLines.filter((l) => l.kind === 'sale').reduce((s, l) => s + l.selling_price * l.qty, 0),
          difference: totals.total,
          voucher: changeVouchers.map((v) => ({ code: v.code, amount: v.amount })),
          override: override ? { reason, by: override.name } : null,
        });
      }
      return {
        bill: billWithLines(bill.id),
        change: totals.total >= 0 ? paid - totals.total : 0,
        refund: cashRefund,
        refund_voucher: voucherRefund,
        loyalty: loyaltyAmount,
        change_voucher: changeVoucher,
        change_vouchers: changeVouchers,
        loyalty_adjustment: loyaltyAdj,
      };
    });
  }

  // void a closed bill
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'void' && method === 'POST') {
    need(user, 'bills.void');
    const bill = getBillOrFail(parts[1]);
    if (bill.status !== 'closed') fail(400, 'Only a closed bill can be voided.');
    checkApproval(body.approval, 'void', user);
    const reason = String(body.reason || '').trim();
    if (!reason) fail(400, 'A reason is needed.');
    return tx(() => {
      const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
      // Revert the returned quantity on the immediate parent receipt.
      for (const line of lines) {
        if (line.kind !== 'return' || !line.source_line_id) continue;
        db.prepare('UPDATE bill_lines SET returned_qty = MAX(0, returned_qty - ?) WHERE id = ?').run(line.qty, line.source_line_id);
      }
      for (const line of lines) {
        if (!line.sku_id) continue;
        if (line.kind === 'return') {
          addStockMove({
            sku_id: line.sku_id,
            qty: -Math.abs(line.qty),
            kind: 'void',
            reason,
            bill_id: bill.id,
            user_id: user.id,
            bucket: line.condition === 'damaged' ? 'quarantine' : 'sellable',
          });
        } else if (line.kind === 'sale') {
          addStockMove({ sku_id: line.sku_id, qty: line.qty, kind: 'void', reason, bill_id: bill.id, user_id: user.id });
        }
      }
      // Vouchers issued by this bill (return, exchange or change vouchers) are void.
      db.prepare("UPDATE vouchers SET status = 'void' WHERE source_bill_id = ?").run(bill.id);
      // Credits used on this bill go back to the customer, except the void ones.
      db.prepare(
        "UPDATE vouchers SET status = 'issued', redeemed_bill_id = NULL, redeemed_at = NULL WHERE redeemed_bill_id = ? AND status = 'redeemed' AND COALESCE(source_bill_id,'') != ?"
      ).run(bill.id, bill.id);
      db.prepare("UPDATE loyalty_credits SET status = 'issued', redeemed_bill_id = NULL, redeemed_at = NULL WHERE redeemed_bill_id = ?").run(bill.id);
      db.prepare("UPDATE loyalty_credits SET status = 'void' WHERE bill_id = ? AND status = 'issued'").run(bill.id);
      db.prepare("UPDATE bills SET status = 'void', updated_at = ? WHERE id = ?").run(nowIso(), bill.id);
      logOp('bill', bill.id, 'void', { reason });
      audit(user, 'bill_void', 'bill', bill.id, { reason, exchange: bill.kind === 'return' });
      return billWithLines(bill.id);
    });
  }

  // start a return from the original receipt
  if (path === '/returns' && method === 'POST') {
    need(user, 'sell.use');
    requireApp('pos');
    ensureDayOpen();
    const key = String(body.bill_number || body.code || '').trim().toUpperCase();
    const original = db
      .prepare("SELECT * FROM bills WHERE status = 'closed' AND (upper(number) = ? OR upper(id) = ?)")
      .get(key, key);
    if (!original) fail(404, 'No closed bill with that number.');
    const days = getNumber('exchange_days', 4);
    const ageDays = (Date.now() - new Date(original.closed_at).getTime()) / 86400000;
    if (ageDays > days) fail(400, 'The exchange window of ' + days + ' days has passed.');
    const saleLines = db.prepare("SELECT COUNT(*) AS c FROM bill_lines WHERE bill_id = ? AND kind = 'sale'").get(original.id);
    if (original.kind !== 'sale' && !Number(saleLines.c)) fail(400, 'That bill has no items that can be returned.');
    // Reuse the empty return bill this user already opened for the same receipt, so
    // going back and forward in the list does not leave empty bills behind.
    const existing = db
      .prepare(
        `SELECT id FROM bills WHERE kind = 'return' AND status = 'open' AND original_bill_id = ? AND opened_by = ?
           AND NOT EXISTS (SELECT 1 FROM bill_lines l WHERE l.bill_id = bills.id)
          ORDER BY created_at DESC LIMIT 1`
      )
      .get(original.id, user.id);
    let id;
    if (existing) {
      id = existing.id;
      db.prepare('UPDATE bills SET updated_at = ? WHERE id = ?').run(nowIso(), id);
    } else {
      id = newId('bil');
      db.prepare(
        `INSERT INTO bills (id, kind, status, original_bill_id, opened_by, discount_pct, device_id, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(id, 'return', 'open', original.id, user.id, 0, deviceId(), nowIso(), nowIso());
      audit(user, 'return_opened', 'bill', id, { original: original.number });
    }
    const originalBill = billWithLines(original.id);
    // Each sale line carries its original quantity and how many already came back.
    // A chained return points at the exchange receipt (the immediate parent).
    for (const line of originalBill.lines) {
      line.original_qty = Number(line.original_qty ?? line.qty);
      line.returned_qty = Number(line.returned_qty || 0);
      line.remaining_qty = line.kind === 'sale' ? Math.max(0, line.original_qty - line.returned_qty) : 0;
      line.net_paid_unit = line.kind === 'sale' ? Math.round(line.selling_price * netPaidFactor(original.id)) : line.selling_price;
    }
    return { bill: billWithLines(id), original: originalBill };
  }

  // add a returned piece at the price paid
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'return-line' && method === 'POST') {
    need(user, 'sell.use');
    ensureDayOpen();
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    if (bill.kind !== 'return') fail(400, 'Not a return bill.');
    checkApproval(body.approval, 'return', user);
    const originalLine = db
      .prepare("SELECT l.* FROM bill_lines l WHERE l.id = ? AND l.bill_id = ? AND l.kind = 'sale'")
      .get(String(body.line_id || ''), bill.original_bill_id);
    if (!originalLine) fail(404, 'That line is not on the original bill.');
    const chk = body.checklist && typeof body.checklist === 'object' ? body.checklist : {};
    const checklistOk =
      body.checklist_ok === true || (chk.hang_tag === true && chk.not_worn === true && chk.not_innerwear === true);
    if (!checklistOk) fail(400, 'The approval checklist must be ticked.');
    const condition = String(body.condition || '').toLowerCase();
    if (condition !== 'resellable' && condition !== 'damaged') {
      fail(400, 'Choose the condition of the returned piece: resellable or damaged.');
    }
    if (originalLine.sku_id) {
      const sku = db
        .prepare('SELECT s.id, t.exchangeable FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id WHERE s.id = ?')
        .get(originalLine.sku_id);
      if (sku && !sku.exchangeable) fail(400, 'This item type cannot be exchanged.');
    }
    // Cumulative line tracking: original_qty - returned_qty, minus what this open bill holds.
    const originalQty = Number(originalLine.original_qty ?? originalLine.qty);
    const onThisReturn = Number(
      db
        .prepare("SELECT COALESCE(SUM(qty),0) AS q FROM bill_lines WHERE bill_id = ? AND kind = 'return' AND source_line_id = ?")
        .get(bill.id, originalLine.id).q || 0
    );
    const available = Math.max(0, originalQty - Number(originalLine.returned_qty || 0) - onThisReturn);
    if (available <= 0) fail(400, 'These pieces were already returned.');
    const wantQty = body.qty === undefined || body.qty === null || body.qty === '' ? available : Math.round(Number(body.qty));
    if (!Number.isFinite(wantQty) || wantQty < 1) fail(400, 'Enter how many pieces come back.');
    if (wantQty > available) fail(400, 'Only ' + available + ' piece(s) can still be returned.');
    // Net paid value: after item discounts and the loyalty code on the original bill.
    // A voucher paid part is real tender and stays part of the credit value.
    const netUnit = Math.round(originalLine.selling_price * netPaidFactor(bill.original_bill_id));
    addLine(bill, {
      sku: originalLine.sku_id ? { id: originalLine.sku_id } : null,
      description: 'RETURN · ' + originalLine.description,
      qty: wantQty,
      marked_price: originalLine.marked_price,
      discount_pct: originalLine.discount_pct,
      selling_price: -netUnit,
      cost_snapshot: originalLine.cost_snapshot,
      kind: 'return',
      source_line_id: originalLine.id,
      condition,
    });
    recalcBill(bill.id);
    return billWithLines(bill.id);
  }

  // turn a return into a voucher
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'voucher' && method === 'POST') {
    need(user, 'sell.use');
    ensureDayOpen();
    const bill = getBillOrFail(parts[1]);
    if (bill.kind !== 'return') fail(400, 'Only a return can issue a voucher.');
    validateNotClosed(bill);
    const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
    const positive = lines.filter((l) => l.kind === 'sale').length;
    if (positive) fail(400, 'This return has new items. Close it as an exchange.');
    return tx(() => {
      const loyaltyAdj = adjustLoyaltyOnReturn(bill, user);
      const freshLines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
      const totals = recalcBill(bill.id);
      const value = -totals.total;
      if (value <= 0) fail(400, 'There is nothing to credit.');
      const number = nextBillNumber();
      const closedAt = nowIso();
      for (const line of freshLines) {
        if (line.kind === 'return') {
          if (line.source_line_id) {
            const src = db.prepare('SELECT * FROM bill_lines WHERE id = ?').get(line.source_line_id);
            if (src) {
              const origQty = Number(src.original_qty ?? src.qty);
              const already = Number(src.returned_qty || 0);
              if (already + line.qty > origQty) fail(400, 'Only ' + Math.max(0, origQty - already) + ' piece(s) can still be returned.');
              db.prepare('UPDATE bill_lines SET returned_qty = returned_qty + ? WHERE id = ?').run(line.qty, src.id);
            }
          }
          if (line.sku_id) {
            addStockMove({
              sku_id: line.sku_id,
              qty: Math.abs(line.qty),
              kind: 'return',
              bill_id: bill.id,
              user_id: user.id,
              bucket: line.condition === 'damaged' ? 'quarantine' : 'sellable',
            });
          }
        }
      }
      const voucher = makeVoucher({ amount: value, sourceBillId: bill.id, kind: 'return' });
      db.prepare(
        "UPDATE bills SET status = 'closed', number = ?, closed_by = ?, closed_at = ?, updated_at = ?, total = ? WHERE id = ?"
      ).run(number, user.id, closedAt, closedAt, -value, bill.id);
      audit(user, 'voucher_issued', 'voucher', voucher.code, { amount: value, bill: number, loyalty_adjustment: loyaltyAdj });
      audit(user, 'return_closed', 'bill', bill.id, { number, parent_bill_id: bill.original_bill_id || null, amount: value });
      return { bill: billWithLines(bill.id), voucher: { code: voucher.code, amount: value, expires_at: voucher.expires_at }, loyalty_adjustment: loyaltyAdj };
    });
  }

  /* ------------------------------- layaways --------------------------------- */
  // Take a deposit on an open bill, reserve its pieces and collect the balance later.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'layaway' && method === 'POST' && parts.length === 3) {
    need(user, 'sell.use');
    requireApp('pos');
    ensureDayOpen();
    const bill = getBillOrFail(parts[1]);
    if (bill.status !== 'open' && bill.status !== 'held') fail(400, 'Only an open bill can become a layaway.');
    if (bill.kind !== 'sale') fail(400, 'A layaway must be a sale bill.');
    const lines = db.prepare("SELECT * FROM bill_lines WHERE bill_id = ? AND kind = 'sale'").all(bill.id);
    if (!lines.length) fail(400, 'Add at least one item before a layaway.');
    if (lines.some((l) => !l.sku_id)) fail(400, 'A layaway needs stock items.');
    const totals = recalcBill(bill.id);
    if (totals.total <= 0) fail(400, 'There is nothing to pay on this bill.');
    const deposit = parseMoney(body.deposit);
    if (!(deposit > 0)) fail(400, 'Enter the deposit received.');
    if (deposit >= totals.total) fail(400, 'The deposit must be less than the total. Use Take payment to close the bill.');
    const method = body.method === 'card' ? 'card' : 'cash';
    const phone = String(body.phone || '').trim();
    const name = String(body.name || '').trim();
    let customerId = bill.customer_id;
    if (phone) customerId = findOrMakeCustomer(phone, name).id;
    if (!customerId) fail(400, 'Add a customer phone to the layaway.');
    const days = Math.max(1, Math.round(Number(getNumber('layaway_days', 14)) || 14));
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    return tx(() => {
      const fresh = getBillOrFail(bill.id);
      if (fresh.status !== 'open' && fresh.status !== 'held') fail(400, 'Only an open bill can become a layaway.');
      moveLayawayStock(fresh, 'reserve', user);
      const now = nowIso();
      db.prepare('INSERT INTO payments (id, bill_id, method, amount, created_at) VALUES (?,?,?,?,?)').run(
        newId('pay'),
        fresh.id,
        method,
        deposit,
        now
      );
      db.prepare(
        "UPDATE bills SET status = 'layaway', customer_id = ?, layaway_deposit = ?, layaway_expires_at = ?, updated_at = ? WHERE id = ?"
      ).run(customerId, deposit, expiresAt, now, fresh.id);
      audit(user, 'layaway_started', 'bill', fresh.id, {
        total: totals.total,
        deposit,
        balance: totals.total - deposit,
        method,
        expires_at: expiresAt,
      });
      return billDetails(fresh.id);
    });
  }

  if (path === '/layaways' && method === 'GET') {
    need(user, 'sell.use');
    requireApp('pos');
    expireLayaways();
    const rows = db
      .prepare(
        `SELECT b.id, b.total, b.layaway_deposit, b.layaway_expires_at, b.created_at, b.label,
                (b.total - b.layaway_deposit) AS balance_due,
                c.name AS customer_name, c.phone AS customer_phone,
                (SELECT COALESCE(SUM(l.qty),0) FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale') AS pieces,
                (SELECT GROUP_CONCAT(l.description, ', ') FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale') AS items
           FROM bills b LEFT JOIN customers c ON c.id = b.customer_id
          WHERE b.status = 'layaway'
          ORDER BY b.layaway_expires_at ASC, b.created_at ASC`
      )
      .all()
      .map((r) => ({ ...r, balance_due: Math.max(0, Number(r.total || 0) - Number(r.layaway_deposit || 0)) }));
    return { days: getNumber('layaway_days', 14), layaways: rows };
  }

  // Collect the balance and close the layaway. The reserved pieces become the sale.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'layaway' && parts[3] === 'pickup' && method === 'POST') {
    need(user, 'sell.use');
    requireApp('pos');
    ensureDayOpen();
    expireLayaways();
    const bill = getBillOrFail(parts[1]);
    if (bill.status === 'expired') fail(400, 'This layaway expired. Its pieces went back to stock.');
    if (bill.status !== 'layaway') fail(400, 'This bill is not an open layaway.');
    return tx(() => {
      const fresh = db.prepare('SELECT * FROM bills WHERE id = ?').get(bill.id);
      if (fresh.status !== 'layaway') fail(400, 'This layaway is no longer open.');
      const totals = recalcBill(fresh.id);
      const deposit = Number(fresh.layaway_deposit || 0);
      const balance = Math.max(0, totals.total - deposit);
      let payments = Array.isArray(body.payments) && body.payments.length
        ? body.payments.map((p) => ({ method: String(p.method || 'cash'), amount: parseMoney(p.amount) }))
        : [{ method: String(body.method || 'cash'), amount: balance }];
      payments = payments.filter((p) => p.amount !== 0);
      const paid = payments.reduce((s, p) => s + p.amount, 0);
      if (balance > 0 && paid < balance) fail(400, 'Payment is less than the balance due.');
      if (balance <= 0 && paid !== 0) fail(400, 'There is nothing left to pay.');
      const now = nowIso();
      const number = nextBillNumber();
      for (const p of payments) {
        db.prepare('INSERT INTO payments (id, bill_id, method, amount, created_at) VALUES (?,?,?,?,?)').run(
          newId('pay'),
          fresh.id,
          p.method,
          p.amount,
          now
        );
      }
      moveLayawayStock(fresh, 'collect', user);
      const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(fresh.id);
      const changeVouchers = applyBillCredits(fresh, lines, now, user, number);
      let loyaltyAmount = 0;
      if (totals.total > 0) {
        const pct = getNumber('loyalty_pct', 5);
        loyaltyAmount = Math.floor((totals.total * pct) / 100 / 100) * 100;
        if (loyaltyAmount > 0) {
          const code = randomCode(8);
          db.prepare(
            'INSERT INTO loyalty_credits (id, code, bill_id, amount, original_amount, status, created_at) VALUES (?,?,?,?,?,?,?)'
          ).run(newId('loy'), code, fresh.id, loyaltyAmount, loyaltyAmount, 'issued', now);
        }
      }
      db.prepare(
        "UPDATE bills SET status = 'closed', number = ?, closed_by = ?, closed_at = ?, updated_at = ?, loyalty_amount = ? WHERE id = ?"
      ).run(number, user.id, now, now, loyaltyAmount, fresh.id);
      logOp('bill', fresh.id, 'close', { number, total: totals.total, layaway: true });
      audit(user, 'bill_closed', 'bill', fresh.id, {
        number,
        total: totals.total,
        payments,
        layaway: true,
        deposit,
        balance,
        change_vouchers: changeVouchers.map((v) => ({ code: v.code, amount: v.amount })),
      });
      audit(user, 'layaway_collected', 'bill', fresh.id, { number, balance, change: Math.max(0, paid - balance) });
      return {
        bill: billWithLines(fresh.id),
        change: Math.max(0, paid - balance),
        refund: 0,
        loyalty: loyaltyAmount,
        change_voucher: changeVouchers[0] || null,
        change_vouchers: changeVouchers,
      };
    });
  }

  // Cancel a layaway: release the reserved stock and refund the deposit as cash or a voucher.
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'layaway' && parts[3] === 'cancel' && method === 'POST') {
    need(user, 'sell.use');
    requireApp('pos');
    ensureDayOpen();
    const bill = getBillOrFail(parts[1]);
    if (bill.status !== 'layaway') fail(400, 'This bill is not an open layaway.');
    const refund = body.refund === 'voucher' ? 'voucher' : 'cash';
    return tx(() => {
      const fresh = db.prepare('SELECT * FROM bills WHERE id = ?').get(bill.id);
      if (fresh.status !== 'layaway') fail(400, 'This layaway is no longer open.');
      const deposit = Number(fresh.layaway_deposit || 0);
      moveLayawayStock(fresh, 'release', user, 'layaway cancelled');
      const now = nowIso();
      let voucher = null;
      if (deposit > 0) {
        if (refund === 'voucher') {
          voucher = makeVoucher({ amount: deposit, sourceBillId: fresh.id, kind: 'layaway_deposit', expiresAt: null });
        } else {
          db.prepare('INSERT INTO payments (id, bill_id, method, amount, created_at) VALUES (?,?,?,?,?)').run(
            newId('pay'),
            fresh.id,
            'cash',
            -deposit,
            now
          );
        }
      }
      db.prepare("UPDATE bills SET status = 'cancelled', closed_at = ?, updated_at = ? WHERE id = ?").run(now, now, fresh.id);
      audit(user, 'layaway_cancelled', 'bill', fresh.id, { deposit, refund, voucher: voucher ? voucher.code : null });
      return { bill: billWithLines(fresh.id), refund: deposit, voucher };
    });
  }

  if (path === '/vouchers' && method === 'GET') {
    need(user, 'sell.use');
    requireApp('pos');
    return db
      .prepare("SELECT * FROM vouchers WHERE status = 'issued' ORDER BY created_at DESC LIMIT 200")
      .all();
  }

  /* ------------------------------ reports --------------------------------- */
  if (path === '/reports/day' && method === 'GET') {
    // keep the day report below in sync with the daily cash report FR-SHF-01
    need(user, 'reports.view');
    const day = String(url.searchParams.get('date') || new Date().toISOString().slice(0, 10));
    // Sale bills and return/exchange bills on the day.
    const bills = db
      .prepare("SELECT * FROM bills WHERE status = 'closed' AND kind = 'sale' AND substr(closed_at,1,10) = ?")
      .all(day);
    const returnBills = db
      .prepare("SELECT * FROM bills WHERE status = 'closed' AND kind = 'return' AND substr(closed_at,1,10) = ?")
      .all(day);
    // Money counts on the day it moved (deposits, balances, refunds).
    const payments = db
      .prepare(
        `SELECT p.method, SUM(p.amount) AS amount FROM payments p JOIN bills b ON b.id = p.bill_id
          WHERE b.status != 'void' AND substr(p.created_at,1,10) = ? GROUP BY p.method`
      )
      .all(day);
    // Pieces and revenue count every sale line, including exchange replacements, and
    // subtract returned pieces so the report shows the net for the day.
    const pieces = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN l.kind = 'sale' THEN l.qty ELSE -l.qty END),0) AS pieces,
                COALESCE(SUM(l.selling_price * l.qty),0) AS revenue,
                COALESCE(SUM(CASE WHEN l.kind = 'sale' THEN l.qty ELSE 0 END),0) AS sold_pieces,
                COALESCE(SUM(CASE WHEN l.kind = 'return' THEN l.qty ELSE 0 END),0) AS returned_pieces
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE b.status = 'closed' AND b.kind IN ('sale','return') AND l.kind IN ('sale','return')
            AND substr(b.closed_at,1,10) = ?`
      )
      .get(day);
    const discounts = db
      .prepare(
        `SELECT COALESCE(SUM(l.discount_amount * l.qty),0) AS d FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE b.status = 'closed' AND l.kind = 'sale' AND substr(b.closed_at,1,10) = ?`
      )
      .get(day);
    const voucherRows = db
      .prepare("SELECT COALESCE(SUM(amount),0) AS v, COUNT(*) AS c FROM vouchers WHERE substr(created_at,1,10) = ?")
      .get(day);
    const returns = db
      .prepare(
        `SELECT COALESCE(SUM(-l.selling_price * l.qty),0) AS r, COUNT(DISTINCT b.id) AS c, COALESCE(SUM(l.qty),0) AS pieces
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE b.status = 'closed' AND b.kind = 'return' AND l.kind = 'return' AND substr(b.closed_at,1,10) = ?`
      )
      .get(day);
    const byType = db
      .prepare(
        `SELECT t.name AS item_type,
                SUM(CASE WHEN l.kind = 'sale' THEN l.qty ELSE -l.qty END) AS pieces,
                SUM(l.selling_price * l.qty) AS revenue
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
           JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          WHERE b.status = 'closed' AND b.kind IN ('sale','return') AND l.kind IN ('sale','return')
            AND substr(b.closed_at,1,10) = ?
          GROUP BY t.name ORDER BY revenue DESC`
      )
      .all(day);
    const refunds = db
      .prepare(
        `SELECT COALESCE(SUM(p.amount),0) AS v FROM payments p JOIN bills b ON b.id = p.bill_id
          WHERE b.status != 'void' AND substr(p.created_at,1,10) = ? AND p.amount < 0`
      )
      .get(day);
    const cash = payments.find((p) => p.method === 'cash');
    // Cash and card totals by the user who took the payment, for a drawer check with two cashiers.
    const byUser = db
      .prepare(
        `SELECT COALESCE(u.name, 'Unknown') AS user_name, p.method, COALESCE(SUM(p.amount),0) AS amount,
                COUNT(DISTINCT p.bill_id) AS bills
           FROM payments p JOIN bills b ON b.id = p.bill_id
           LEFT JOIN users u ON u.id = COALESCE(b.closed_by, b.opened_by)
          WHERE b.status != 'void' AND substr(p.created_at,1,10) = ?
          GROUP BY COALESCE(u.name, 'Unknown'), p.method
          ORDER BY user_name, p.method`
      )
      .all(day);
    const saleTotal = bills.reduce((s, b) => s + b.total, 0);
    const returnTotal = returnBills.reduce((s, b) => s + b.total, 0);
    return {
      date: day,
      bills: bills.length,
      total: saleTotal + returnTotal,
      sale_total: saleTotal,
      return_total: returnTotal,
      cash: cash ? cash.amount : 0,
      card: payments.find((p) => p.method === 'card')?.amount || 0,
      pieces: pieces.pieces,
      sold_pieces: pieces.sold_pieces,
      returned_pieces: pieces.returned_pieces,
      revenue: pieces.revenue,
      discounts: discounts.d,
      vouchers_issued: voucherRows.v,
      vouchers_count: Number(voucherRows.c),
      returns_value: returns.r,
      returns_count: Number(returns.c),
      returns_pieces: returns.pieces,
      refund_paid: -refunds.v,
      by_type: byType,
      by_user: byUser,
      bills_list: bills,
    };
  }

  // Stock watch: items at or below the low stock limit, and items with no sale in 60 days.
  if (path === '/reports/stock-watch' && method === 'GET') {
    need(user, 'reports.view');
    requireApp('inventory');
    const lowLimit = getNumber('low_stock', 3);
    const days = 60;
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, p.custom_name, p.brand, p.marked_price, p.cost, t.name AS item_type,
                (SELECT COALESCE(SUM(m.qty),0) FROM stock_moves m WHERE m.sku_id = s.id AND COALESCE(m.bucket,'sellable') = 'sellable') AS qty,
                (SELECT MAX(b.closed_at) FROM bill_lines l JOIN bills b ON b.id = l.bill_id
                  WHERE l.sku_id = s.id AND l.kind = 'sale' AND b.status = 'closed') AS last_sold
           FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id`
      )
      .all();
    const clean = (r) => {
      const out = { ...r, qty: Number(r.qty || 0) };
      if (!canSeeCost(user)) delete out.cost;
      return out;
    };
    const low = rows
      .filter((r) => Number(r.qty) <= lowLimit)
      .sort((a, b) => Number(a.qty) - Number(b.qty))
      .map(clean);
    const slow = rows
      .filter((r) => Number(r.qty) > 0 && (!r.last_sold || r.last_sold < cutoff))
      .sort((a, b) => String(a.last_sold || '').localeCompare(String(b.last_sold || '')))
      .map(clean);
    return { low_limit: lowLimit, days, low, slow };
  }

  /* ------------------------------ day close ------------------------------- */
  // The super admin turns day close on for a tenant. Count cash, see the difference, close.
  if (path === '/reports/day-close' && method === 'GET') {
    need(user, 'reports.view');
    if (!featureOn('day_close')) fail(403, 'Day close is not turned on for this shop.');
    const day = String(url.searchParams.get('date') || localDate());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(400, 'Pick a valid date.');
    return dayCloseView(day);
  }

  if (path === '/reports/day-close' && method === 'POST') {
    need(user, 'reports.view');
    if (!featureOn('day_close')) fail(403, 'Day close is not turned on for this shop.');
    const day = String(body.date || localDate());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(400, 'Pick a valid date.');
    if (body.counted_cash === undefined || body.counted_cash === null || String(body.counted_cash).trim() === '') {
      fail(400, 'Type the cash counted in the drawer.');
    }
    const counted = parseMoney(body.counted_cash);
    if (counted < 0) fail(400, 'Counted cash cannot be negative.');
    const note = String(body.note || '').trim().slice(0, 400);
    const latest = latestDaySession(day);
    if (latest && latest.closed_at) fail(400, 'This day is already closed. Open the day again before you close it.');
    const figures = dayCashFigures(day);
    const difference = counted - figures.expected_cash;
    const now = nowIso();
    const sessionId = latest ? latest.id : newId('day');
    if (!latest) {
      db.prepare('INSERT INTO day_sessions (id, date, opened_at, created_at, updated_at) VALUES (?,?,?,?,?)').run(
        sessionId,
        day,
        now,
        now,
        now
      );
    }
    db.prepare(
      `UPDATE day_sessions SET closed_at = ?, closed_by = ?, closed_by_name = ?, counted_cash = ?, expected_cash = ?,
        difference = ?, note = ?, updated_at = ? WHERE id = ?`
    ).run(now, user.id, user.name, counted, figures.expected_cash, difference, note, now, sessionId);
    audit(user, 'day_closed', 'day_close', day, { counted, expected: figures.expected_cash, difference, note });
    return dayCloseView(day);
  }

  // Open a closed day again. The owner opens without a code. A manager uses their own
  // code. A cashier needs the code of the owner or a manager.
  if (path === '/reports/day-open' && method === 'POST') {
    needAny(user, ['reports.view', 'sell.use']);
    if (!featureOn('day_close')) fail(400, 'Day close is not turned on for this shop.');
    const day = String(body.date || localDate());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail(400, 'Pick a valid date.');
    const latest = latestDaySession(day);
    if (!latest || !latest.closed_at) fail(400, 'The day is already open.');
    checkApproval(body.approval, 'day_open', user);
    const now = nowIso();
    db.prepare('UPDATE day_sessions SET reopened_at = ?, reopened_by_name = ?, updated_at = ? WHERE id = ?').run(
      now,
      user.name,
      now,
      latest.id
    );
    db.prepare(
      'INSERT INTO day_sessions (id, date, opened_at, opened_by, opened_by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?)'
    ).run(newId('day'), day, now, user.id, user.name, now, now);
    audit(user, 'day_opened', 'day_close', day, {});
    return dayCloseView(day);
  }

  /* ------------------------------ customers ------------------------------- */
  if (path === '/customers' && method === 'GET') {
    needAny(user, ['sell.use', 'reports.view']);
    const q = '%' + String(url.searchParams.get('q') || '').trim().toLowerCase() + '%';
    return db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM bills b WHERE b.customer_id = c.id) AS bill_count,
                (SELECT COALESCE(SUM(lc.amount),0) FROM loyalty_credits lc JOIN bills b ON b.id = lc.bill_id WHERE b.customer_id = c.id AND lc.status = 'issued') AS loyalty_open
           FROM customers c
          WHERE lower(COALESCE(c.name,'')) LIKE ? OR lower(c.phone) LIKE ?
          ORDER BY c.updated_at DESC LIMIT 100`
      )
      .all(q, q);
  }

  if (parts[0] === 'customers' && parts[1] && parts.length === 2 && method === 'GET') {
    needAny(user, ['sell.use', 'reports.view']);
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(parts[1]);
    if (!customer) fail(404, 'Customer not found.');
    const bills = db
      .prepare(
        'SELECT id, number, kind, status, total, closed_at, created_at FROM bills WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100'
      )
      .all(customer.id);
    const loyalty = db
      .prepare(
        `SELECT lc.*, ib.number AS issued_bill, rb.number AS redeemed_bill
           FROM loyalty_credits lc
           LEFT JOIN bills ib ON ib.id = lc.bill_id
           LEFT JOIN bills rb ON rb.id = lc.redeemed_bill_id
          WHERE ib.customer_id = ? OR rb.customer_id = ?
          ORDER BY lc.created_at DESC`
      )
      .all(customer.id, customer.id);
    const loyaltyOpen = loyalty.filter((l) => l.status === 'issued').reduce((s, l) => s + l.amount, 0);
    return { customer, bills, loyalty, loyalty_open: loyaltyOpen };
  }

  // Ready-made reports for a date range. The screen and the PDF use the same rows.
  if (path === '/reports/custom' && method === 'GET') {
    need(user, 'reports.view');
    const from = String(url.searchParams.get('from') || new Date().toISOString().slice(0, 10));
    const to = String(url.searchParams.get('to') || from);
    const kind = String(url.searchParams.get('kind') || 'by_day');
    const args = [from, to];

    if (kind === 'by_day') {
      const rows = db
        .prepare(
          `SELECT substr(b.closed_at,1,10) AS day, COUNT(*) AS bills,
                  COALESCE(SUM(b.total),0) AS sales,
                  COALESCE(SUM((SELECT SUM(l.qty) FROM bill_lines l WHERE l.bill_id = b.id AND l.kind = 'sale')),0) AS pieces
             FROM bills b
            WHERE b.status = 'closed' AND b.kind = 'sale' AND substr(b.closed_at,1,10) BETWEEN ? AND ?
            GROUP BY day ORDER BY day`
        )
        .all(...args);
      return {
        kind,
        from,
        to,
        title: 'Sales by day',
        note: 'Closed sale bills only.',
        columns: [
          { key: 'day', label: 'Day' },
          { key: 'bills', label: 'Bills', align: 'num' },
          { key: 'pieces', label: 'Pieces', align: 'num' },
          { key: 'sales', label: 'Sales', align: 'money' },
        ],
        rows,
      };
    }

    if (kind === 'by_type') {
      const rows = db
        .prepare(
          `SELECT t.name AS item_type, SUM(l.qty) AS pieces, SUM(l.selling_price * l.qty) AS sales
             FROM bill_lines l JOIN bills b ON b.id = l.bill_id
             JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
            WHERE b.status = 'closed' AND b.kind = 'sale' AND l.kind = 'sale' AND substr(b.closed_at,1,10) BETWEEN ? AND ?
            GROUP BY t.name ORDER BY sales DESC`
        )
        .all(...args);
      return {
        kind,
        from,
        to,
        title: 'Sales by item type',
        note: 'Closed sale bills only.',
        columns: [
          { key: 'item_type', label: 'Item type' },
          { key: 'pieces', label: 'Pieces', align: 'num' },
          { key: 'sales', label: 'Sales', align: 'money' },
        ],
        rows,
      };
    }

    if (kind === 'by_item') {
      const rows = db
        .prepare(
          `SELECT s.code AS code, p.custom_name AS item, s.size AS size, SUM(l.qty) AS pieces,
                  SUM(l.selling_price * l.qty) AS sales
             FROM bill_lines l JOIN bills b ON b.id = l.bill_id
             JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id
            WHERE b.status = 'closed' AND b.kind = 'sale' AND l.kind = 'sale' AND substr(b.closed_at,1,10) BETWEEN ? AND ?
            GROUP BY s.id ORDER BY pieces DESC`
        )
        .all(...args);
      return {
        kind,
        from,
        to,
        title: 'Sales by item',
        note: 'Closed sale bills only.',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'item', label: 'Item' },
          { key: 'size', label: 'Size' },
          { key: 'pieces', label: 'Pieces', align: 'num' },
          { key: 'sales', label: 'Sales', align: 'money' },
        ],
        rows,
      };
    }

    if (kind === 'bills') {
      const rows = db
        .prepare(
          `SELECT b.number AS number, substr(b.closed_at,1,16) AS when_closed,
                  COALESCE(u.name,'') AS user, b.kind AS kind, b.total AS total
             FROM bills b LEFT JOIN users u ON u.id = COALESCE(b.closed_by, b.opened_by)
            WHERE b.status = 'closed' AND substr(b.closed_at,1,10) BETWEEN ? AND ?
            ORDER BY b.closed_at DESC`
        )
        .all(...args)
        .map((r) => ({ ...r, when_closed: String(r.when_closed).replace('T', ' ') }));
      return {
        kind,
        from,
        to,
        title: 'Bills',
        note: 'All closed bills, sales, returns and exchanges.',
        columns: [
          { key: 'number', label: 'Bill' },
          { key: 'when_closed', label: 'Closed' },
          { key: 'user', label: 'User' },
          { key: 'kind', label: 'Kind' },
          { key: 'total', label: 'Total', align: 'money' },
        ],
        rows,
      };
    }

    if (kind === 'stock') {
      const rows = db
        .prepare(
          `SELECT s.code AS code, p.custom_name AS item, s.size AS size,
                  COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.sku_id = s.id AND COALESCE(m.bucket,'sellable') = 'sellable'),0) AS qty,
                  COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.sku_id = s.id AND m.bucket = 'quarantine'),0) AS damaged_qty,
                  COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.sku_id = s.id AND m.bucket = 'reserved'),0) AS reserved_qty,
                  p.cost AS cost
             FROM skus s JOIN products p ON p.id = s.product_id
            ORDER BY p.custom_name, s.size`
        )
        .all()
        .map((r) => ({
          ...r,
          cost: canSeeCost(user) ? r.cost : 0,
          value: canSeeCost(user) ? r.qty * r.cost : 0,
          cost_code: '',
        }));
      for (const r of rows) r.cost_code = costCode(r.cost, setting('cost_cipher'));
      return {
        kind,
        from,
        to,
        title: 'Stock on hand now',
        note: 'This report is a snapshot. Sellable pieces only; damaged and layaway pieces are shown on their own.',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'item', label: 'Item' },
          { key: 'size', label: 'Size' },
          { key: 'qty', label: 'Pieces', align: 'num' },
          { key: 'damaged_qty', label: 'Damaged', align: 'num' },
          { key: 'reserved_qty', label: 'Layaway', align: 'num' },
          { key: 'cost_code', label: 'Cost', align: 'mono' },
          ...(canSeeCost(user) ? [{ key: 'value', label: 'Stock value', align: 'money' }] : []),
        ],
        rows,
      };
    }

    if (kind === 'vouchers') {
      const rows = db
        .prepare(
          `SELECT code, amount, status, substr(created_at,1,10) AS issued, substr(redeemed_at,1,10) AS used
             FROM vouchers WHERE substr(created_at,1,10) BETWEEN ? AND ? ORDER BY created_at DESC`
        )
        .all(...args);
      return {
        kind,
        from,
        to,
        title: 'Vouchers',
        note: 'Vouchers that were issued in this date range.',
        columns: [
          { key: 'code', label: 'Code', align: 'mono' },
          { key: 'amount', label: 'Value', align: 'money' },
          { key: 'status', label: 'State' },
          { key: 'issued', label: 'Issued' },
          { key: 'used', label: 'Used' },
        ],
        rows,
      };
    }

    fail(400, 'Unknown report.');
  }

  if (path === '/reports/audit' && method === 'GET') {
    need(user, 'reports.view');
    const action = String(url.searchParams.get('action') || '').trim();
    const from = String(url.searchParams.get('from') || '').trim();
    const to = String(url.searchParams.get('to') || '').trim();
    const where = [];
    const args = [];
    if (action) {
      where.push('action = ?');
      args.push(action);
    }
    if (from) {
      where.push('substr(at,1,10) >= ?');
      args.push(from);
    }
    if (to) {
      where.push('substr(at,1,10) <= ?');
      args.push(to);
    }
    const rows = db
      .prepare(
        `SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY at DESC LIMIT 500`
      )
      .all(...args);
    const actions = db.prepare('SELECT action, COUNT(*) AS n FROM audit_log GROUP BY action ORDER BY action').all();
    return { rows, actions };
  }

  if (path === '/reports/stock' && method === 'GET') {
    need(user, 'reports.view');
    requireApp('inventory');
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, p.custom_name, p.marked_price, p.cost, t.name AS item_type,
                COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.sku_id = s.id AND COALESCE(m.bucket,'sellable') = 'sellable'),0) AS qty,
                COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.sku_id = s.id AND m.bucket = 'quarantine'),0) AS damaged_qty,
                COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.sku_id = s.id AND m.bucket = 'reserved'),0) AS reserved_qty
           FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          ORDER BY t.name, p.custom_name, s.size`
      )
      .all();
    const low = getNumber('low_stock', 3);
    return rows.map((r) => ({
      ...r,
      cost_code: costCode(r.cost, setting('cost_cipher')),
      cost: canSeeCost(user) ? r.cost : undefined,
      low: r.qty <= low,
      value: canSeeCost(user) ? r.qty * r.cost : undefined,
    }));
  }

  /* ------------------------------- users ---------------------------------- */
  // A user can change the name and the username (the login) separately.
  if (path === '/users/me/account' && method === 'POST') {
    need(user);
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const name = body.name !== undefined ? String(body.name).trim() : row.name;
    if (!name) fail(400, 'A name is needed.');
    let username = row.username;
    if (body.username !== undefined) {
      const wanted = String(body.username).trim().toLowerCase();
      if (wanted !== row.username) {
        if (!/^[a-z0-9._-]{3,24}$/.test(wanted)) {
          fail(400, 'A username needs 3 to 24 letters, numbers, dots, dashes or underscores.');
        }
        if (db.prepare('SELECT id FROM users WHERE username = ?').get(wanted)) fail(400, 'That username is taken.');
        username = wanted;
      }
    }
    db.prepare('UPDATE users SET name = ?, username = ?, updated_at = ? WHERE id = ?').run(
      name.slice(0, 80),
      username,
      nowIso(),
      user.id
    );
    audit(user, 'account_changed', 'user', user.id, { name, username });
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return { user: publicUser({ ...updated, scope: 'tenant' }) };
  }

  if ((path === '/users/me/password' || path === '/users/me/pin') && method === 'POST') {
    need(user);
    const { verifyPin } = await import('./util.js');
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    const nowPassword = String(body.current_password ?? body.current_pin ?? '').trim();
    if (!verifyPin(nowPassword, current.pin_hash)) fail(400, 'The current password is wrong.');
    const next = String(body.password ?? body.pin ?? '').trim();
    if (next.length < 4) fail(400, 'The new password needs 4 or more characters.');
    // On the first start the user types the login name again, so the right login is changed.
    if (current.must_change_pin && String(body.username ?? '').trim().toLowerCase() !== String(current.username).toLowerCase()) {
      fail(400, 'Type your username to confirm this is your login.');
    }
    if (current.must_change_pin && next === nowPassword) fail(400, 'Choose a password that is not the default one.');
    db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ?').run(
      hashPin(next),
      nowIso(),
      user.id
    );
    audit(user, 'password_changed', 'user', user.id, { self: true });
    return { ok: true };
  }

  if (path === '/roles' && method === 'GET') {
    need(user, 'settings.manage');
    return listRoles();
  }

  if (path === '/users' && method === 'GET') {
    need(user, 'settings.manage');
    return db
      .prepare('SELECT id, username, name, role, active, totp_secret IS NOT NULL AS has_totp FROM users ORDER BY role, name')
      .all()
      .map((u) => ({
        ...u,
        role_name: roleName(u.role),
        can_approve: roleCan(u.role, 'approvals.give') || roleCan(u.role, 'approvals.bypass'),
      }));
  }

  if (path === '/users' && method === 'POST') {
    need(user, 'settings.manage');
    const username = String(body.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      fail(400, 'A username needs 3 to 24 letters, numbers, dots, dashes or underscores.');
    }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) fail(400, 'That username is taken.');
    const password = String(body.password || '').trim();
    if (password.length < 4) fail(400, 'The password needs 4 or more characters.');
    const role = listRoles().some((r) => r.id === body.role) ? body.role : 'cashier';
    const id = newId('usr');
    const { randomSecret } = await import('./util.js');
    db.prepare(
      'INSERT INTO users (id, username, name, role, pin_hash, totp_secret, active, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)'
    ).run(
      id,
      username,
      String(body.name || username).trim() || username,
      role,
      hashPin(password),
      roleCan(role, 'approvals.give') || roleCan(role, 'approvals.bypass') ? randomSecret() : null,
      nowIso(),
      nowIso()
    );
    audit(user, 'user_created', 'user', id, { username, role });
    return { id };
  }

  // The owner can change only their own password. The super admin can change any.
  if (parts[0] === 'users' && parts[1] && (parts[2] === 'password' || parts[2] === 'pin') && method === 'POST') {
    need(user, 'settings.manage');
    if (parts[1] !== user.id) {
      fail(403, 'Only the super admin can change the password of another user.');
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    const next = String(body.password ?? body.pin ?? '').trim();
    if (next.length < 4) fail(400, 'The password needs 4 or more characters.');
    db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ?').run(
      hashPin(next),
      nowIso(),
      target.id
    );
    audit(user, 'password_changed', 'user', target.id, { self: false });
    return { ok: true };
  }

  // Approval codes: a secret per approver. The owner can reset one for an approver.
  if (parts[0] === 'users' && parts[1] && parts[2] === 'totp' && method === 'POST' && parts.length === 3) {
    need(user, 'settings.manage');
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    if (!roleCan(target.role, 'approvals.give') && !roleCan(target.role, 'approvals.bypass')) {
      fail(400, 'This role does not approve. Give the role the approval permission first.');
    }
    const { randomSecret } = await import('./util.js');
    const secret = randomSecret();
    db.prepare('UPDATE users SET totp_secret = ?, updated_at = ? WHERE id = ?').run(secret, nowIso(), target.id);
    audit(user, 'approval_secret_reset', 'user', target.id, { username: target.username });
    return { secret, uri: totpUri(target.username, secret, setting('business_name')) };
  }

  if (path === '/users/me/totp' && method === 'GET') {
    need(user);
    const me = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!me.totp_secret) fail(400, 'You have no authenticator secret. Ask the owner.');
    return {
      secret: me.totp_secret,
      uri: totpUri(me.username, me.totp_secret, setting('business_name')),
      can_approve: roleCan(me.role, 'approvals.give') || roleCan(me.role, 'approvals.bypass'),
    };
  }

  if (path === '/settings' && method === 'GET') {
    need(user, 'settings.manage');
    return settingsObject();
  }

  // The owner arranges the tabs of each app to match how the shop works.
  if (path === '/settings/tab-order' && method === 'PATCH') {
    need(user, 'settings.manage');
    if (user.role !== 'admin') fail(403, 'Only the owner can change the tab layout.');
    const defaults = {
      pos: ['sell', 'returns', 'exchanges', 'held', 'duplicate'],
      inventory: ['products', 'stocks', 'add', 'import', 'export', 'stocktake'],
      labels: ['custom', 'bulk', 'import'],
      reports: ['overview', 'custom', 'audit', 'dayclose', 'customers', 'stockwatch'],
      admin: ['shop', 'users', 'codes', 'types', 'backups', 'tills', 'layout'],
    };
    const input = body && typeof body.order === 'object' && body.order ? body.order : {};
    const clean = {};
    for (const [group, keys] of Object.entries(defaults)) {
      const want = Array.isArray(input[group]) ? input[group].map(String) : [];
      const out = [];
      for (const k of want) if (keys.includes(k) && !out.includes(k)) out.push(k);
      for (const k of keys) if (!out.includes(k)) out.push(k);
      clean[group] = out;
    }
    setSetting('tab_order', JSON.stringify(clean));
    audit(user, 'tab_order_changed', 'settings', null, clean);
    return { tab_order: clean };
  }

  if (path === '/settings' && method === 'PATCH') {
    need(user, 'settings.manage');
    const changed = {};
    for (const [k, v] of Object.entries(body || {})) {
      if (!SHOP_SETTING_KEYS.includes(k)) continue;
      if (k === 'cost_cipher') {
        const cipher = String(v || '').trim().toUpperCase();
        if (!/^[A-Z]{10}$/.test(cipher) || new Set(cipher).size !== 10) {
          fail(400, 'The cost cipher needs 10 different letters, for example ABCDEFGHIJ.');
        }
        setSetting(k, cipher);
        changed[k] = cipher;
        continue;
      }
      if (k === 'receipt_design') {
        const text = String(v || '').trim();
        if (text) {
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            fail(400, 'The receipt design is not valid.');
          }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail(400, 'The receipt design is not valid.');
          setSetting(k, JSON.stringify(parsed));
          changed[k] = 'saved';
          continue;
        }
        setSetting(k, '');
        changed[k] = '';
        continue;
      }
      if (k === 'label_layouts') {
        const text = String(v || '').trim();
        if (text) {
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            fail(400, 'The label layouts are not valid.');
          }
          if (!Array.isArray(parsed)) fail(400, 'The label layouts are not valid.');
          setSetting(k, JSON.stringify(cleanLabelLayouts(parsed)));
          changed[k] = 'saved';
          continue;
        }
        setSetting(k, '');
        changed[k] = '';
        continue;
      }
      setSetting(k, String(v));
      changed[k] = String(v);
    }
    audit(user, 'settings_changed', 'settings', null, changed);
    return { settings: settingsObject() };
  }

  /* ------------------------------- backups -------------------------------- */
  // The app copies the database once a day. The owner can copy and restore here.

  if (path === '/backups' && method === 'GET') {
    need(user, 'backups.manage');
    return backupInfo();
  }

  if (path === '/backups/run' && method === 'POST') {
    need(user, 'backups.manage');
    const backup = makeBackup('manual');
    audit(user, 'backup_made', 'data', null, { file: backup.file });
    return { backup, info: backupInfo() };
  }

  if (path === '/backups/copy' && method === 'POST') {
    need(user, 'backups.manage');
    let result;
    try {
      result = copyLatestBackup();
    } catch (err) {
      fail(400, err.message);
    }
    audit(user, 'backup_copied', 'data', null, result);
    return { copied: result, info: backupInfo() };
  }

  if (path === '/backups/restore' && method === 'POST') {
    need(user, 'backups.manage');
    let result;
    try {
      result = restoreBackup(body.file);
    } catch (err) {
      fail(400, err.message);
    }
    // The person who pressed Restore stays logged in, when that user is in the copy.
    if (db.prepare('SELECT id FROM users WHERE id = ?').get(user.id)) {
      db.prepare('INSERT OR IGNORE INTO sessions (token, user_id, created_at) VALUES (?,?,?)').run(
        req.sessionToken,
        user.id,
        nowIso()
      );
    }
    audit(user, 'backup_restored', 'data', null, result);
    return { ok: true, ...result };
  }

  /* ------------------------------- printer -------------------------------- */
  // Send the receipt straight to the thermal printer, without the browser print box.
  if (parts[0] === 'print' && parts[1] === 'bill' && parts[2] && method === 'POST' && parts.length === 3) {
    need(user, 'sell.use');
    requireApp('pos');
    const bill = billDetails(parts[2]);
    if (!bill.number) fail(400, 'Close the bill before printing it.');
    const settings = settingsObject();
    if (!String(settings.printer_name || '').trim()) fail(400, 'No receipt printer is set. Type the printer name in Shop settings.');
    try {
      await sendToPrinter(buildBillEscpos(bill, settings, { duplicate: !!body.duplicate }), settings.printer_name);
    } catch (err) {
      fail(400, err.message);
    }
    audit(user, 'receipt_printed', 'bill', bill.id, {
      number: bill.number,
      duplicate: !!body.duplicate,
      printer: settings.printer_name,
    });
    return { ok: true, printed: true };
  }

  if (path === '/print/test' && method === 'POST') {
    need(user, 'settings.manage');
    const settings = settingsObject();
    if (!String(settings.printer_name || '').trim()) fail(400, 'No receipt printer is set. Type the printer name in Shop settings.');
    try {
      await sendToPrinter(buildTestEscpos(settings), settings.printer_name);
    } catch (err) {
      fail(400, err.message);
    }
    return { ok: true };
  }

  // A voucher copy can be printed again. The code stays single use.
  if (parts[0] === 'print' && parts[1] === 'voucher' && parts[2] && method === 'POST' && parts.length === 3) {
    need(user, 'sell.use');
    requireApp('pos');
    const code = String(parts[2]).trim().toUpperCase();
    const voucher = db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(code);
    if (!voucher) fail(404, 'Voucher not found.');
    const settings = settingsObject();
    if (!String(settings.printer_name || '').trim()) fail(400, 'No receipt printer is set. Type the printer name in Shop settings.');
    const source = voucher.source_bill_id
      ? db.prepare('SELECT number FROM bills WHERE id = ?').get(voucher.source_bill_id)
      : null;
    try {
      await sendToPrinter(
        buildVoucherEscpos(voucher, settings, { duplicate: !!body.duplicate, sourceNumber: source ? source.number : '' }),
        settings.printer_name
      );
    } catch (err) {
      fail(400, err.message);
    }
    audit(user, 'voucher_printed', 'voucher', voucher.code, { duplicate: !!body.duplicate, printer: settings.printer_name });
    return { ok: true, printed: true };
  }

  /* -------------------------------- sync ---------------------------------- */
  // Placeholder endpoint, ready for the cloud phase. Returns the unsynced queue.
  if (path === '/sync/pending' && method === 'GET') {
    need(user, 'settings.manage');
    const rows = db.prepare('SELECT * FROM op_log WHERE synced_at IS NULL ORDER BY seq LIMIT 500').all();
    return { device: deviceId(), count: rows.length, ops: rows };
  }

  // The shop network address. A second till on the same network opens this address.
  if (path === '/network' && method === 'GET') {
    need(user, 'settings.manage');
    const addresses = [];
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a && a.family === 'IPv4' && !a.internal) addresses.push(a.address);
      }
    }
    const port = Number(process.env.PORT || 3001);
    return {
      port,
      addresses,
      url: addresses.length ? 'http://' + addresses[0] + ':' + port : '',
      till: currentTill(),
    };
  }

  fail(404, 'Unknown API route: ' + method + ' ' + path);
}

function totpUri(username, secret, issuer) {
  const label = encodeURIComponent((issuer || 'Shop') + ':' + username);
  const params = new URLSearchParams({ secret, issuer: issuer || 'Shop', algorithm: 'SHA1', digits: '6', period: '30' });
  return 'otpauth://totp/' + label + '?' + params.toString();
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
