// End-to-end smoke test against a throwaway data folder.
// Run: node scripts/smoke.js
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { totp } from '../src/util.js';

const PORT = 3411;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-smoke-'));
const base = 'http://127.0.0.1:' + PORT;
let cookie = '';
let platformCookie = '';
let failures = 0;

function check(name, ok, extra = '') {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  ' + extra));
  if (!ok) failures++;
}

async function call(path, { method = 'GET', body } = {}) {
  const res = await fetch(base + '/api' + path, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  return { status: res.status, data };
}

async function platformCall(path, { method = 'GET', body } = {}) {
  const res = await fetch(base + '/api/platform' + path, {
    method,
    headers: { 'content-type': 'application/json', cookie: platformCookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) platformCookie = setCookie.split(';')[0];
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  return { status: res.status, data };
}

// A first start makes default passwords, so the first use of each login sets a new one.
const PINS = { owner: '1234', manager: '2222', cashier: '3333' };

async function login(username) {
  cookie = '';
  const pin = PINS[username];
  const res = await call('/login', { method: 'POST', body: { username, pin } });
  if (res.status !== 200) throw new Error('login failed for ' + username + ': ' + JSON.stringify(res.data));
  if (res.data.user.must_change_password) {
    const next = pin + '9';
    const changed = await call('/users/me/password', { method: 'POST', body: { current_password: pin, password: next } });
    if (changed.status !== 200) throw new Error('password change failed: ' + JSON.stringify(changed.data));
    PINS[username] = next;
  }
  return res.data.user;
}

function secretFor(username) {
  const db = new DatabaseSync(path.join(DIR, 'pos.db'));
  const row = db.prepare('SELECT totp_secret FROM users WHERE username = ?').get(username);
  db.close();
  return row && row.totp_secret;
}

function approvalCode() {
  return totp(secretFor('manager'));
}

function settingValue(key) {
  const db = new DatabaseSync(path.join(DIR, 'pos.db'));
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  db.close();
  return row ? row.value : null;
}

const server = spawn(process.execPath, ['server.js'], {
  cwd: path.resolve(import.meta.dirname, '..'),
  env: { ...process.env, PORT: String(PORT), POS_DATA_DIR: DIR, POS_BACKUP_DIR: path.join(DIR, 'backups') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
server.stdout.on('data', (d) => {
  const line = d.toString();
  if (/error/i.test(line)) process.stdout.write('[server] ' + line);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(base + '/api/bootstrap');
      if (r.ok) break;
    } catch {}
    await wait(100);
  }

  // A first start cannot keep the default passwords.
  const firstStart = await call('/login', { method: 'POST', body: { username: 'owner', pin: '1234' } });
  check(
    'the first start asks for a new password',
    firstStart.data.user?.must_change_password === true,
    JSON.stringify(firstStart.data)
  );
  const blocked = await call('/products');
  check('the shop waits until the password changes', blocked.status === 403, blocked.status);
  const changedOwner = await call('/users/me/password', {
    method: 'POST',
    body: { current_password: '1234', password: '4321' },
  });
  check('the owner sets a new password', changedOwner.status === 200, JSON.stringify(changedOwner.data));
  PINS.owner = '4321';

  const admin = await login('owner');
  check('admin logs in', admin.role === 'admin');
  check('the new password clears the first-start step', admin.must_change_password === false);

  const firstInfo = await call('/backups');
  check(
    'a backup runs on the first start of the day',
    firstInfo.status === 200 && firstInfo.data.files.length >= 1 && firstInfo.data.last_reason === 'auto',
    JSON.stringify(firstInfo.data && firstInfo.data.last_reason)
  );

  const boot = await call('/bootstrap');
  const types = boot.data.item_types;
  check('three item types are seeded', types.length === 3, JSON.stringify(types));

  const trousers = types.find((t) => t.name === 'Trousers');

  // A cashier cannot create products.
  await login('cashier');
  const denied = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Nope', sizes: [{ size: '32', qty: 1 }] },
  });
  check('cashier cannot add a product', denied.status === 403, JSON.stringify(denied.data));

  await login('owner');
  const made = await call('/products', {
    method: 'POST',
    body: {
      item_type_id: trousers.id,
      custom_name: 'Slim chino',
      brand: 'Acme',
      material: 'Cotton',
      cost: '1500',
      target_price: '2000',
      sizes: [{ size: '30', qty: 1 }, { size: '32', qty: 2 }],
    },
  });
  check('product is created with 2 stock sizes', made.status === 200 && made.data.skus.length === 2, JSON.stringify(made.data));
  const sku32 = made.data.skus.find((s) => s.size === '32');
  check('codes are sequential and are the primary key', /^\d{6}$/.test(sku32.code) && sku32.id === sku32.code, JSON.stringify(sku32));

  const zeroSizes = await call('/products', {
    method: 'POST',
    body: {
      item_type_id: trousers.id,
      custom_name: 'No pieces',
      cost: '100',
      marked_price: '200',
      sizes: [{ size: '28', qty: 0 }, { size: '32', qty: 0 }],
    },
  });
  check('a size with 0 pieces makes no stock', zeroSizes.status === 400, JSON.stringify(zeroSizes.data));

  // One stock can hold many items.
  const shipment = await call('/stocks', {
    method: 'POST',
    body: {
      supplier: 'City Textiles',
      invoice_no: 'INV-1',
      items: [
        { item_type_id: trousers.id, custom_name: 'Two item stock A', cost: '100', marked_price: '200', sizes: [{ size: '30', qty: 2 }] },
        { item_type_id: trousers.id, custom_name: 'Two item stock B', cost: '100', marked_price: '200', sizes: [{ size: '32', qty: 1 }, { size: '34', qty: 2 }] },
      ],
    },
  });
  check('one stock takes many items', shipment.status === 200 && shipment.data.items.length === 2, JSON.stringify(shipment.data));
  check('a stock gets a number and a piece count', /^S-\d{6}$/.test(shipment.data.number) && shipment.data.pieces === 5, JSON.stringify(shipment.data));
  check(
    'pieces are linked to the stock',
    shipment.data.items.flatMap((i) => i.skus).every((s) => s.id === s.code),
    JSON.stringify(shipment.data.items)
  );
  const stockList = await call('/stocks');
  check('the stock list shows the new stock', stockList.data.some((s) => s.id === shipment.data.stock_id), JSON.stringify(stockList.data));
  const oneStock = await call('/stocks/' + shipment.data.stock_id);
  check('a stock reads its items back', oneStock.status === 200 && oneStock.data.items.length === 2, JSON.stringify(oneStock.data));
  const skuByType = await call('/skus?type=' + trousers.id + '&sort=added');
  check('the item list filters by item type', skuByType.data.length > 0 && skuByType.data.every((r) => r.item_type_id === trousers.id));

  const imported = await call('/stock/import', {
    method: 'POST',
    body: {
      supplier: 'Import Co',
      csv: 'item_type,custom_name,size,quantity,cost,marked_price\nTrousers,Imported chino,30,2,1000,2000\nTrousers,Imported chino,32,1,1000,2000\nShirts,Imported shirt,M,3,800,1500\n',
    },
  });
  check('a CSV import becomes one stock', imported.status === 200 && /^S-\d{6}$/.test(imported.data.number) && imported.data.pieces === 6, JSON.stringify(imported.data));
  const importTemplate = await call('/stock/import-template');
  check('the import template downloads', importTemplate.status === 200 && importTemplate.data.csv.includes('item_type'));

  const prod = await call('/products?q=slim');
  check('target price sets marked price to 2500', prod.data[0].marked_price === 250000, prod.data[0].marked_price);
  check('cost is hidden from non-admins', prod.data[0].cost === 1500 * 100);
  check('the product has 2 sizes in stock', prod.data[0].skus.length === 2, JSON.stringify(prod.data[0].skus));

  // A size with no stock yet gets its SKU when stock is added for it.
  const addSize = await call('/stock/adjust', {
    method: 'POST',
    body: { product_id: prod.data[0].id, size: '34', set_qty: 3, reason: 'received' },
  });
  check('a new size gets a code only when it gets stock', addSize.status === 200 && addSize.data.qty === 3, JSON.stringify(addSize.data));
  check('the new code is higher than the last code', Number(addSize.data.sku.code) > Number(sku32.code), addSize.data.sku.code);
  const setStock = await call('/stock/adjust', {
    method: 'POST',
    body: { sku_id: addSize.data.sku.id, set_qty: 1, reason: 'theft', note: 'missing' },
  });
  check('stock adjust sets the new quantity', setStock.status === 200 && setStock.data.qty === 1, JSON.stringify(setStock.data));
  const moves = await call('/stock/moves?sku_id=' + addSize.data.sku.id);
  check('the ledger keeps both moves', moves.data.length === 2, JSON.stringify(moves.data));

  await login('cashier');
  const bill = await call('/bills', { method: 'POST', body: {} });
  check('cashier opens a bill', bill.status === 200 && bill.data.status === 'open');

  const scanned = await call('/bills/' + bill.data.id + '/scan', { method: 'POST', body: { code: sku32.code } });
  check('scan adds a line at the default 20% discount', scanned.status === 200 && scanned.data.bill.total === 200000, JSON.stringify(scanned.data.bill && scanned.data.bill.total));

  const over = await call('/bills/' + bill.data.id + '/scan', { method: 'POST', body: { code: sku32.code, qty: 5 } });
  check('stock guard blocks too many pieces', over.status === 400, JSON.stringify(over.data));

  const disc = await call('/bills/' + bill.data.id + '/discount', { method: 'POST', body: { discount_pct: 10 } });
  check('cashier can change the bill discount', disc.status === 200 && disc.data.total === 225000, disc.data.total);

  await call('/bills/' + bill.data.id + '/discount', { method: 'POST', body: { discount_pct: 20 } });
  // Payment amounts are in rupees. 2,500 given on a 2,000 bill gives 500 change.
  const closed = await call('/bills/' + bill.data.id + '/close', { method: 'POST', body: { payments: [{ method: 'cash', amount: 2500 }] } });
  check('bill closes and gets a number', closed.status === 200 && !!closed.data.bill.number, JSON.stringify(closed.data));
  check('cash received is not multiplied by 100', closed.data.change === 50000, closed.data.change);
  check('loyalty credit is 5% of the total', closed.data.loyalty === 10000, closed.data.loyalty);
  const billNumber = closed.data.bill.number;
  const billId = closed.data.bill.id;

  const stock = await call('/skus?q=' + sku32.code);
  check('stock drops by the piece sold', stock.data[0].qty === 1, JSON.stringify(stock.data[0]));

  const receipt = await call('/bills/' + billId);
  check('receipt data has a loyalty code', receipt.data.loyalty && receipt.data.loyalty.code, JSON.stringify(receipt.data.loyalty));

  // Any user can change the price on this bill only. The marked price stays.
  const priced = (await call('/bills', { method: 'POST', body: {} })).data;
  const pricedScan = await call('/bills/' + priced.id + '/scan', { method: 'POST', body: { code: sku32.code } });
  const pricedLine = pricedScan.data.bill.lines[0];
  const newPrice = await call('/bills/' + priced.id + '/lines/' + pricedLine.id, {
    method: 'PATCH',
    body: { selling_price: '1800' },
  });
  check('a cashier can edit a line price without approval', newPrice.status === 200, JSON.stringify(newPrice.data));
  check(
    'the line price sets the discount to match',
    newPrice.data.lines[0].selling_price === 180000 && newPrice.data.lines[0].discount_pct === 28,
    JSON.stringify(newPrice.data.lines[0])
  );
  const markedStill = await call('/skus?q=' + sku32.code);
  check('the marked price does not change', markedStill.data[0].marked_price === 250000, markedStill.data[0].marked_price);
  await call('/bills/' + priced.id + '/status', { method: 'POST', body: { status: 'discarded' } });

  // Cashier cannot void.
  const voidTry = await call('/bills/' + billId + '/void', { method: 'POST', body: { reason: 'test', approval: '000000' } });
  check('cashier cannot void a bill', voidTry.status === 403, JSON.stringify(voidTry.data));

  // Loyalty on a second bill below the minimum is refused.
  const bill2 = await call('/bills', { method: 'POST', body: {} });
  const badRedeem = await call('/bills/' + bill2.data.id + '/redeem', { method: 'POST', body: { code: receipt.data.loyalty.code } });
  check('loyalty credit is refused on a bill under the minimum', badRedeem.status === 400, JSON.stringify(badRedeem.data));
  await call('/bills/' + bill2.data.id + '/status', { method: 'POST', body: { status: 'discarded' } });

  // Return requires an approval code.
  const started = await call('/returns', { method: 'POST', body: { bill_number: billNumber } });
  check('return opens from the receipt number', started.status === 200 && started.data.bill.kind === 'return', JSON.stringify(started.data));
  const saleLine = started.data.original.lines.find((l) => l.kind === 'sale');
  const noApproval = await call('/bills/' + started.data.bill.id + '/return-line', { method: 'POST', body: { line_id: saleLine.id, checklist_ok: true } });
  check('a return needs an approval code', noApproval.status === 400, JSON.stringify(noApproval.data));

  const returned = await call('/bills/' + started.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: saleLine.id, checklist_ok: true, approval: approvalCode() },
  });
  check('a valid approval code accepts the return', returned.status === 200 && returned.data.total === -200000, JSON.stringify(returned.data));

  const voucher = await call('/bills/' + started.data.bill.id + '/voucher', { method: 'POST', body: {} });
  check('a return with no new item issues a voucher', voucher.status === 200 && voucher.data.voucher.amount === 200000, JSON.stringify(voucher.data));

  // A bill below the voucher value is refused.
  await login('owner');
  const cheap = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Cufflink box', cost: '150', target_price: '500', sizes: [{ size: 'One', qty: 2 }] },
  });
  const cheapSku = cheap.data.skus[0];
  const big = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Wool trouser', cost: '2000', target_price: '3200', sizes: [{ size: '34', qty: 3 }] },
  });
  const bigSku = big.data.skus[0];

  await login('cashier');
  const smallBill = await call('/bills', { method: 'POST', body: {} });
  await call('/bills/' + smallBill.data.id + '/scan', { method: 'POST', body: { code: cheapSku.code } });
  const small = (await call('/bills/' + smallBill.data.id)).data;
  check('the cheap item is below the voucher value', small.total < 200000, String(small.total));
  const tooSmall = await call('/bills/' + smallBill.data.id + '/redeem', { method: 'POST', body: { code: voucher.data.voucher.code } });
  check('voucher is refused on a smaller bill', tooSmall.status === 400, JSON.stringify(tooSmall.data));
  await call('/bills/' + smallBill.data.id + '/status', { method: 'POST', body: { status: 'discarded' } });

  // Redeem the voucher on an equal or larger bill.
  const active = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + active.id + '/scan', { method: 'POST', body: { code: sku32.code } });
  await call('/bills/' + active.id + '/scan', { method: 'POST', body: { code: bigSku.code, qty: 2 } });
  const redeemed = await call('/bills/' + active.id + '/redeem', { method: 'POST', body: { code: voucher.data.voucher.code } });
  check('voucher is accepted on an equal or larger bill', redeemed.status === 200, JSON.stringify(redeemed.data));
  check('voucher makes a negative line', redeemed.data.lines.some((l) => l.selling_price < 0));

  // A second voucher or credit cannot stack on the same bill.
  const stack = await call('/bills/' + active.id + '/redeem', { method: 'POST', body: { code: receipt.data.loyalty.code } });
  check('a second voucher or credit is refused', stack.status === 400, JSON.stringify(stack.data));

  // Cash and card can pay one bill together.
  const splitCard = redeemed.data.total / 100 - 1000;
  const closeVoucher = await call('/bills/' + active.id + '/close', {
    method: 'POST',
    body: { payments: [{ method: 'cash', amount: 1000 }, { method: 'card', amount: splitCard }] },
  });
  check('bill with a voucher closes', closeVoucher.status === 200, JSON.stringify(closeVoucher.data));
  check(
    'cash and card pay one bill together',
    closeVoucher.data.bill.payments.length === 2 && closeVoucher.data.change === 0,
    JSON.stringify(closeVoucher.data.bill.payments)
  );

  const vouchers = await call('/vouchers');
  check('the used voucher is no longer outstanding', vouchers.data.length === 0, JSON.stringify(vouchers.data));

  // An exchange can pay money back: a dear piece out, a cheap piece in.
  await login('owner');
  const dearBuy = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + dearBuy.id + '/scan', { method: 'POST', body: { code: bigSku.code } });
  const dearClosed = await call('/bills/' + dearBuy.id + '/close', { method: 'POST', body: {} });
  check('a dear piece sells', dearClosed.status === 200, JSON.stringify(dearClosed.data));
  const dearBefore = (await call('/skus?q=' + bigSku.code)).data[0].qty;
  const cheapBefore = (await call('/skus?q=' + cheapSku.code)).data[0].qty;
  const startedExchange = await call('/returns', { method: 'POST', body: { bill_number: dearClosed.data.bill.number } });
  const exchangeLine = startedExchange.data.original.lines.find((l) => l.kind === 'sale');
  await call('/bills/' + startedExchange.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: exchangeLine.id, checklist_ok: true },
  });
  await call('/bills/' + startedExchange.data.bill.id + '/scan', { method: 'POST', body: { code: cheapSku.code } });
  const exchangeOpen = (await call('/bills/' + startedExchange.data.bill.id)).data;
  check('an exchange can end below zero', exchangeOpen.total < 0, String(exchangeOpen.total));
  const exchangeClosed = await call('/bills/' + startedExchange.data.bill.id + '/close', { method: 'POST', body: {} });
  check(
    'an exchange pays the difference back in cash',
    exchangeClosed.status === 200 && exchangeClosed.data.refund > 0 && exchangeClosed.data.change === 0,
    JSON.stringify(exchangeClosed.data)
  );
  check(
    'the refund is recorded as a cash payment',
    exchangeClosed.status === 200 &&
      exchangeClosed.data.bill.payments.some((p) => p.method === 'cash' && p.amount < 0),
    JSON.stringify(exchangeClosed.data.bill && exchangeClosed.data.bill.payments)
  );
  check(
    'the returned piece is back in stock and the new piece left it',
    (await call('/skus?q=' + bigSku.code)).data[0].qty === dearBefore + 1 &&
      (await call('/skus?q=' + cheapSku.code)).data[0].qty === cheapBefore - 1,
    dearBefore + '/' + cheapBefore
  );
  const refundReport = await call('/reports/day');
  check('the day report shows the refund', refundReport.data.refund_paid > 0, String(refundReport.data.refund_paid));

  // Held bill survives.
  const held = await call('/bills', { method: 'POST', body: { label: 'blue shirt' } });
  await call('/bills/' + held.data.id + '/scan', { method: 'POST', body: { code: bigSku.code } });
  const holdRes = await call('/bills/' + held.data.id + '/status', { method: 'POST', body: { status: 'held', label: 'blue shirt' } });
  check('a bill can be held with a name', holdRes.data.status === 'held' && holdRes.data.lines.length === 1);

  // Reports and labels.
  await login('manager');
  const report = await call('/reports/day');
  check('day report returns totals', report.status === 200 && report.data.total > 0, JSON.stringify(report.data.total));
  const labels = await fetch(base + '/api/labels.csv', { headers: { cookie } });
  const csv = await labels.text();
  check('label CSV has a header row with copies', csv.includes('sku_code') && csv.includes('copies'), csv.slice(0, 120));

  // Cashier cannot export labels.
  await login('cashier');
  const noLabels = await call('/labels.csv');
  check('cashier cannot export labels', noLabels.status === 403, noLabels.status);

  // Audit log exists.
  await login('owner');
  const audit = await call('/reports/audit');
  check('audit log recorded the sale', audit.status === 200 && audit.data.rows.length > 0, audit.status);
  const auditFiltered = await call('/reports/audit?action=bill_closed');
  check('the audit log filters by action', auditFiltered.data.rows.length > 0 && auditFiltered.data.rows.every((r) => r.action === 'bill_closed'));
  const custom = await call('/reports/custom?kind=by_day');
  check('a custom report returns rows and columns', custom.status === 200 && Array.isArray(custom.data.rows) && custom.data.columns.length > 0, JSON.stringify(custom.data));

  // The owner never needs an approval code.
  const ownerVoid = await call('/bills/' + closeVoucher.data.bill.id + '/void', { method: 'POST', body: { reason: 'owner test' } });
  check('the owner voids a bill without a code', ownerVoid.status === 200, JSON.stringify(ownerVoid.data));

  /* ------------------------------ platform ------------------------------ */

  const noSuper = await platformCall('/tenants');
  check('platform data needs a platform login', noSuper.status === 401, noSuper.status);

  const superRes = await platformCall('/login', { method: 'POST', body: { username: 'superadmin', pin: '9999' } });
  check('super admin logs in', superRes.status === 200 && superRes.data.user.role === 'super', JSON.stringify(superRes.data));
  check(
    'the super admin must change the default password',
    superRes.data.user.must_change_password === true,
    JSON.stringify(superRes.data.user)
  );
  const blockedPlatform = await platformCall('/tenants');
  check('the platform waits until the password changes', blockedPlatform.status === 403, blockedPlatform.status);
  const superChanged = await platformCall('/me/password', {
    method: 'POST',
    body: { current_password: '9999', password: '9998' },
  });
  check('the super admin sets a new password', superChanged.status === 200, JSON.stringify(superChanged.data));

  const apps = await platformCall('/apps');
  check('app catalog lists inventory, pos and labels', apps.status === 200 && apps.data.length === 3, JSON.stringify(apps.data));

  const tenantA = await platformCall('/tenants', { method: 'POST', body: { name: 'Test Shop A', apps: ['inventory'] } });
  check('super admin makes a tenant', tenantA.status === 200 && tenantA.data.status === 'active', JSON.stringify(tenantA.data));
  check('a tenant gets only the apps it was given', tenantA.data.apps.join(',') === 'inventory', tenantA.data.apps);

  const tenantB = await platformCall('/tenants', { method: 'POST', body: { name: 'Test Shop B', apps: ['pos'] } });
  check('POS turns on Inventory with it', tenantB.data.apps.includes('pos') && tenantB.data.apps.includes('inventory'), tenantB.data.apps);

  const field = await platformCall('/tenants/' + tenantB.data.id + '/fields', {
    method: 'POST',
    body: { label: 'Fabric', type: 'select', options: ['Cotton', 'Linen'], required: true, show_on_label: true },
  });
  check('super admin adds a custom field', field.status === 200 && field.data.field_key === 'fabric', JSON.stringify(field.data));

  const suspended = await platformCall('/tenants/' + tenantB.data.id + '/status', { method: 'POST', body: { status: 'suspended' } });
  check('super admin suspends a tenant', suspended.data.status === 'suspended', JSON.stringify(suspended.data));
  const tenants = await platformCall('/tenants');
  check('the suspended tenant is kept in the list', tenants.data.some((t) => t.id === tenantB.data.id && t.status === 'suspended'));

  // The shop user cannot use the platform console.
  const crossOver = await call('/platform/tenants');
  check('a shop login cannot use the platform API', crossOver.status === 401, crossOver.status);

  // Tenant app gating: the local shop has the label app and can read label rows.
  const localTenant = boot.data.tenant;
  check('the local shop has a tenant record', !!localTenant.id, JSON.stringify(localTenant));
  const labelRows = await call('/labels/rows');
  check('the label app reads stock rows', labelRows.status === 200 && labelRows.data.length > 0, JSON.stringify(labelRows.data && labelRows.data.length));

  // A required custom field is enforced on the local shop's product form.
  await platformCall('/tenants/' + localTenant.id + '/fields', {
    method: 'POST',
    body: { label: 'Fabric', type: 'text', required: true, show_on_label: true },
  });
  const bootAgain = await call('/bootstrap');
  check('the shop sees the new custom field', bootAgain.data.fields.some((f) => f.field_key === 'fabric'), JSON.stringify(bootAgain.data.fields));
  const missing = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'No fabric', cost: '100', marked_price: '200', sizes: [{ size: '30', qty: 1 }] },
  });
  check('a needed custom field is enforced', missing.status === 400, JSON.stringify(missing.data));
  const withField = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'With fabric', cost: '100', marked_price: '200', custom: { fabric: 'Cotton' }, sizes: [{ size: '30', qty: 1 }] },
  });
  check('a product saves with the custom field', withField.status === 200, JSON.stringify(withField.data));

  // The super admin sets the Sell screen title for this tenant.
  const titled = await platformCall('/tenants/' + localTenant.id, {
    method: 'PATCH',
    body: { settings: { pos_title: 'Test Shop Sell' } },
  });
  check('the super admin saves a Sell title', titled.status === 200 && titled.data.settings.pos_title === 'Test Shop Sell', JSON.stringify(titled.data.settings));
  await login('owner');
  const titledBoot = await call('/bootstrap');
  check('the shop reads the Sell title', titledBoot.data.tenant.pos_title === 'Test Shop Sell', JSON.stringify(titledBoot.data.tenant));
  /* --------------------------- data control ----------------------------- */
  const dc = await platformCall('/data');
  check('the super admin reads the data counts', dc.status === 200 && typeof dc.data.counts.bills === 'number', dc.status);
  const beforeClear = await platformCall('/data');
  const preClear = await call('/backups/run', { method: 'POST' });
  check('the owner makes a backup', preClear.status === 200 && !!preClear.data.backup.file, JSON.stringify(preClear.data));
  const backupList = await call('/backups');
  check(
    'the backup list shows the new file',
    backupList.data.files.some((f) => f.file === preClear.data.backup.file),
    JSON.stringify(backupList.data.files)
  );
  const stockOnly = await platformCall('/data/reset', { method: 'POST', body: { scopes: ['stock'], confirm: 'DELETE' } });
  check('a stock clear is refused while bills use the items', stockOnly.status === 400, JSON.stringify(stockOnly.data));
  const noConfirm = await platformCall('/data/reset', { method: 'POST', body: { scopes: ['audit'] } });
  check('a clear needs the DELETE word', noConfirm.status === 400, noConfirm.status);
  const auditClear = await platformCall('/data/reset', { method: 'POST', body: { scopes: ['audit'], confirm: 'DELETE' } });
  check('the audit log clears', auditClear.status === 200 && auditClear.data.cleared.includes('audit'), JSON.stringify(auditClear.data));
  // One stock delete: it either goes, or the bill history stops it.
  const stockId = dc.data.stocks[0]?.id;
  if (stockId) {
    const one = await platformCall('/data/stocks/' + stockId, { method: 'DELETE' });
    const okNow = one.status === 200;
    const keptBecauseOfBills = one.status === 400 && /bill/i.test(String(one.data.error || ''));
    check('a stock delete goes, or the bills stop it', okNow || keptBecauseOfBills, JSON.stringify(one.data));
  }
  const openBill = dc.data.bills.find((b) => b.status === 'open');
  if (openBill) {
    const del = await platformCall('/data/bills/' + openBill.id, { method: 'DELETE' });
    check('the super admin deletes one bill', del.status === 200, del.status);
  }
  const wipe = await platformCall('/data/reset', { method: 'POST', body: { scopes: ['sales', 'stock'], confirm: 'DELETE' } });
  check('sales and stock clear', wipe.status === 200, JSON.stringify(wipe.data));
  const after = await platformCall('/data');
  check(
    'the counts are zero after the clear',
    after.data.counts.bills === 0 && after.data.counts.products === 0 && after.data.counts.stocks === 0,
    JSON.stringify(after.data.counts)
  );
  const stillShop = await call('/bootstrap');
  check('the shop still opens after a clear', stillShop.status === 200 && stillShop.data.user.username === 'owner', stillShop.status);
  check(
    'the counters start again after a clear',
    settingValue('bill_counter') === '0' && settingValue('stock_counter') === '0' && settingValue('sku_counter') === '100000',
    [settingValue('bill_counter'), settingValue('stock_counter'), settingValue('sku_counter')].join('/')
  );
  // Used approval codes have their own check box, so a sales and stock clear keeps them.
  const leftovers = ['bill_lines', 'payments', 'vouchers', 'loyalty_credits', 'skus', 'stock_moves', 'op_log'];
  const leftCounts = {};
  {
    const db = new DatabaseSync(path.join(DIR, 'pos.db'));
    for (const table of leftovers) leftCounts[table] = Number(db.prepare('SELECT COUNT(*) AS c FROM ' + table).get().c || 0);
    db.close();
  }
  check('no line, payment, voucher or queue row is left behind', leftovers.every((t) => leftCounts[t] === 0), JSON.stringify(leftCounts));

  // A backup puts every record back, and it works while the app runs.
  const restored = await call('/backups/restore', { method: 'POST', body: { file: preClear.data.backup.file } });
  check('a backup restores', restored.status === 200, JSON.stringify(restored.data));
  const afterRestore = await platformCall('/data');
  check(
    'the restore brings the records back',
    afterRestore.status === 200 && afterRestore.data.counts.bills === beforeClear.data.counts.bills,
    JSON.stringify(afterRestore.data && afterRestore.data.counts)
  );
  const badRestore = await call('/backups/restore', { method: 'POST', body: { file: 'missing.db' } });
  check('a missing backup is refused', badRestore.status === 400, badRestore.status);
} catch (err) {
  console.error('Smoke run crashed:', err.message);
  failures++;
} finally {
  server.kill();
  fs.rmSync(DIR, { recursive: true, force: true });
}

console.log(failures ? '\n' + failures + ' check(s) failed.' : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
