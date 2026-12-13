import {
  db,
  tx,
  audit,
  logOp,
  addStockMove,
  stockOnHand,
  nextBillNumber,
  getSetting,
  getNumber,
  setSetting,
  deviceId,
  nextSkuCode,
  DEFAULT_SETTINGS,
  tenantContext,
  tenantApps,
  tenantFields,
} from './db.js';
import {
  costCode,
  csvEscape,
  hashPin,
  moneyString,
  newId,
  nowIso,
  parseMoney,
  randomCode,
  totpWindowMatch,
} from './util.js';

const RANK = { cashier: 1, manager: 2, admin: 3 };

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new HttpError(status, message);
}

function need(user, role = 'cashier') {
  if (!user) fail(401, 'Please log in.');
  if (RANK[user.role] < RANK[role]) fail(403, 'Your role cannot do this.');
  return user;
}

/* --------------------------------- helpers -------------------------------- */

function setting(key) {
  return getSetting(key);
}

function settingsObject() {
  const out = {};
  const rows = db.prepare('SELECT key, value FROM settings').all();
  for (const r of rows) {
    if (r.key === 'device_id') continue;
    out[r.key] = r.value;
  }
  return out;
}

function checkApproval(code, action, user) {
  if (!code) fail(400, 'An approval code is needed.');
  const candidates = db
    .prepare("SELECT * FROM users WHERE role IN ('admin','manager') AND active = 1 AND totp_secret IS NOT NULL")
    .all();
  for (const c of candidates) {
    if (!totpWindowMatch(c.totp_secret, code)) continue;
    const used = db.prepare('SELECT id FROM approvals WHERE code = ? AND user_id = ?').get(String(code), c.id);
    if (used) fail(400, 'That code was already used. Ask for a new one.');
    db.prepare('INSERT INTO approvals (id, code, user_id, action, used_at) VALUES (?,?,?,?,?)').run(
      newId('apv'),
      String(code),
      c.id,
      action,
      nowIso()
    );
    audit(user, 'approval_used', 'action', action, { approved_by: c.name });
    return c;
  }
  fail(400, 'Approval code is not valid.');
}

function publicUser(user) {
  return { id: user.id, name: user.name, username: user.username, role: user.role, scope: user.scope || 'tenant' };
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
    cost_code: costCode(row.cost, setting('cost_cipher')),
  };
  if (user && user.role === 'admin') out.cost = row.cost;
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
}

function effectiveDiscount(bill, override) {
  if (override === undefined || override === null || override === '') return bill.discount_pct;
  const pct = Number(override);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) fail(400, 'Discount must be between 0 and 100.');
  return pct;
}

