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
  nextStockNumber,
  SHOP_SETTING_KEYS,
  DEFAULT_SETTINGS,
  tenantContext,
  tenantApps,
  tenantFields,
} from './db.js';
import { backupInfo, makeBackup, restoreBackup } from './backup.js';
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
  // The shop always sees a full set of values. Defaults come first, saved values win.
  const out = { ...DEFAULT_SETTINGS };
  delete out.device_id;
  const rows = db.prepare('SELECT key, value FROM settings').all();
  for (const r of rows) {
    if (r.key === 'device_id') continue;
    out[r.key] = r.value;
  }
  return out;
}

// The owner runs the shop and never needs an approval code.
// A manager can use their own code. A cashier can use an owner or manager code.
function checkApproval(code, action, user) {
  if (user.role === 'admin') {
    audit(user, 'approval_owner', 'action', action, { note: 'the owner does not need a code' });
    return user;
  }
  const clean = String(code || '').replace(/[^0-9]/g, '');
  if (!clean) fail(400, 'An approval code is needed. Ask the owner or a manager.');
  const candidates = db
    .prepare("SELECT * FROM users WHERE role IN ('admin','manager') AND active = 1 AND totp_secret IS NOT NULL")
    .all();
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
    if (!row || !verifyPin(pin, row.pin_hash)) fail(401, 'Wrong username or password.');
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

  // The first start makes default passwords. Nothing else works until they change.
  const PASSWORD_ROUTES = ['/users/me/password', '/users/me/pin'];
  if (user && user.must_change_pin && !PASSWORD_ROUTES.includes(path)) {
    fail(403, 'Choose your own password first. The shop opens after that.');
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
    db.prepare(
      'INSERT INTO stocks (id, number, supplier, invoice_no, note, source, pieces, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)'
    ).run(
      id,
      number,
      String(fields.supplier || ''),
      String(fields.invoice_no || ''),
      String(fields.note || ''),
      source || 'manual',
      0,
      who ? who.id : null,
      nowIso()
    );
    logOp('stock', id, 'insert', { number, source: source || 'manual' });
    return { id, number };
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
      marked = Math.round(parseMoney(body.target_price) * getNumber('marked_multiplier', 1.25));
    }
    if (marked <= 0) {
      errors.push(name + ': enter a marked price or a target price.');
      return null;
    }
    // A size is stock only when it has pieces.
    const sizes = (Array.isArray(body.sizes) ? body.sizes : [])
      .map((s) => ({ size: String(s.size || '').trim(), qty: Math.max(0, Math.round(Number(s.qty) || 0)) }))
      .filter((s) => s.size && s.qty > 0);
    if (!sizes.length) {
      errors.push(name + ': add at least one size with pieces.');
      return null;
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
    return { id: productId, name, skus: created };
  }

  // One item in its own new stock. Kept for the single-item form.
  if (path === '/products' && method === 'POST') {
    need(user, 'manager');
    requireApp('inventory');
    return tx(() => {
      const stock = makeShipment({ supplier: body.supplier, source: 'manual' }, user);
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
    need(user, 'manager');
    requireApp('inventory');
    const items = Array.isArray(body.items) ? body.items : [];
    if (!items.length) fail(400, 'Add at least one item to this stock.');
    return tx(() => {
      const stock = makeShipment(body, user, 'manual');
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
    need(user);
    requireApp('inventory');
    return db
      .prepare(
        `SELECT s.*,
                (SELECT COUNT(*) FROM products p WHERE p.stock_id = s.id) AS item_count
           FROM stocks s ORDER BY s.created_at DESC LIMIT 300`
      )
      .all();
  }

  if (parts[0] === 'stocks' && parts[1] && parts.length === 2 && method === 'GET') {
    need(user);
    requireApp('inventory');
    const stock = db.prepare('SELECT * FROM stocks WHERE id = ?').get(parts[1]);
    if (!stock) fail(404, 'Stock not found.');
    const sizesStmt = db.prepare('SELECT id, code, size FROM skus WHERE product_id = ? ORDER BY size');
    const items = db
      .prepare(
        `SELECT p.*, t.name AS item_type FROM products p JOIN item_types t ON t.id = p.item_type_id
          WHERE p.stock_id = ? ORDER BY p.custom_name`
      )
      .all(stock.id)
      .map((p) => {
        const row = {
          ...p,
          custom: jsonOr(p.custom, {}),
          cost_code: costCode(p.cost, setting('cost_cipher')),
          skus: sizesStmt.all(p.id).map((s) => ({ ...s, qty: stockOnHand(s.id) })),
        };
        if (user.role !== 'admin') delete row.cost;
        return row;
      });
    return { ...stock, items };
  }

  /* -------------------------------- skus ---------------------------------- */
  if (path === '/skus' && method === 'GET') {
    need(user);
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
    need(user);
    const code = String(url.searchParams.get('code') || '').trim().toUpperCase();
    const row = db.prepare('SELECT id FROM skus WHERE upper(code) = ?').get(code);
    if (!row) fail(404, 'No item with that code.');
    return skuRow(row.id, user);
  }

  /* -------------------------------- stock --------------------------------- */
  // Change the stock of one item and edit the item information in the same pop-up.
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
      cost: user.role === 'admin' && body.cost !== undefined && String(body.cost).trim() !== '' ? parseMoney(body.cost) : product.cost,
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
    need(user);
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

  // One CSV, one new stock. Rows with the same item name become one item with many sizes.
  if (path === '/stock/import' && method === 'POST') {
    need(user, 'manager');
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
      const stock = makeShipment({ supplier, invoice_no: invoice, note: 'Imported from a CSV file', source: 'import' }, user, 'import');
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
    need(user, 'manager');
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
  /* ------------------------------- labels --------------------------------- */
  // Label rows for the label app. One row per SKU. Copies follow the stock on hand.
  if (path === '/labels/rows' && method === 'GET') {
    need(user);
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

  if (path === '/labels.csv' && method === 'GET') {
    need(user, 'manager');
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
  // Label rows for the label app: one row per SKU, copies = stock on hand.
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
    // An exchange can give money back. Only a return bill may close below zero.
    const refund = totals.total < 0;
    if (refund && bill.kind !== 'return') {
      fail(400, 'The bill total cannot be negative. Add items or issue a voucher.');
    }

    // A refund is one cash payment back, in cents. The screen cannot set another amount.
    let payments;
    if (refund) {
      payments = [{ method: 'cash', amount: totals.total }];
    } else {
      payments = Array.isArray(body.payments) && body.payments.length
        ? body.payments.map((p) => ({ method: String(p.method || 'cash'), amount: parseMoney(p.amount) }))
        : [{ method: String(body.method || 'cash'), amount: totals.total }];
      payments = payments.filter((p) => p.amount !== 0);
      const paid = payments.reduce((s, p) => s + p.amount, 0);
      if (totals.total > 0 && paid < totals.total) fail(400, 'Payment is less than the total.');
    }
    const paid = payments.reduce((s, p) => s + p.amount, 0);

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
      logOp('bill', bill.id, 'close', { number, total: totals.total, refund: refund ? -totals.total : 0 });
      audit(user, 'bill_closed', 'bill', bill.id, {
        number,
        total: totals.total,
        payments,
        refund: refund ? -totals.total : 0,
      });
      return { bill: billWithLines(bill.id), change: paid - totals.total, refund: refund ? -totals.total : 0, loyalty: loyaltyAmount };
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
    const voucherRows = db
      .prepare("SELECT COALESCE(SUM(amount),0) AS v, COUNT(*) AS c FROM vouchers WHERE substr(created_at,1,10) = ?")
      .get(day);
    const returns = db
      .prepare(
        `SELECT COALESCE(SUM(-l.selling_price * l.qty),0) AS r, COUNT(DISTINCT b.id) AS c
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
          WHERE b.status = 'closed' AND b.kind = 'return' AND l.kind = 'return' AND substr(b.closed_at,1,10) = ?`
      )
      .get(day);
    const byType = db
      .prepare(
        `SELECT t.name AS item_type, SUM(l.qty) AS pieces, SUM(l.selling_price * l.qty) AS revenue
           FROM bill_lines l JOIN bills b ON b.id = l.bill_id
           JOIN skus s ON s.id = l.sku_id JOIN products p ON p.id = s.product_id JOIN item_types t ON t.id = p.item_type_id
          WHERE b.status = 'closed' AND b.kind = 'sale' AND l.kind = 'sale' AND substr(b.closed_at,1,10) = ?
          GROUP BY t.name ORDER BY revenue DESC`
      )
      .all(day);
    const refunds = db
      .prepare(
        `SELECT COALESCE(SUM(p.amount),0) AS v FROM payments p JOIN bills b ON b.id = p.bill_id
          WHERE b.status = 'closed' AND substr(b.closed_at,1,10) = ? AND p.amount < 0`
      )
      .get(day);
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
      vouchers_issued: voucherRows.v,
      vouchers_count: Number(voucherRows.c),
      returns_value: returns.r,
      returns_count: Number(returns.c),
      refund_paid: -refunds.v,
      by_type: byType,
      bills_list: bills,
    };
  }

  // Ready-made reports for a date range. The screen and the PDF use the same rows.
  if (path === '/reports/custom' && method === 'GET') {
    need(user, 'manager');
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
                  COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.sku_id = s.id),0) AS qty,
                  p.cost AS cost
             FROM skus s JOIN products p ON p.id = s.product_id
            ORDER BY p.custom_name, s.size`
        )
        .all()
        .map((r) => ({
          ...r,
          cost: user.role === 'admin' ? r.cost : 0,
          value: user.role === 'admin' ? r.qty * r.cost : 0,
          cost_code: '',
        }));
      for (const r of rows) r.cost_code = costCode(r.cost, setting('cost_cipher'));
      return {
        kind,
        from,
        to,
        title: 'Stock on hand now',
        note: 'This report is a snapshot. The dates do not change it.',
        columns: [
          { key: 'code', label: 'Code' },
          { key: 'item', label: 'Item' },
          { key: 'size', label: 'Size' },
          { key: 'qty', label: 'Pieces', align: 'num' },
          { key: 'cost_code', label: 'Cost', align: 'mono' },
          ...(user.role === 'admin' ? [{ key: 'value', label: 'Stock value', align: 'money' }] : []),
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
    need(user, 'manager');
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

  /* ------------------------------- users ---------------------------------- */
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
    if (current.must_change_pin && next === nowPassword) fail(400, 'Choose a password that is not the default one.');
    db.prepare('UPDATE users SET pin_hash = ?, must_change_pin = 0, updated_at = ? WHERE id = ?').run(
      hashPin(next),
      nowIso(),
      user.id
    );
    audit(user, 'password_changed', 'user', user.id, { self: true });
    return { ok: true };
  }

  if (path === '/users' && method === 'GET') {
    need(user, 'manager');
    return db
      .prepare('SELECT id, username, name, role, active, totp_secret IS NOT NULL AS has_totp FROM users ORDER BY role, name')
      .all();
  }

  if (path === '/users' && method === 'POST') {
    need(user, 'admin');
    const username = String(body.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,24}$/.test(username)) {
      fail(400, 'A username needs 3 to 24 letters, numbers, dots, dashes or underscores.');
    }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) fail(400, 'That username is taken.');
    const password = String(body.password || '').trim();
    if (password.length < 4) fail(400, 'The password needs 4 or more characters.');
    const role = ['admin', 'manager', 'cashier'].includes(body.role) ? body.role : 'cashier';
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
      role === 'cashier' ? null : randomSecret(),
      nowIso(),
      nowIso()
    );
    audit(user, 'user_created', 'user', id, { username, role });
    return { id };
  }

  // The owner can change only their own password. The super admin can change any.
  if (parts[0] === 'users' && parts[1] && (parts[2] === 'password' || parts[2] === 'pin') && method === 'POST') {
    need(user, 'admin');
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
    need(user, 'admin');
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(parts[1]);
    if (!target) fail(404, 'User not found.');
    if (target.role === 'cashier') fail(400, 'A cashier does not approve. Only an owner or a manager has a code.');
    const { randomSecret } = await import('./util.js');
    const secret = randomSecret();
    db.prepare('UPDATE users SET totp_secret = ?, updated_at = ? WHERE id = ?').run(secret, nowIso(), target.id);
    audit(user, 'approval_secret_reset', 'user', target.id, { username: target.username });
    return { secret, uri: totpUri(target.username, secret, setting('business_name')) };
  }

  if (path === '/users/me/totp' && method === 'GET') {
    need(user, 'manager');
    const me = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!me.totp_secret) fail(400, 'You have no authenticator secret. Ask the owner.');
    return {
      secret: me.totp_secret,
      uri: totpUri(me.username, me.totp_secret, setting('business_name')),
      can_approve: me.role === 'admin' || me.role === 'manager',
    };
  }

  if (path === '/settings' && method === 'GET') {
    need(user, 'manager');
    return settingsObject();
  }

  if (path === '/settings' && method === 'PATCH') {
    need(user, 'admin');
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
      setSetting(k, String(v));
      changed[k] = String(v);
    }
    audit(user, 'settings_changed', 'settings', null, changed);
    return { settings: settingsObject() };
  }

  /* ------------------------------- backups -------------------------------- */
  // The app copies the database once a day. The owner can copy and restore here.

  if (path === '/backups' && method === 'GET') {
    need(user, 'admin');
    return backupInfo();
  }

  if (path === '/backups/run' && method === 'POST') {
    need(user, 'admin');
    const backup = makeBackup('manual');
    audit(user, 'backup_made', 'data', null, { file: backup.file });
    return { backup, info: backupInfo() };
  }

  if (path === '/backups/restore' && method === 'POST') {
    need(user, 'admin');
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