function addLine(bill, { sku, description, qty, marked_price, discount_pct, selling_price, cost_snapshot, kind }) {
  const pct = Number(discount_pct) || 0;
  const marked = marked_price || 0;
  const selling = selling_price === undefined ? Math.round(marked * (1 - pct / 100)) : selling_price;
  const id = newId('ln');
  db.prepare(
    `INSERT INTO bill_lines (id, bill_id, sku_id, description, qty, marked_price, discount_pct, discount_amount, selling_price, cost_snapshot, kind, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(
    id,
    bill.id,
    sku ? sku.id : null,
    description,
    qty,
    marked,
    pct,
    marked - selling,
    selling,
    cost_snapshot || 0,
    kind || 'sale',
    nowIso()
  );
  recalcBill(bill.id);
  return id;
}

/* ---------------------------------- api ----------------------------------- */

export async function handleApi(req, res, url, body, user) {
  const path = url.pathname.replace(/^\/api/, '');
  const parts = path.split('/').filter(Boolean);
  const method = req.method;

  /* ------------------------------ auth ----------------------------------- */
  if (path === '/login' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    const pin = String(body.pin || '').trim();
    const row = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
    const { verifyPin } = await import('./util.js');
    if (!row || !verifyPin(pin, row.pin_hash)) fail(401, 'Wrong username or PIN.');
    const token = newId('ses') + randomCode(10, 'abcdefghijkmnpqrstuvwxyz23456789');
    db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?,?,?)').run(token, row.id, nowIso());
    audit(row, 'login', 'user', row.id, { device: getSetting('device_code') });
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
    return {
      user: user ? publicUser(user) : null,
      scope: user ? 'tenant' : null,
      settings: settingsObject(),
      tenant: {
        id: ctx.tenant.id,
        name: ctx.tenant.name,
        code: ctx.tenant.code,
        status: ctx.tenant.status,
        pos_title: String(tenantSettings(ctx.tenant).pos_title || ''),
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

  // A suspended tenant loses its shop apps. The super admin can turn it back on.
  if (user) {
    const ctx = shopContext();
    if (ctx.tenant.status === 'suspended') {
      fail(403, 'This business is suspended. Ask the platform admin to turn it on.');
    }
  }

  /* ---------------------------- item types -------------------------------- */
  if (path === '/item-types' && method === 'GET') {
    need(user);
    requireApp('inventory');
    return db
      .prepare('SELECT * FROM item_types ORDER BY name')
      .all()
      .map((t) => ({ ...t, sizes: JSON.parse(t.sizes), exchangeable: !!t.exchangeable }));
  }

  if (path === '/item-types' && method === 'POST') {
    need(user, 'admin');
    const name = String(body.name || '').trim();
    if (!name) fail(400, 'Name is needed.');
    const sizes = (Array.isArray(body.sizes) ? body.sizes : String(body.sizes || '').split(','))
      .map((s) => String(s).trim())
      .filter(Boolean);
    if (!sizes.length) fail(400, 'At least one size is needed.');
    const id = newId('itp');
    db.prepare(
      'INSERT INTO item_types (id, name, sizes, exchangeable, created_at, updated_at) VALUES (?,?,?,?,?,?)'
    ).run(id, name, JSON.stringify(sizes), body.exchangeable === false ? 0 : 1, nowIso(), nowIso());
    logOp('item_type', id, 'insert', { name, sizes });
    audit(user, 'item_type_created', 'item_type', id, { name });
    return { id };
  }

  if (parts[0] === 'item-types' && parts[1] && method === 'PATCH') {
    need(user, 'admin');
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
    db.prepare('UPDATE item_types SET name = ?, sizes = ?, exchangeable = ?, updated_at = ? WHERE id = ?').run(
      name,
      sizes,
      exch,
      nowIso(),
      t.id
    );
    return { ok: true };
  }

  /* ----------------------------- products --------------------------------- */
  if (path === '/products' && method === 'GET') {
    need(user);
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
      if (user.role !== 'admin') delete row.cost;
      return row;
    });
  }

  if (path === '/products' && method === 'POST') {
    need(user, 'manager');
    const shop = requireApp('inventory');
    const fieldErrors = customFieldErrors(body.custom || {}, shop.tenant.id);
    if (fieldErrors.length) fail(400, fieldErrors.join(' '));
    const type = db.prepare('SELECT * FROM item_types WHERE id = ?').get(String(body.item_type_id || ''));
    if (!type) fail(400, 'Pick an item type.');
    const cost = parseMoney(body.cost);
    let marked = parseMoney(body.marked_price);
    if (!marked && body.target_price) {
      marked = Math.round(parseMoney(body.target_price) * getNumber('marked_multiplier', 1.25));
    }
    if (marked <= 0) fail(400, 'Enter a marked price or a target price.');
    // A size is only stocked when pieces are entered for it. 0 pieces makes no SKU.
    const sizes = (Array.isArray(body.sizes) ? body.sizes : [])
      .map((s) => ({ size: String(s.size || '').trim(), qty: Math.max(0, Math.round(Number(s.qty) || 0)) }))
      .filter((s) => s.size && s.qty > 0);
    if (!sizes.length) fail(400, 'Add at least one size with pieces. A size with 0 pieces is not stock.');
    const productId = newId('prd');

    return tx(() => {
      db.prepare(
        `INSERT INTO products (id, item_type_id, brand, origin, material, custom_name, cost, marked_price, custom, created_at, updated_at, device_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        productId,
        type.id,
        body.brand || '',
        body.origin || '',
        body.material || '',
        body.custom_name || '',
        cost,
        marked,
        JSON.stringify(body.custom || {}),
        nowIso(),
        nowIso(),
        deviceId()
      );
      logOp('product', productId, 'insert', { item_type_id: type.id, cost, marked_price: marked });

      const grId = newId('gr');
      const hasQty = sizes.some((s) => Number(s.qty) > 0);
      if (hasQty && body.supplier) {
        db.prepare('INSERT INTO goods_receipts (id, supplier, invoice_no, received_on, created_by, created_at) VALUES (?,?,?,?,?,?)').run(
          grId,
          body.supplier,
          body.invoice_no || '',
          nowIso().slice(0, 10),
          user.id,
          nowIso()
        );
      }

      const created = [];
      for (const s of sizes) {
        const size = s.size;
        // The sequential code is also the SKU primary key.
        const code = nextSkuCode();
        const skuId = code;
        db.prepare('INSERT INTO skus (id, product_id, size, code, created_at, updated_at, device_id) VALUES (?,?,?,?,?,?,?)').run(
          skuId,
          productId,
          size,
          code,
          nowIso(),
          nowIso(),
          deviceId()
        );
        logOp('sku', skuId, 'insert', { product_id: productId, size, code });
        addStockMove({ sku_id: skuId, qty: s.qty, kind: 'receive', reason: body.supplier ? 'goods_receipt' : null, user_id: user.id });
        created.push({ id: skuId, code, size, qty: s.qty });
      }
      audit(user, 'product_created', 'product', productId, { name: body.custom_name, marked, cost });
      return { id: productId, skus: created };
    });
  }

  /* -------------------------------- skus ---------------------------------- */
  if (path === '/skus' && method === 'GET') {
    need(user);
    requireApp('inventory');
    const raw = String(url.searchParams.get('q') || '').trim();
    const q = '%' + raw.toLowerCase() + '%';
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, s.product_id, p.custom_name, p.brand, p.material, p.marked_price, p.cost,
                t.name AS item_type, t.exchangeable, t.id AS item_type_id
           FROM skus s
           JOIN products p ON p.id = s.product_id
           JOIN item_types t ON t.id = p.item_type_id
          WHERE upper(s.code) LIKE upper(?) OR lower(p.custom_name) LIKE ? OR lower(p.brand) LIKE ?
                OR lower(p.material) LIKE ? OR lower(t.name) LIKE ? OR lower(s.size) LIKE ?
          ORDER BY p.custom_name, s.size
          LIMIT 100`
      )
      .all(q, q, q, q, q, q);
    return rows.map((r) => decorateSku(r, user));
  }

  if (path === '/sku-by-code' && method === 'GET') {
    need(user);
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const row = db.prepare('SELECT id FROM skus WHERE upper(code) = ?').get(code);
    if (!row) fail(404, 'No item with that code.');
    return skuRow(row.id, user);
  }

  /* -------------------------------- stock --------------------------------- */
  if (path === '/stock/adjust' && method === 'POST') {
    need(user, 'manager');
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
    if (!delta && !made) return { sku: skuRow(sku.id, user), qty: current, changed: false };

    const reason = String(body.reason || 'correction');
    const note = String(body.note || '').trim();
    tx(() => {
      if (delta) {
        addStockMove({ sku_id: sku.id, qty: delta, kind: 'adjustment', reason: note ? reason + ': ' + note : reason, user_id: user.id });
      }
      audit(user, 'stock_adjust', 'sku', sku.id, { delta, reason, note });
    });
    return { sku: skuRow(sku.id, user), qty: stockOnHand(sku.id), changed: !!delta };
  }

  if (path === '/stock/moves' && method === 'GET') {
    need(user);
    const skuId = String(url.searchParams.get('sku_id') || '');
    return db
      .prepare(
        `SELECT m.*, u.name AS user_name FROM stock_moves m LEFT JOIN users u ON u.id = m.user_id
          WHERE m.sku_id = ? ORDER BY m.created_at DESC LIMIT 100`
      )
      .all(skuId);
  }

  if (path === '/stock/import' && method === 'POST') {
    need(user, 'manager');
    const lines = String(body.csv || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) fail(400, 'The CSV is empty.');
    const header = lines[0].toLowerCase().split(',').map((h) => h.trim());
    const idx = (name) => header.indexOf(name);
    const colCode = idx('sku_code');
    const colType = idx('item_type');
    const colName = idx('custom_name');
    const colSize = idx('size');
    const colCost = idx('cost');
    const colMarked = idx('marked_price');
    const colQty = idx('quantity');
    if (colType < 0 || colName < 0 || colSize < 0 || colQty < 0) {
      fail(400, 'The CSV needs the columns: item_type, custom_name, size, quantity. Optional: cost, marked_price, sku_code.');
    }
    let created = 0;
    let added = 0;
    const errors = [];
    tx(() => {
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
        let type = db.prepare("SELECT * FROM item_types WHERE lower(name) = lower(?)").get(typeName || 'Trousers');
        if (!type) {
          const id = newId('itp');
          db.prepare('INSERT INTO item_types (id, name, sizes, exchangeable, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(
            id,
            typeName || 'Trousers',
            JSON.stringify([size]),
            1,
            nowIso(),
            nowIso()
          );
          type = db.prepare('SELECT * FROM item_types WHERE id = ?').get(id);
        }
        const marked = parseMoney(cells[colMarked] || 0);
        const cost = parseMoney(cells[colCost] || 0);
        let code = colCode >= 0 ? String(cells[colCode] || '').trim().toUpperCase() : '';
        let sku = code ? db.prepare('SELECT * FROM skus WHERE upper(code) = ?').get(code) : null;
        if (!sku) {
          const productId = newId('prd');
          db.prepare(
            `INSERT INTO products (id, item_type_id, custom_name, cost, marked_price, custom, created_at, updated_at, device_id)
             VALUES (?,?,?,?,?,?,?,?,?)`
          ).run(productId, type.id, name, cost, marked || Math.round(cost * getNumber('marked_multiplier', 1.25)), '{}', nowIso(), nowIso(), deviceId());
          const finalCode =
            code && !db.prepare('SELECT id FROM skus WHERE upper(code) = upper(?)').get(code) ? code : nextSkuCode();
          const skuId = finalCode;
          db.prepare('INSERT INTO skus (id, product_id, size, code, created_at, updated_at, device_id) VALUES (?,?,?,?,?,?,?)').run(
            skuId,
            productId,
            size,
            finalCode,
            nowIso(),
            nowIso(),
            deviceId()
          );
          logOp('sku', skuId, 'insert', { product_id: productId, size, code: finalCode });
          sku = { id: skuId };
          created++;
        }
        if (qty > 0) {
          addStockMove({ sku_id: sku.id, qty, kind: 'receive', reason: 'csv_import', user_id: user.id });
          added += qty;
        }
      }
      audit(user, 'stock_import', 'stock', null, { created, added, errors: errors.length });
    });
    return { created, added, errors };
  }

  /* ------------------------------- labels --------------------------------- */
  if (path === '/labels.csv' && method === 'GET') {
    need(user, 'manager');
    requireApp('labels');
    const cipher = setting('cost_cipher');
    const rows = db
      .prepare(
        `SELECT s.code, s.size, p.custom_name, p.material, p.origin, p.marked_price, p.cost, t.name AS item_type
           FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          ORDER BY p.custom_name, s.size`
      )
      .all();
    const header = ['schema_version', 'sku_code', 'barcode_value', 'barcode_type', 'custom_name', 'item_type', 'material', 'size', 'country_of_origin', 'marked_price', 'cost_code', 'copies'];
    const out = [header.join(',')];
    for (const r of rows) {
      const qty = stockOnHand(db.prepare('SELECT id FROM skus WHERE code = ?').get(r.code).id);
      out.push(
        [
          1,
          r.code,
          r.code,
          'CODE128',
          r.custom_name,
          r.item_type,
          r.material,
          r.size,
          r.origin,
          moneyString(r.marked_price),
          costCode(r.cost, cipher),
          Math.max(0, qty),
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    audit(user, 'label_export', 'labels', null, { rows: rows.length });
    return { csv: '\uFEFF' + out.join('\r\n'), filename: 'labels.csv' };
  }

  /* -------------------------------- bills --------------------------------- */
  // Label rows for the label app: one row per SKU, copies = stock on hand.
  if (path === '/labels/rows' && method === 'GET') {
    need(user);
    requireApp('labels');
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, p.custom_name, p.brand, p.material, p.origin, p.marked_price, p.cost, p.custom,
                t.name AS item_type,
                COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.sku_id = s.id),0) AS qty
           FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          ORDER BY p.custom_name, s.size`
      )
      .all();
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
      custom: JSON.parse(r.custom || '{}'),
    }));
  }

  if (path === '/bills' && method === 'GET') {
    need(user);
    requireApp('pos');
    const status = String(url.searchParams.get('status') || '').trim();
    const rows = status
      ? db.prepare('SELECT * FROM bills WHERE status = ? ORDER BY created_at DESC LIMIT 100').all(status)
      : db.prepare("SELECT * FROM bills WHERE status != 'open' ORDER BY created_at DESC LIMIT 100").all();
    return rows;
  }

  if (path === '/bills' && method === 'POST') {
    need(user);
    requireApp('pos');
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

  if (parts[0] === 'bills' && parts[1] && parts.length === 2 && method === 'GET') {
    need(user);
    const bill = billWithLines(parts[1]);
    bill.loyalty = db.prepare('SELECT * FROM loyalty_credits WHERE bill_id = ?').get(bill.id) || null;
    bill.vouchers = db.prepare('SELECT * FROM vouchers WHERE source_bill_id = ?').all(bill.id);
    const openedBy = db.prepare('SELECT name FROM users WHERE id = ?').get(bill.closed_by || bill.opened_by || '');
    bill.cashier = openedBy ? openedBy.name : null;
    return bill;
  }

  if (path === '/voucher' && method === 'GET') {
    need(user);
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
    need(user);
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const code = String(body.code || '').trim().toUpperCase();
    const qty = Math.max(1, Math.round(Number(body.qty) || 1));
    const sku = db.prepare('SELECT id FROM skus WHERE upper(code) = ?').get(code);
    if (!sku) fail(404, 'No item with code ' + code + '.');
    const item = skuRow(sku.id, user);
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
        cost_snapshot: item.cost || 0,
      });
    }
    recalcBill(bill.id);
    return { bill: billWithLines(bill.id), item };
  }

  // change a line
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'lines' && parts[3] && method === 'PATCH') {
    need(user);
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
      const pct = line.marked_price > 0 ? Math.round(((line.marked_price - selling) / line.marked_price) * 10000) / 100 : 0;
      db.prepare('UPDATE bill_lines SET selling_price = ?, discount_pct = ?, discount_amount = ? WHERE id = ?').run(
        selling,
        pct,
        line.marked_price - selling,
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
    need(user);
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    db.prepare('DELETE FROM bill_lines WHERE id = ? AND bill_id = ?').run(parts[3], bill.id);
    recalcBill(bill.id);
    return billWithLines(bill.id);
  }

  // whole-bill discount
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'discount' && method === 'POST') {
    need(user);
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const pct = effectiveDiscount(bill, body.discount_pct);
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
    need(user);
    const bill = getBillOrFail(parts[1]);
    const next = String(body.status || '');
    if (!['open', 'held', 'discarded'].includes(next)) fail(400, 'Unknown status.');
    if (next === 'discarded' && bill.status === 'closed') fail(400, 'A closed bill cannot be discarded.');
    db.prepare('UPDATE bills SET status = ?, label = COALESCE(?, label), updated_at = ? WHERE id = ?').run(
      next === 'discarded' ? 'void' : next,
      body.label || null,
      nowIso(),
      bill.id
    );
    return billWithLines(bill.id);
  }

  // redeem voucher or loyalty credit
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'redeem' && method === 'POST') {
    need(user);
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const code = String(body.code || '').trim().toUpperCase();
    const voucher = db.prepare('SELECT * FROM vouchers WHERE upper(code) = ?').get(code);
    const loyalty = voucher ? null : db.prepare('SELECT * FROM loyalty_credits WHERE upper(code) = ?').get(code);
    if (!voucher && !loyalty) fail(404, 'No voucher or credit with that code.');

    // Vouchers and credits cannot stack: one code per bill.
    const creditsOnBill = db.prepare("SELECT COUNT(*) AS c FROM bill_lines WHERE bill_id = ? AND kind = 'credit'").get(bill.id);
    if (Number(creditsOnBill.c) > 0) fail(400, 'This bill already has a voucher or credit. Only one is allowed.');

    const current = db
      .prepare("SELECT COALESCE(SUM(selling_price * qty),0) AS t FROM bill_lines WHERE bill_id = ? AND kind = 'sale'")
      .get(bill.id).t;
    const value = voucher ? voucher.amount : loyalty.amount;
    if (voucher && voucher.status !== 'issued') fail(400, 'This voucher was already used.');
    if (loyalty && loyalty.status !== 'issued') fail(400, 'This credit was already used.');
    if (current < value) {
      fail(400, 'The bill must be at least ' + moneyString(value) + ' before the credit. Now ' + moneyString(current) + '.');
    }
    addLine(bill, {
      sku: null,
      description: (voucher ? 'Voucher ' : 'Loyalty credit ') + code,
      qty: 1,
      marked_price: 0,
      discount_pct: 0,
      selling_price: -value,
      kind: 'credit',
    });
    // mark used only when the bill closes
    db.prepare('UPDATE bills SET note = COALESCE(note, ?) WHERE id = ?').run('credit:' + code, bill.id);
    return billWithLines(bill.id);
  }

  // close bill: payment, stock, receipt, loyalty
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'close' && method === 'POST') {
    need(user);
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
    if (!lines.length) fail(400, 'The bill has no items.');
    const totals = recalcBill(bill.id);
    if (totals.total < 0) fail(400, 'The bill total cannot be negative. Add items or issue a voucher.');

    const payments = Array.isArray(body.payments) && body.payments.length
      ? body.payments.map((p) => ({ method: String(p.method || 'cash'), amount: parseMoney(p.amount) }))
      : [{ method: String(body.method || 'cash'), amount: totals.total }];
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    if (totals.total > 0 && paid < totals.total) fail(400, 'Payment is less than the total.');

    const number = nextBillNumber();
    const closedAt = nowIso();
    return tx(() => {
      for (const line of lines) {
        if (!line.sku_id) continue;
        const onHand = stockOnHand(line.sku_id);
        const needed = line.qty;
        const delta = line.kind === 'return' ? needed : -needed;
        if (delta < 0 && onHand + delta < 0) {
          const sku = db.prepare('SELECT code FROM skus WHERE id = ?').get(line.sku_id);
          fail(400, 'Not enough stock for ' + (sku ? sku.code : line.sku_id) + '.');
        }
        addStockMove({
          sku_id: line.sku_id,
          qty: delta,
          kind: line.kind === 'return' ? 'return' : 'sale',
          bill_id: bill.id,
          user_id: user.id,
        });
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
      // mark redeemed vouchers / credits
      for (const line of lines) {
        if (line.kind !== 'credit') continue;
        const m = /(Voucher|Loyalty credit)\s+([A-Z0-9]+)/i.exec(line.description);
        if (!m) continue;
        const code = m[2].toUpperCase();
        if (/voucher/i.test(m[1])) {
          db.prepare("UPDATE vouchers SET status = 'redeemed', redeemed_bill_id = ?, redeemed_at = ? WHERE upper(code) = ? AND status = 'issued'").run(
            bill.id,
            closedAt,
            code
          );
        } else {
          db.prepare(
            "UPDATE loyalty_credits SET status = 'redeemed', redeemed_bill_id = ?, redeemed_at = ? WHERE upper(code) = ? AND status = 'issued'"
          ).run(bill.id, closedAt, code);
        }
      }

      let loyaltyAmount = 0;
      if (bill.kind === 'sale' && totals.total > 0) {
        const pct = getNumber('loyalty_pct', 5);
        loyaltyAmount = Math.floor((totals.total * pct) / 100 / 100) * 100;
        if (loyaltyAmount > 0) {
          const code = randomCode(8);
          db.prepare(
            'INSERT INTO loyalty_credits (id, code, bill_id, amount, status, created_at) VALUES (?,?,?,?,?,?)'
          ).run(newId('loy'), code, bill.id, loyaltyAmount, 'issued', closedAt);
        }
      }

      db.prepare(
        "UPDATE bills SET status = 'closed', number = ?, closed_by = ?, closed_at = ?, updated_at = ?, loyalty_amount = ? WHERE id = ?"
      ).run(number, user.id, closedAt, closedAt, loyaltyAmount, bill.id);
      logOp('bill', bill.id, 'close', { number, total: totals.total });
      audit(user, 'bill_closed', 'bill', bill.id, { number, total: totals.total, payments });
      return { bill: billWithLines(bill.id), change: paid - totals.total, loyalty: loyaltyAmount };
    });
  }

  // void a closed bill
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'void' && method === 'POST') {
    need(user, 'manager');
    const bill = getBillOrFail(parts[1]);
    if (bill.status !== 'closed') fail(400, 'Only a closed bill can be voided.');
    checkApproval(body.approval, 'void', user);
    const reason = String(body.reason || '').trim();
    if (!reason) fail(400, 'A reason is needed.');
    return tx(() => {
      const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
      for (const line of lines) {
        if (!line.sku_id) continue;
        const delta = line.kind === 'return' ? -line.qty : line.qty;
        addStockMove({ sku_id: line.sku_id, qty: delta, kind: 'void', reason, bill_id: bill.id, user_id: user.id });
      }
      // restore credits used on this bill
      db.prepare("UPDATE vouchers SET status = 'issued', redeemed_bill_id = NULL, redeemed_at = NULL WHERE redeemed_bill_id = ?").run(bill.id);
      db.prepare("UPDATE loyalty_credits SET status = 'issued', redeemed_bill_id = NULL, redeemed_at = NULL WHERE redeemed_bill_id = ?").run(bill.id);
      db.prepare("UPDATE loyalty_credits SET status = 'void' WHERE bill_id = ? AND status = 'issued'").run(bill.id);
      db.prepare("UPDATE bills SET status = 'void', updated_at = ? WHERE id = ?").run(nowIso(), bill.id);
      logOp('bill', bill.id, 'void', { reason });
      audit(user, 'bill_void', 'bill', bill.id, { reason });
      return billWithLines(bill.id);
    });
  }

  // start a return from the original receipt
  if (path === '/returns' && method === 'POST') {
    need(user);
    requireApp('pos');
    const key = String(body.bill_number || body.code || '').trim().toUpperCase();
    const original = db
      .prepare("SELECT * FROM bills WHERE status = 'closed' AND (upper(number) = ? OR upper(id) = ?)")
      .get(key, key);
    if (!original) fail(404, 'No closed bill with that number.');
    const days = getNumber('exchange_days', 4);
    const ageDays = (Date.now() - new Date(original.closed_at).getTime()) / 86400000;
    if (ageDays > days) fail(400, 'The exchange window of ' + days + ' days has passed.');
    if (original.kind !== 'sale') fail(400, 'That bill is not a sale.');
    const id = newId('bil');
    db.prepare(
      `INSERT INTO bills (id, kind, status, original_bill_id, opened_by, discount_pct, device_id, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).run(id, 'return', 'open', original.id, user.id, 0, deviceId(), nowIso(), nowIso());
    audit(user, 'return_opened', 'bill', id, { original: original.number });
    const originalBill = billWithLines(original.id);
    // Tell the screen which pieces already came back on an earlier return.
    for (const line of originalBill.lines) {
      line.returned_qty = line.sku_id
        ? Number(
            db
              .prepare(
                `SELECT COALESCE(SUM(l.qty),0) AS q FROM bill_lines l JOIN bills b ON b.id = l.bill_id
                  WHERE b.kind = 'return' AND b.original_bill_id = ? AND b.status = 'closed'
                    AND l.kind = 'return' AND l.sku_id = ?`
              )
              .get(original.id, line.sku_id).q
          )
        : 0;
    }
    return { bill: billWithLines(id), original: originalBill };
  }

  // add a returned piece at the price paid
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'return-line' && method === 'POST') {
    need(user);
    const bill = getBillOrFail(parts[1]);
    validateNotClosed(bill);
    if (bill.kind !== 'return') fail(400, 'Not a return bill.');
    checkApproval(body.approval, 'return', user);
    const originalLine = db
      .prepare("SELECT l.* FROM bill_lines l WHERE l.id = ? AND l.bill_id = ? AND l.kind = 'sale'")
      .get(String(body.line_id || ''), bill.original_bill_id);
    if (!originalLine) fail(404, 'That line is not on the original bill.');
    if (body.checklist_ok !== true) fail(400, 'The approval checklist must be ticked.');
    if (originalLine.sku_id) {
      const sku = db
        .prepare('SELECT s.id, t.exchangeable FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id WHERE s.id = ?')
        .get(originalLine.sku_id);
      if (sku && !sku.exchangeable) fail(400, 'This item type cannot be exchanged.');
    }
    addLine(bill, {
      sku: originalLine.sku_id ? { id: originalLine.sku_id } : null,
      description: 'RETURN · ' + originalLine.description,
      qty: originalLine.qty,
      marked_price: originalLine.marked_price,
      discount_pct: originalLine.discount_pct,
      selling_price: -originalLine.selling_price,
      cost_snapshot: originalLine.cost_snapshot,
      kind: 'return',
    });
    recalcBill(bill.id);
    return billWithLines(bill.id);
  }

  // turn a return into a voucher
  if (parts[0] === 'bills' && parts[1] && parts[2] === 'voucher' && method === 'POST') {
    need(user);
    const bill = getBillOrFail(parts[1]);
    if (bill.kind !== 'return') fail(400, 'Only a return can issue a voucher.');
    validateNotClosed(bill);
    const lines = db.prepare('SELECT * FROM bill_lines WHERE bill_id = ?').all(bill.id);
    const positive = lines.filter((l) => l.kind === 'sale').length;
    if (positive) fail(400, 'This return has new items. Close it as an exchange.');
    const amount = lines.reduce((s, l) => s + l.selling_price * l.qty, 0);
    if (amount >= 0) fail(400, 'There is nothing to credit.');
    const value = Math.abs(amount);
    const code = randomCode(8);
    return tx(() => {
      const number = nextBillNumber();
      for (const line of lines) {
        if (line.sku_id) addStockMove({ sku_id: line.sku_id, qty: line.qty, kind: 'return', bill_id: bill.id, user_id: user.id });
      }
      db.prepare('INSERT INTO vouchers (id, code, amount, status, source_bill_id, created_at) VALUES (?,?,?,?,?,?)').run(
        newId('vch'),
        code,
        value,
        'issued',
        bill.id,
        nowIso()
      );
      db.prepare("UPDATE bills SET status = 'closed', number = ?, closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ?").run(
        number,
        user.id,
        nowIso(),
        nowIso(),
        bill.id
      );
      audit(user, 'voucher_issued', 'voucher', code, { amount: value, bill: number });
      return { bill: billWithLines(bill.id), voucher: { code, amount: value } };
    });
  }

  if (path === '/vouchers' && method === 'GET') {
    need(user);
    requireApp('pos');
    return db
      .prepare("SELECT * FROM vouchers WHERE status = 'issued' ORDER BY created_at DESC LIMIT 200")
      .all();
  }

  /* ------------------------------ reports --------------------------------- */
  if (path === '/reports/day' && method === 'GET') {
    // keep the day report below in sync with the daily cash report FR-SHF-01
    need(user);
    const day = String(url.searchParams.get('date') || new Date().toISOString().slice(0, 10));
    const bills = db
      .prepare("SELECT * FROM bills WHERE status = 'closed' AND kind = 'sale' AND substr(closed_at,1,10) = ?")
      .all(day);
    const payments = db
      .prepare(
        `SELECT p.method, SUM(p.amount) AS amount FROM payments p JOIN bills b ON b.id = p.bill_id
          WHERE b.status = 'closed' AND substr(b.closed_at,1,10) = ? GROUP BY p.method`
      )
      .all(day);
    const pieces = db
      .prepare(
        `SELECT COALESCE(SUM(l.qty),0) AS pieces, COALESCE(SUM(l.selling_price * l.qty),0) AS revenue
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE b.status = 'closed' AND b.kind = 'sale' AND l.kind = 'sale' AND substr(b.closed_at,1,10) = ?`
      )
      .get(day);
    const discounts = db
      .prepare(
        `SELECT COALESCE(SUM(l.discount_amount * l.qty),0) AS d FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE b.status = 'closed' AND b.kind = 'sale' AND l.kind = 'sale' AND substr(b.closed_at,1,10) = ?`
      )
      .get(day);
    const vouchersIssued = db
      .prepare("SELECT COALESCE(SUM(amount),0) AS v FROM vouchers WHERE substr(created_at,1,10) = ?")
      .get(day).v;
    const byType = db
      .prepare(
        `SELECT t.name AS item_type, SUM(l.qty) AS pieces, SUM(l.selling_price * l.qty) AS revenue
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
           JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          WHERE b.status = 'closed' AND b.kind = 'sale' AND l.kind = 'sale' AND substr(b.closed_at,1,10) = ?
          GROUP BY t.name ORDER BY revenue DESC`
      )
      .all(day);
    const cash = payments.find((p) => p.method === 'cash');
    return {
      date: day,
      bills: bills.length,
      total: bills.reduce((s, b) => s + b.total, 0),
      cash: cash ? cash.amount : 0,
      card: payments.find((p) => p.method === 'card')?.amount || 0,
      pieces: pieces.pieces,
      revenue: pieces.revenue,
      discounts: discounts.d,
      vouchers_issued: vouchersIssued,
      by_type: byType,
      bills_list: bills,
    };
  }

  if (path === '/reports/stock' && method === 'GET') {
    need(user);
    requireApp('inventory');
    const rows = db
      .prepare(
        `SELECT s.id, s.code, s.size, p.custom_name, p.marked_price, p.cost, t.name AS item_type,
                COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.sku_id = s.id),0) AS qty
           FROM skus s JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          ORDER BY t.name, p.custom_name, s.size`
      )
      .all();
    const low = getNumber('low_stock', 3);
    return rows.map((r) => ({
      ...r,
      cost_code: costCode(r.cost, setting('cost_cipher')),
      cost: user.role === 'admin' ? r.cost : undefined,
      low: r.qty <= low,
      value: r.qty * r.cost,
    }));
  }

  if (path === '/reports/audit' && method === 'GET') {
    need(user, 'manager');
    return db.prepare('SELECT * FROM audit_log ORDER BY at DESC LIMIT 200').all();
  }

  /* ------------------------------- users ---------------------------------- */
  // Any shop user can change their own name and PIN.
  if (path === '/users/me/profile' && method === 'POST') {
    need(user);
    const name = String(body.name || '').trim();
    if (!name) fail(400, 'A name is needed.');
    db.prepare('UPDATE users SET name = ?, updated_at = ? WHERE id = ?').run(name.slice(0, 80), nowIso(), user.id);
    audit(user, 'profile_changed', 'user', user.id, { name });
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    return { user: publicUser({ ...row, scope: 'tenant' }) };
  }

  if (path === '/users/me/pin' && method === 'POST') {
    need(user);
    const { verifyPin } = await import('./util.js');
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!verifyPin(String(body.current_pin || '').trim(), current.pin_hash)) fail(400, 'The current PIN is wrong.');
    const pin = String(body.pin || '').trim();
    if (pin.length < 4) fail(400, 'The new PIN needs at least 4 digits.');
    db.prepare('UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?').run(hashPin(pin), nowIso(), user.id);
    audit(user, 'pin_changed', 'user', user.id, { self: true });
    return { ok: true };
  }

  if (path === '/users' && method === 'GET') {
    need(user, 'admin');
    return db.prepare('SELECT id, username, name, role, active, totp_secret IS NOT NULL AS has_totp FROM users').all();
  }

  if (parts[0] === 'users' && parts[1] && parts[2] === 'pin' && method === 'POST') {
    need(user, 'admin');
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    const pin = String(body.pin || '').trim();
    if (pin.length < 4) fail(400, 'The PIN needs at least 4 digits.');
    db.prepare('UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?').run(hashPin(pin), nowIso(), target.id);
    audit(user, 'pin_changed', 'user', target.id, {});
    return { ok: true };
  }

  if (path === '/users' && method === 'POST') {
    need(user, 'admin');
    const username = String(body.username || '').trim().toLowerCase();
    if (!username) fail(400, 'A username is needed.');
    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) fail(400, 'That username is taken.');
    const id = newId('usr');
    const { randomSecret } = await import('./util.js');
    db.prepare(
      'INSERT INTO users (id, username, name, role, pin_hash, totp_secret, active, created_at, updated_at) VALUES (?,?,?,?,?,?,1,?,?)'
    ).run(
      id,
      username,
      body.name || username,
      ['admin', 'manager', 'cashier'].includes(body.role) ? body.role : 'cashier',
      hashPin(String(body.pin || '1234')),
      body.role === 'cashier' ? null : randomSecret(),
      nowIso(),
      nowIso()
    );
    return { id };
  }

  if (parts[0] === 'users' && parts[1] && parts[2] === 'totp' && method === 'POST' && parts.length === 3) {
    need(user, 'admin');
    const { randomSecret } = await import('./util.js');
    const secret = randomSecret();
    db.prepare('UPDATE users SET totp_secret = ?, updated_at = ? WHERE id = ?').run(secret, nowIso(), parts[1]);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    return { secret, uri: totpUri(target.username, secret, setting('business_name')) };
  }

  if (path === '/users/me/totp' && method === 'GET') {
    need(user, 'manager');
    const me = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!me.totp_secret) fail(400, 'You have no authenticator secret. Ask an Admin.');
    return { secret: me.totp_secret, uri: totpUri(me.username, me.totp_secret, setting('business_name')) };
  }

  /* ------------------------------ settings -------------------------------- */
  if (path === '/settings' && method === 'GET') {
    need(user, 'manager');
    return settingsObject();
  }

  if (path === '/settings' && method === 'PATCH') {
    need(user, 'admin');
    const allowed = Object.keys(DEFAULT_SETTINGS).filter((k) => !['device_id', 'bill_counter', 'device_code'].includes(k));
    const changed = {};
    for (const [k, v] of Object.entries(body || {})) {
      if (!allowed.includes(k)) continue;
      setSetting(k, String(v));
      changed[k] = String(v);
    }
    audit(user, 'settings_changed', 'settings', null, changed);
    return { settings: settingsObject() };
  }

  /* -------------------------------- sync ---------------------------------- */
  // Placeholder endpoint, ready for the cloud phase. Returns the unsynced queue.
  if (path === '/sync/pending' && method === 'GET') {
    need(user, 'admin');
    const rows = db.prepare('SELECT * FROM op_log WHERE synced_at IS NULL ORDER BY seq LIMIT 500').all();
    return { device: deviceId(), count: rows.length, ops: rows };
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
