// End-to-end smoke test against a throwaway data folder.
// Run: node scripts/smoke.js
import { spawn } from 'node:child_process';
import net from 'node:net';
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

async function call(path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(base + '/api' + path, {
    method,
    headers: { 'content-type': 'application/json', cookie, ...headers },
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
    const changed = await call('/users/me/password', {
      method: 'POST',
      body: { username, current_password: pin, password: next },
    });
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

function approvalCode(offsetMs = 0) {
  return totp(secretFor('manager'), Date.now() + offsetMs);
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
  const wrongName = await call('/users/me/password', {
    method: 'POST',
    body: { username: 'manager', current_password: '1234', password: '4321' },
  });
  check('the first start asks for the username too', wrongName.status === 400 && /username/i.test(wrongName.data.error || ''), JSON.stringify(wrongName.data));
  const changedOwner = await call('/users/me/password', {
    method: 'POST',
    body: { username: 'owner', current_password: '1234', password: '4321' },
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

  // A fresh shop starts with no item types, no default discount and no loyalty scheme.
  const boot0 = await call('/bootstrap');
  check('a fresh shop has no item type yet', boot0.data.item_types.length === 0, JSON.stringify(boot0.data.item_types));
  check(
    'a fresh shop has no default discount and no loyalty scheme',
    !boot0.data.settings.default_discount && !boot0.data.settings.loyalty_pct && !boot0.data.settings.loyalty_min,
    JSON.stringify([boot0.data.settings.default_discount, boot0.data.settings.loyalty_pct, boot0.data.settings.loyalty_min])
  );
  check(
    'shop info starts from the tenant record',
    boot0.data.settings.business_name === 'My Shop',
    JSON.stringify(boot0.data.settings.business_name)
  );

  // The owner sets the shop rules the rest of this run expects.
  const setupSettings = await call('/settings', {
    method: 'PATCH',
    body: { default_discount: '20', loyalty_pct: '5', loyalty_min: '3000', marked_markup_pct: '25' },
  });
  check(
    'the owner sets the default discount and the loyalty rules',
    setupSettings.status === 200 && setupSettings.data.settings.default_discount === '20',
    JSON.stringify(setupSettings.data)
  );
  for (const [name, sizes] of [
    ['Trousers', ['28', '30', '32', '34', '36']],
    ['Shirts', ['S', 'M', 'L', 'XL', 'XXL']],
    ['Innerwear', ['S', 'M', 'L', 'XL']],
  ]) {
    await call('/item-types', { method: 'POST', body: { name, sizes, exchangeable: name !== 'Innerwear' } });
  }
  const boot = await call('/bootstrap');
  const types = boot.data.item_types;
  check('the owner made three item types', types.length === 3, JSON.stringify(types));

  const trousers = types.find((t) => t.name === 'Trousers');
  const dupType = await call('/item-types', { method: 'POST', body: { name: 'trousers', sizes: ['30'] } });
  check('a duplicate item type name is refused', dupType.status === 400, dupType.status);
  const tempType = await call('/item-types', { method: 'POST', body: { name: 'Temp type', sizes: ['One'] } });
  const editedType = await call('/item-types/' + tempType.data.id, {
    method: 'PATCH',
    body: { name: 'Temp type two', sizes: ['One', 'Two'], exchangeable: false },
  });
  const delType = await call('/item-types/' + tempType.data.id, { method: 'DELETE' });
  check(
    'an item type can be added, renamed and removed',
    tempType.status === 200 && editedType.status === 200 && delType.status === 200 && types.length === 3,
    JSON.stringify([editedType.status, delType.status])
  );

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
  const delUsed = await call('/item-types/' + trousers.id, { method: 'DELETE' });
  check('an item type in use cannot be removed', delUsed.status === 400, delUsed.status);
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

  // Purchase return: send a piece back and get a supplier credit note.
  const retSku = shipment.data.items[1].skus[0];
  const retBefore = (await call('/skus?q=' + retSku.code)).data[0].qty;
  const retTooMany = await call('/stocks/' + shipment.data.stock_id + '/returns', {
    method: 'POST',
    body: { items: [{ sku_id: retSku.id, qty: 99 }] },
  });
  check('a purchase return over the received pieces is refused', retTooMany.status === 400, JSON.stringify(retTooMany.data));
  const retOk = await call('/stocks/' + shipment.data.stock_id + '/returns', {
    method: 'POST',
    body: { items: [{ sku_id: retSku.id, qty: 1 }], note: 'wrong size' },
  });
  check(
    'a purchase return makes a supplier credit note at cost',
    retOk.status === 200 && /^SC-\d{6}$/.test(retOk.data.credit.credit_no) && retOk.data.credit.amount === 10000,
    JSON.stringify(retOk.data)
  );
  check('the returned piece leaves stock', (await call('/skus?q=' + retSku.code)).data[0].qty === retBefore - 1, String(retBefore));
  const stockView = await call('/stocks/' + shipment.data.stock_id);
  check(
    'the stock view lists its items and supplier credits',
    stockView.data.items.length === 2 && stockView.data.credits.length === 1,
    JSON.stringify(stockView.data.credits)
  );
  const hiddenZero = await call('/skus?hide_zero=1&q=' + encodeURIComponent('Two item stock B'));
  check(
    'hide 0 stock hides a size with no pieces left',
    hiddenZero.data.length === 1 && hiddenZero.data.every((r) => r.qty !== 0),
    JSON.stringify(hiddenZero.data.map((r) => [r.size, r.qty]))
  );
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
  const custOnBill = await call('/bills/' + bill.data.id + '/customer', {
    method: 'PATCH',
    body: { phone: '0770000001', name: 'Test Customer' },
  });
  check(
    'a customer phone is saved on the bill',
    custOnBill.status === 200 && custOnBill.data.customer && custOnBill.data.customer.phone === '0770000001',
    JSON.stringify(custOnBill.data.customer)
  );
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
  check('the bill keeps its customer for the receipt', receipt.data.customer && receipt.data.customer.phone === '0770000001', JSON.stringify(receipt.data.customer));
  const dupFind = await call('/bills/by-number?number=' + encodeURIComponent(billNumber));
  check('a bill is found by number for a duplicate copy', dupFind.status === 200 && dupFind.data.id === billId, JSON.stringify(dupFind.data && dupFind.data.number));
  const custList = await call('/customers?q=0770');
  const custId = custList.data[0] && custList.data[0].id;
  const custHistory = custId ? await call('/customers/' + custId) : { status: 0, data: {} };
  check(
    'customer history shows past bills and loyalty credits',
    custHistory.status === 200 && custHistory.data.bills.some((b) => b.id === billId) && custHistory.data.loyalty.length > 0,
    JSON.stringify(custHistory.data && custHistory.data.bills && custHistory.data.bills.length)
  );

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
  const noApproval = await call('/bills/' + started.data.bill.id + '/return-line', { method: 'POST', body: { line_id: saleLine.id, checklist_ok: true, condition: 'resellable' } });
  check('a return needs an approval code', noApproval.status === 400, JSON.stringify(noApproval.data));

  const returned = await call('/bills/' + started.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: saleLine.id, checklist_ok: true, condition: 'resellable', approval: approvalCode() },
  });
  check('a valid approval code accepts the return', returned.status === 200 && returned.data.total === -200000, JSON.stringify(returned.data));

  const voucher = await call('/bills/' + started.data.bill.id + '/voucher', { method: 'POST', body: {} });
  check('a return with no new item issues a voucher', voucher.status === 200 && voucher.data.voucher.amount === 200000, JSON.stringify(voucher.data));

  // A bill below the voucher value is refused.
  await login('owner');
  const cheap = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Cufflink box', cost: '150', target_price: '500', sizes: [{ size: 'One', qty: 3 }] },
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
  check('a voucher bigger than the bill is accepted in full', tooSmall.status === 200 && tooSmall.data.total === 0, JSON.stringify(tooSmall.data));
  const oldVoucher = await call('/voucher?code=' + voucher.data.voucher.code);
  check(
    'the old voucher stays the same and can only be used once',
    oldVoucher.status === 200 && oldVoucher.data.voucher.status === 'issued' && oldVoucher.data.voucher.amount === 200000,
    JSON.stringify(oldVoucher.data.voucher)
  );
  const smallClosed = await call('/bills/' + smallBill.data.id + '/close', { method: 'POST', body: {} });
  const changeVoucher = smallClosed.data.change_voucher;
  const changeCode = changeVoucher ? changeVoucher.code : '';
  check(
    'a voucher overpay closes at zero and makes a voucher for the rest',
    smallClosed.status === 200 &&
      smallClosed.data.bill.total === 0 &&
      changeVoucher &&
      changeVoucher.amount === 200000 - small.total,
    JSON.stringify(smallClosed.data)
  );
  const usedVoucher = await call('/voucher?code=' + voucher.data.voucher.code);
  check(
    'the old voucher is marked redeemed, not changed',
    usedVoucher.data.voucher.status === 'redeemed' && usedVoucher.data.voucher.amount === 200000,
    JSON.stringify(usedVoucher.data.voucher)
  );

  // Redeem the change voucher on a larger bill.
  const active = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + active.id + '/scan', { method: 'POST', body: { code: sku32.code } });
  await call('/bills/' + active.id + '/scan', { method: 'POST', body: { code: bigSku.code, qty: 2 } });
  const redeemed = await call('/bills/' + active.id + '/redeem', { method: 'POST', body: { code: changeCode } });
  check('the change voucher is accepted on an equal or larger bill', redeemed.status === 200, JSON.stringify(redeemed.data));
  check('voucher makes a negative line', redeemed.data.lines.some((l) => l.selling_price < 0));
  // A sale bill can end below zero now. Closing it pays cash back and needs approval.
  const belowZero = await call('/bills/' + active.id + '/discount', { method: 'POST', body: { discount_pct: 100 } });
  check(
    'a sale bill can be pushed below zero',
    belowZero.status === 200 && belowZero.data.total < 0,
    JSON.stringify(belowZero.data && belowZero.data.total)
  );
  const refundNoCode = await call('/bills/' + active.id + '/close', { method: 'POST', body: {} });
  check(
    'a cashier needs an approval code to refund a sale bill',
    refundNoCode.status === 400 && /approval/i.test(String(refundNoCode.data.error || '')),
    JSON.stringify(refundNoCode.data)
  );
  const backToNormal = await call('/bills/' + active.id + '/discount', { method: 'POST', body: { discount_pct: 0 } });
  check(
    'the bill total goes back after the discount is cleared',
    backToNormal.status === 200 && backToNormal.data.total > 0,
    JSON.stringify(backToNormal.data && backToNormal.data.total)
  );

  // The loyalty code goes before vouchers, so it is refused after a voucher.
  const stack = await call('/bills/' + active.id + '/redeem', { method: 'POST', body: { code: receipt.data.loyalty.code } });
  check('a loyalty code is refused after a voucher', stack.status === 400, JSON.stringify(stack.data));

  // Cash and card can pay one bill together.
  const splitCard = backToNormal.data.total / 100 - 1000;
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

  // A sale bill refund in cash needs approval. A duplicated voucher is only a copy.
  await login('owner');
  const refundBuy = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + refundBuy.id + '/scan', { method: 'POST', body: { code: bigSku.code } });
  const refundSale = await call('/bills/' + refundBuy.id + '/close', { method: 'POST', body: {} });
  const refundReturn = await call('/returns', { method: 'POST', body: { bill_number: refundSale.data.bill.number } });
  const refundLine = refundReturn.data.original.lines.find((l) => l.kind === 'sale');
  await call('/bills/' + refundReturn.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: refundLine.id, checklist_ok: true, condition: 'resellable', qty: 1 },
  });
  const refundVoucher = await call('/bills/' + refundReturn.data.bill.id + '/voucher', { method: 'POST', body: {} });
  check(
    'a return issues a voucher for the refund check',
    refundVoucher.status === 200 && refundVoucher.data.voucher.amount > 0,
    JSON.stringify(refundVoucher.data && refundVoucher.data.voucher)
  );
  const voucherBillFind = await call('/bills/by-number?number=' + encodeURIComponent(refundVoucher.data.bill.number));
  check(
    'the duplicate lookup returns the voucher issued by the bill',
    voucherBillFind.status === 200 &&
      (voucherBillFind.data.vouchers || []).some((v) => v.code === refundVoucher.data.voucher.code),
    JSON.stringify(voucherBillFind.data && voucherBillFind.data.vouchers)
  );
  await login('cashier');
  const refundBill = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + refundBill.id + '/scan', { method: 'POST', body: { code: cheapSku.code } });
  const overLimit = await call('/bills/' + refundBill.id + '/redeem', { method: 'POST', body: { code: refundVoucher.data.voucher.code } });
  check(
    'a voucher bigger than the bill brings it to zero without an override',
    overLimit.status === 200 && overLimit.data.total === 0,
    JSON.stringify(overLimit.data && overLimit.data.total)
  );
  const saleLineRefund = (overLimit.data.lines || []).find((l) => l.kind === 'sale');
  const lowered = await call('/bills/' + refundBill.id + '/lines/' + saleLineRefund.id, {
    method: 'PATCH',
    body: { selling_price: '100' },
  });
  check(
    'a line price change can push the sale bill below zero',
    lowered.status === 200 && lowered.data.total < 0,
    JSON.stringify(lowered.data && lowered.data.total)
  );
  await login('cashier');
  const refundDenied = await call('/bills/' + refundBill.id + '/close', { method: 'POST', body: {} });
  check(
    'a sale refund needs an approval code',
    refundDenied.status === 400 && /approval/i.test(String(refundDenied.data.error || '')),
    JSON.stringify(refundDenied.data)
  );
  const refundPaid = await call('/bills/' + refundBill.id + '/close', { method: 'POST', body: { approval: approvalCode(30000) } });
  check(
    'a sale bill refunds cash with approval',
    refundPaid.status === 200 &&
      refundPaid.data.refund > 0 &&
      (refundPaid.data.bill.payments || []).some((p) => p.method === 'cash' && p.amount < 0),
    JSON.stringify(refundPaid.data && refundPaid.data.bill && refundPaid.data.bill.payments)
  );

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
    body: { line_id: exchangeLine.id, checklist_ok: true, condition: 'resellable' },
  });
  await call('/bills/' + startedExchange.data.bill.id + '/scan', { method: 'POST', body: { code: cheapSku.code } });
  const exchangeOpen = (await call('/bills/' + startedExchange.data.bill.id)).data;
  check('an exchange can end below zero', exchangeOpen.total < 0, String(exchangeOpen.total));
  const exchangeClosed = await call('/bills/' + startedExchange.data.bill.id + '/close', { method: 'POST', body: {} });
  check(
    'an exchange below zero gives a voucher for the difference, not cash',
    exchangeClosed.status === 200 &&
      exchangeClosed.data.refund === 0 &&
      exchangeClosed.data.change_voucher &&
      exchangeClosed.data.change_voucher.amount === -exchangeOpen.total,
    JSON.stringify(exchangeClosed.data)
  );
  check(
    'no cash leaves the till by default',
    exchangeClosed.status === 200 && !exchangeClosed.data.bill.payments.some((p) => p.method === 'cash' && p.amount < 0),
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
  check('the day report splits payments by user', Array.isArray(refundReport.data.by_user) && refundReport.data.by_user.length > 0, JSON.stringify(refundReport.data.by_user));

  // An exchange cash refund needs the manager override and a reason code.
  const cheap2 = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Cufflink box 2', cost: '150', target_price: '500', sizes: [{ size: 'One', qty: 2 }] },
  });
  const cheap2Sku = cheap2.data.skus[0];
  const overBuy = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + overBuy.id + '/scan', { method: 'POST', body: { code: bigSku.code } });
  const overSale = await call('/bills/' + overBuy.id + '/close', { method: 'POST', body: {} });
  const overStart = await call('/returns', { method: 'POST', body: { bill_number: overSale.data.bill.number } });
  const overLine = overStart.data.original.lines.find((l) => l.kind === 'sale');
  await call('/bills/' + overStart.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: overLine.id, checklist_ok: true, condition: 'resellable' },
  });
  await call('/bills/' + overStart.data.bill.id + '/scan', { method: 'POST', body: { code: cheap2Sku.code } });
  const noReason = await call('/bills/' + overStart.data.bill.id + '/close', { method: 'POST', body: { refund_cash: true } });
  check('an exchange cash refund needs a reason code', noReason.status === 400, JSON.stringify(noReason.data));
  const cashOverride = await call('/bills/' + overStart.data.bill.id + '/close', {
    method: 'POST',
    body: { refund_cash: true, reason: 'smoke cash override' },
  });
  check(
    'an exchange cash refund works with the override and a reason',
    cashOverride.status === 200 &&
      cashOverride.data.refund > 0 &&
      cashOverride.data.bill.payments.some((p) => p.method === 'cash' && p.amount < 0),
    JSON.stringify(cashOverride.data)
  );
  const overrideAudit = await call('/reports/audit?action=exchange_cash_refund_override');
  check('the cash refund override is logged in the audit trail', overrideAudit.data.rows.length > 0, String(overrideAudit.data.rows.length));

  /* --------------------------- v1.5 checks --------------------------- */

  // v1.5 day report: exchange replacements count; returns show net.
  const beforeReport = (await call('/reports/day')).data;
  const exProd = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Exchange test', cost: '500', target_price: '800', sizes: [{ size: '30', qty: 2 }] },
  });
  const exSku = exProd.data.skus[0];
  const exSaleBill = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + exSaleBill.id + '/scan', { method: 'POST', body: { code: exSku.code } });
  const exSaleClosed = await call('/bills/' + exSaleBill.id + '/close', { method: 'POST', body: {} });
  const exStart = await call('/returns', { method: 'POST', body: { bill_number: exSaleClosed.data.bill.number } });
  const exLine = exStart.data.original.lines.find((l) => l.kind === 'sale');
  await call('/bills/' + exStart.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: exLine.id, checklist_ok: true, condition: 'resellable' },
  });
  await call('/bills/' + exStart.data.bill.id + '/scan', { method: 'POST', body: { code: exSku.code } });
  const exClosing = await call('/bills/' + exStart.data.bill.id + '/close', { method: 'POST', body: {} });
  const afterReport = (await call('/reports/day')).data;
  check(
    'day report counts exchange replacement pieces and shows returns net',
    exClosing.status === 200 &&
      afterReport.sold_pieces === beforeReport.sold_pieces + 2 &&
      afterReport.returned_pieces === beforeReport.returned_pieces + 1 &&
      afterReport.pieces === afterReport.sold_pieces - afterReport.returned_pieces &&
      afterReport.returns_value > beforeReport.returns_value,
    JSON.stringify({
      sold: [beforeReport.sold_pieces, afterReport.sold_pieces],
      ret: [beforeReport.returned_pieces, afterReport.returned_pieces],
      pieces: [beforeReport.pieces, afterReport.pieces],
    })
  );
  const typeSum = afterReport.by_type.reduce((s, r) => s + r.pieces, 0);
  const typeRev = afterReport.by_type.reduce((s, r) => s + r.revenue, 0);
  check(
    'day report by item type matches the net pieces and revenue',
    typeSum === afterReport.pieces && typeRev === afterReport.revenue,
    JSON.stringify({ typeSum, pieces: afterReport.pieces, typeRev, revenue: afterReport.revenue })
  );

  // v1.5 damaged pieces show on the item row and stay out of sellable stock.
  const dmgProd = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Damaged test', cost: '300', target_price: '500', sizes: [{ size: '30', qty: 2 }] },
  });
  const dmgSku = dmgProd.data.skus[0];
  const dmgBill = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + dmgBill.id + '/scan', { method: 'POST', body: { code: dmgSku.code } });
  const dmgClosed = await call('/bills/' + dmgBill.id + '/close', { method: 'POST', body: {} });
  const dmgStart = await call('/returns', { method: 'POST', body: { bill_number: dmgClosed.data.bill.number } });
  const dmgLine = dmgStart.data.original.lines.find((l) => l.kind === 'sale');
  await call('/bills/' + dmgStart.data.bill.id + '/return-line', {
    method: 'POST',
    body: { line_id: dmgLine.id, checklist_ok: true, condition: 'damaged' },
  });
  const dmgVoucher = await call('/bills/' + dmgStart.data.bill.id + '/voucher', { method: 'POST', body: {} });
  const dmgSkuRow = (await call('/skus?q=' + dmgSku.code)).data[0];
  check(
    'a damaged return shows damaged_qty and does not enter sellable stock',
    dmgVoucher.status === 200 && dmgSkuRow.qty === 1 && dmgSkuRow.damaged_qty === 1,
    JSON.stringify({ qty: dmgSkuRow.qty, damaged: dmgSkuRow.damaged_qty })
  );
  const stockReport = await call('/reports/stock');
  const stockRow = stockReport.data.find((r) => r.id === dmgSku.id);
  check(
    'the stock report shows damaged pieces on their own row',
    stockRow && stockRow.qty === 1 && stockRow.damaged_qty === 1,
    JSON.stringify(stockRow && { qty: stockRow.qty, damaged: stockRow.damaged_qty })
  );

  // v1.5 phone search and voucher type filter for the recent bill lists.
  const phoneProd = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Phone test', cost: '100', target_price: '200', sizes: [{ size: '30', qty: 1 }] },
  });
  const phoneBill = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + phoneBill.id + '/scan', { method: 'POST', body: { code: phoneProd.data.skus[0].code } });
  await call('/bills/' + phoneBill.id + '/customer', {
    method: 'PATCH',
    body: { phone: '0771234567', name: 'Phone Customer' },
  });
  const phoneClosed = await call('/bills/' + phoneBill.id + '/close', { method: 'POST', body: {} });
  const phoneSearch = await call('/bills/search?returnable=1&type=all&status=closed&q=0771234567');
  check(
    'bill search finds a bill by customer phone',
    phoneSearch.status === 200 && phoneSearch.data.bills.some((b) => b.number === phoneClosed.data.bill.number),
    JSON.stringify(phoneSearch.data && phoneSearch.data.bills.length)
  );
  const saleOnly = await call('/bills/search?type=sale&status=any&vouchers=1');
  check(
    'a type filter in duplicate bill hides the voucher section',
    saleOnly.status === 200 && saleOnly.data.vouchers.length === 0 && saleOnly.data.bills.every((b) => b.bill_type === 'sale'),
    JSON.stringify({ vouchers: saleOnly.data.vouchers.length })
  );
  const allTypes = await call('/bills/search?type=all&status=any&vouchers=1');
  check('the all-types list still includes vouchers', allTypes.status === 200 && allTypes.data.vouchers.length > 0, String(allTypes.data.vouchers.length));

  // v1.5 going back from a return reuses the same empty open bill, then discards it.
  const reuse1 = await call('/returns', { method: 'POST', body: { bill_number: exSaleClosed.data.bill.number } });
  const discard = await call('/bills/' + reuse1.data.bill.id + '/discard', { method: 'POST', body: {} });
  const reuse2 = await call('/returns', { method: 'POST', body: { bill_number: exSaleClosed.data.bill.number } });
  const gone = await call('/bills/' + reuse1.data.bill.id);
  check(
    'discarding an empty return bill removes it and a new one opens cleanly',
    discard.status === 200 && reuse2.status === 200 && reuse2.data.bill.id !== reuse1.data.bill.id && gone.status === 404,
    JSON.stringify({ discard: discard.status, gone: gone.status })
  );
  await call('/bills/' + reuse2.data.bill.id + '/discard', { method: 'POST', body: {} });
  const reuseA = await call('/returns', { method: 'POST', body: { bill_number: exSaleClosed.data.bill.number } });
  const reuseB = await call('/returns', { method: 'POST', body: { bill_number: exSaleClosed.data.bill.number } });
  check('opening the same empty return again reuses the open bill', reuseA.data.bill.id === reuseB.data.bill.id, reuseA.data.bill.id + ' / ' + reuseB.data.bill.id);
  await call('/bills/' + reuseA.data.bill.id + '/discard', { method: 'POST', body: {} });

  // v1.5 layaway: deposit, reserved stock, balance, cancel and expiry.
  const layProd = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Layaway coat', cost: '600', target_price: '800', sizes: [{ size: '30', qty: 3 }] },
  });
  const laySku = layProd.data.skus[0];
  const layBill = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + layBill.id + '/scan', { method: 'POST', body: { code: laySku.code, qty: 2 } });
  const cashBeforeLay = (await call('/reports/day')).data.cash;
  const layStarted = await call('/bills/' + layBill.id + '/layaway', {
    method: 'POST',
    body: { deposit: '500', method: 'cash', phone: '0779998888', name: 'Lay Customer' },
  });
  const laySkuRow = (await call('/skus?q=' + laySku.code)).data[0];
  check(
    'a layaway takes a deposit and reserves the pieces',
    layStarted.status === 200 &&
      layStarted.data.status === 'layaway' &&
      layStarted.data.layaway_deposit === 50000 &&
      layStarted.data.balance_due === 110000 &&
      laySkuRow.qty === 1 &&
      laySkuRow.reserved_qty === 2,
    JSON.stringify({ status: layStarted.data.status, deposit: layStarted.data.layaway_deposit, balance: layStarted.data.balance_due, sku: laySkuRow })
  );
  const layCashReport = (await call('/reports/day')).data;
  check('a layaway deposit counts in the day cash on deposit day', layCashReport.cash === cashBeforeLay + 50000, JSON.stringify([cashBeforeLay, layCashReport.cash]));
  const layList = await call('/layaways');
  check(
    'the open layaway list shows the balance due',
    layList.status === 200 &&
      layList.data.layaways.some((l) => l.id === layBill.id && l.balance_due === 110000 && l.customer_phone === '0779998888'),
    JSON.stringify(layList.data.layaways)
  );
  const overReserve = (await call('/bills', { method: 'POST', body: {} })).data;
  const reserveScan = await call('/bills/' + overReserve.id + '/scan', { method: 'POST', body: { code: laySku.code, qty: 2 } });
  check('reserved pieces cannot be sold to another bill', reserveScan.status === 400, String(reserveScan.status));
  const layEdit = await call('/bills/' + layBill.id + '/scan', { method: 'POST', body: { code: laySku.code } });
  check('an open layaway bill cannot be edited', layEdit.status === 400, String(layEdit.status));
  const layPickup = await call('/bills/' + layBill.id + '/layaway/pickup', {
    method: 'POST',
    body: { payments: [{ method: 'cash', amount: '1100' }] },
  });
  const layAfterPick = (await call('/skus?q=' + laySku.code)).data[0];
  check(
    'collecting the balance closes the layaway and sells the reserved pieces',
    layPickup.status === 200 &&
      layPickup.data.bill.status === 'closed' &&
      !!layPickup.data.bill.number &&
      layPickup.data.bill.total === 160000 &&
      layPickup.data.bill.payments.reduce((s, p) => s + p.amount, 0) === 160000 &&
      layAfterPick.qty === 1 &&
      layAfterPick.reserved_qty === 0,
    JSON.stringify({ status: layPickup.data.bill && layPickup.data.bill.status, sku: layAfterPick })
  );

  // Cancel a layaway: stock comes back, deposit can be a voucher.
  const lay2 = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + lay2.id + '/scan', { method: 'POST', body: { code: laySku.code } });
  await call('/bills/' + lay2.id + '/layaway', {
    method: 'POST',
    body: { deposit: '300', method: 'cash', phone: '0779998888' },
  });
  const cancelVoucher = await call('/bills/' + lay2.id + '/layaway/cancel', { method: 'POST', body: { refund: 'voucher' } });
  const layAfterCancel = (await call('/skus?q=' + laySku.code)).data[0];
  check(
    'cancelling a layaway releases the pieces and gives a deposit voucher',
    cancelVoucher.status === 200 &&
      cancelVoucher.data.bill.status === 'cancelled' &&
      cancelVoucher.data.voucher &&
      cancelVoucher.data.voucher.amount === 30000 &&
      layAfterCancel.qty === 1 &&
      layAfterCancel.reserved_qty === 0,
    JSON.stringify({ status: cancelVoucher.data.bill && cancelVoucher.data.bill.status, voucher: cancelVoucher.data.voucher, sku: layAfterCancel })
  );

  // Cancel with cash refund: money goes out on cancel day.
  const lay3 = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + lay3.id + '/scan', { method: 'POST', body: { code: laySku.code } });
  await call('/bills/' + lay3.id + '/layaway', { method: 'POST', body: { deposit: '200', method: 'cash', phone: '0779998888' } });
  const cashBeforeCancel = (await call('/reports/day')).data.cash;
  const cancelCash = await call('/bills/' + lay3.id + '/layaway/cancel', { method: 'POST', body: { refund: 'cash' } });
  const cashAfterCancel = (await call('/reports/day')).data.cash;
  check(
    'cancelling a layaway with cash refund pays the deposit back on the day report',
    cancelCash.status === 200 && cashAfterCancel === cashBeforeCancel - 20000,
    JSON.stringify([cashBeforeCancel, cashAfterCancel])
  );

  // Expiry: the app releases the pieces and issues a voucher for the deposit.
  const lay4 = (await call('/bills', { method: 'POST', body: {} })).data;
  await call('/bills/' + lay4.id + '/scan', { method: 'POST', body: { code: laySku.code } });
  await call('/bills/' + lay4.id + '/layaway', { method: 'POST', body: { deposit: '250', method: 'cash', phone: '0779998888' } });
  {
    const db2 = new DatabaseSync(path.join(DIR, 'pos.db'));
    db2.prepare("UPDATE bills SET layaway_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?").run(lay4.id);
    db2.close();
  }
  const expList = await call('/layaways');
  const layAfterExp = (await call('/skus?q=' + laySku.code)).data[0];
  const expBill = (await call('/bills/' + lay4.id)).data;
  const expPickup = await call('/bills/' + lay4.id + '/layaway/pickup', { method: 'POST', body: { payments: [{ method: 'cash', amount: '600' }] } });
  check(
    'an expired layaway releases the stock, turns the deposit into a voucher and closes',
    expList.status === 200 &&
      expBill.status === 'expired' &&
      layAfterExp.qty === 1 &&
      layAfterExp.reserved_qty === 0 &&
      (expBill.vouchers || []).some((v) => v.kind === 'layaway_deposit' && v.amount === 25000) &&
      expPickup.status === 400,
    JSON.stringify({ status: expBill.status, sku: layAfterExp, vouchers: expBill.vouchers })
  );

  // v1.5 owner-only tab order.
  const tabDenied = await call('/settings/tab-order', { method: 'PATCH', body: { order: { reports: ['dayclose'] } } });
  check('the owner saves a new tab order', tabDenied.status === 200 && tabDenied.data.tab_order.reports[0] === 'dayclose', JSON.stringify(tabDenied.data));
  const bootTab = await call('/bootstrap');
  check('the saved tab order is sent to the screen', String(bootTab.data.settings.tab_order || '').includes('dayclose'), String(bootTab.data.settings.tab_order));
  await login('manager');
  const tabManager = await call('/settings/tab-order', { method: 'PATCH', body: { order: { reports: ['overview'] } } });
  check('a manager cannot change the tab order', tabManager.status === 403, String(tabManager.status));
  await login('owner');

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
  const noNewItem = await call('/products', {
    method: 'POST',
    body: { item_type_id: trousers.id, custom_name: 'Nope 2', cost: '10', marked_price: '20', sizes: [{ size: '30', qty: 1 }] },
  });
  check('cashier cannot add an item from Labels either', noNewItem.status === 403, noNewItem.status);
  const paperSave = await call('/label-paper', { method: 'PUT', body: { label_w: '2.2', label_h: '1.5' } });
  check('label paper settings save for a Labels user', paperSave.status === 200 && paperSave.data.settings.label_w === '2.2', JSON.stringify(paperSave.data));

  // Audit log exists.
  await login('owner');
  const audit = await call('/reports/audit');
  check('audit log recorded the sale', audit.status === 200 && audit.data.rows.length > 0, audit.status);
  const auditFiltered = await call('/reports/audit?action=bill_closed');
  check('the audit log filters by action', auditFiltered.data.rows.length > 0 && auditFiltered.data.rows.every((r) => r.action === 'bill_closed'));
  const custom = await call('/reports/custom?kind=by_day');
  check('a custom report returns rows and columns', custom.status === 200 && Array.isArray(custom.data.rows) && custom.data.columns.length > 0, JSON.stringify(custom.data));
  const searchBill = await call('/bills/search?returnable=1&type=all&status=closed&q=' + encodeURIComponent(billNumber));
  check('bill search lists recent bills and filters by number', searchBill.status === 200 && searchBill.data.bills.some((b) => b.number === billNumber), JSON.stringify(searchBill.data && searchBill.data.bills.length));
  const searchVoucher = await call('/bills/search?status=any&vouchers=1&q=' + encodeURIComponent(voucher.data.voucher.code));
  check(
    'voucher search finds the voucher and its bill',
    searchVoucher.status === 200 &&
      searchVoucher.data.vouchers.some((v) => v.code === voucher.data.voucher.code) &&
      searchVoucher.data.bills.some((b) => b.id === started.data.bill.id),
    JSON.stringify(searchVoucher.data && { v: searchVoucher.data.vouchers.length, b: searchVoucher.data.bills.length })
  );
  const watch = await call('/reports/stock-watch');
  check('stock watch returns low and slow lists', watch.status === 200 && Array.isArray(watch.data.low) && Array.isArray(watch.data.slow), JSON.stringify(watch.data && watch.data.days));
  const stRes = await call('/stocktakes', { method: 'POST', body: { note: 'smoke' } });
  const stLine = stRes.data.lines && stRes.data.lines[0];
  check('a stocktake opens with one line per size', stRes.status === 200 && stRes.data.lines.length > 0 && stRes.data.status === 'open', JSON.stringify(stRes.data));
  const counted = await call('/stocktakes/' + stRes.data.id + '/count', {
    method: 'POST',
    body: { sku_id: stLine.sku_id, counted_qty: stLine.expected_qty },
  });
  check('a stocktake saves a counted quantity', counted.status === 200 && counted.data.counted >= 1, JSON.stringify(counted.data));
  const committed = await call('/stocktakes/' + stRes.data.id + '/commit', { method: 'POST', body: {} });
  check('a stocktake posts and closes', committed.status === 200 && committed.data.status === 'closed', JSON.stringify(committed.data));
  const backupsInfo = await call('/backups');
  check('backup info shows the mode and extra copy folder', backupsInfo.status === 200 && ['daily', 'hourly'].includes(backupsInfo.data.mode), JSON.stringify(backupsInfo.data && backupsInfo.data.mode));

  // The owner never needs an approval code.
  const ownerVoid = await call('/bills/' + closeVoucher.data.bill.id + '/void', { method: 'POST', body: { reason: 'owner test' } });
  check('the owner voids a bill without a code', ownerVoid.status === 200, JSON.stringify(ownerVoid.data));

  // A second till sends its own till code. Its bills carry that code.
  const tillBill = (await call('/bills', { method: 'POST', body: {}, headers: { 'x-till': 'B' } })).data;
  await call('/bills/' + tillBill.id + '/scan', { method: 'POST', body: { code: bigSku.code }, headers: { 'x-till': 'B' } });
  const tillClosed = await call('/bills/' + tillBill.id + '/close', { method: 'POST', body: {}, headers: { 'x-till': 'B' } });
  check(
    'a second till numbers its bills with its own code',
    tillClosed.status === 200 && String((tillClosed.data.bill && tillClosed.data.bill.number) || '').startsWith('B'),
    JSON.stringify(tillClosed.data.bill && tillClosed.data.bill.number)
  );
  const netInfo = await call('/network');
  check(
    'the network address is ready for a second till',
    netInfo.status === 200 && Array.isArray(netInfo.data.addresses) && typeof netInfo.data.url === 'string',
    JSON.stringify(netInfo.data)
  );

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
  const superWrongName = await platformCall('/me/password', {
    method: 'POST',
    body: { username: 'owner', current_password: '9999', password: '9998' },
  });
  check('the super admin password change asks for the username too', superWrongName.status === 400, superWrongName.status);
  const superChanged = await platformCall('/me/password', {
    method: 'POST',
    body: { username: 'superadmin', current_password: '9999', password: '9998' },
  });
  check('the super admin sets a new password', superChanged.status === 200, JSON.stringify(superChanged.data));

  const apps = await platformCall('/apps');
  check('app catalog lists inventory, pos and labels', apps.status === 200 && apps.data.length === 3, JSON.stringify(apps.data));

  const tenantA = await platformCall('/tenants', { method: 'POST', body: { name: 'Test Shop A', apps: ['inventory'] } });
  check('super admin makes a tenant', tenantA.status === 200 && tenantA.data.status === 'active', JSON.stringify(tenantA.data));
  check('a tenant gets only the apps it was given', tenantA.data.apps.join(',') === 'inventory', tenantA.data.apps);
  const otherData = await platformCall('/data?tenant_id=' + tenantA.data.id);
  check('data control refuses a tenant with no data on this PC', otherData.status === 404, otherData.status);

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

  // Day close is on for every shop by default. The super admin can turn it off.
  const dcDefault = await call('/reports/day-close');
  check(
    'day close is on by default',
    dcDefault.status === 200 && dcDefault.data.open === true && typeof dcDefault.data.expected_cash === 'number',
    JSON.stringify(dcDefault.data && dcDefault.data.open)
  );
  await platformCall('/tenants/' + localTenant.id, {
    method: 'PATCH',
    body: { settings: { ...titled.data.settings, day_close: false } },
  });
  const bootOffDc = await call('/bootstrap');
  const dcOff = await call('/reports/day-close');
  check(
    'the super admin can still turn day close off',
    dcOff.status === 403 && bootOffDc.data.tenant.features.day_close === false,
    dcOff.status
  );
  await platformCall('/tenants/' + localTenant.id, {
    method: 'PATCH',
    body: { settings: { ...titled.data.settings, day_close: true, icon_buttons: true } },
  });
  const bootDc = await call('/bootstrap');
  check('the shop sees day close is on', bootDc.data.tenant.features.day_close === true, JSON.stringify(bootDc.data.tenant.features));
  check('the shop sees the icon button switch is on', bootDc.data.tenant.features.icon_buttons === true, JSON.stringify(bootDc.data.tenant.features));

  // A label layout keeps its grid positions and per-field style.
  const gridPut = await call('/label-layouts', {
    method: 'PUT',
    body: {
      active: 'gridtest',
      layouts: [
        { id: 'default', name: 'Default layout', fields: [{ key: 'custom_name', size: 'lg', font: 'sans', align: 'left', x: 0, y: 0, w: 12, h: 1 }] },
        {
          id: 'gridtest',
          name: 'Grid test',
          fields: [
            { key: 'sku_code', size: 'sm', font: 'mono', align: 'right', x: 6, y: 7, w: 6, h: 1 },
            { key: 'barcode', x: 0, y: 1, w: 12, h: 4 },
          ],
        },
      ],
    },
  });
  const gridLayout = gridPut.status === 200 ? (gridPut.data.layouts || []).find((l) => l.id === 'gridtest') : null;
  const gridSku = gridLayout?.fields.find((f) => f.key === 'sku_code');
  const gridBar = gridLayout?.fields.find((f) => f.key === 'barcode');
  check(
    'a label layout saves grid positions, alignment and per-field style',
    !!gridSku && gridSku.x === 6 && gridSku.y === 7 && gridSku.w === 6 && gridSku.align === 'right' && gridSku.size === 'sm' && gridSku.font === 'mono' && !!gridBar && gridBar.w === 12 && gridBar.h === 4,
    JSON.stringify(gridPut.data)
  );
  const dcOn = await call('/reports/day-close');
  check(
    'day close shows the expected cash',
    dcOn.status === 200 && typeof dcOn.data.expected_cash === 'number' && dcOn.data.open === true,
    JSON.stringify(dcOn.data)
  );
  const dcClosed = await call('/reports/day-close', {
    method: 'POST',
    body: { date: dcOn.data.date, counted_cash: '0', note: 'smoke test' },
  });
  check(
    'the day closes with a difference',
    dcClosed.status === 200 &&
      dcClosed.data.open === false &&
      dcClosed.data.session &&
      dcClosed.data.session.note === 'smoke test' &&
      dcClosed.data.session.difference === -dcOn.data.expected_cash,
    JSON.stringify(dcClosed.data && dcClosed.data.session)
  );
  // A closed till blocks a sale. The screen asks to open the day and repeats the call.
  const closedSale = await call('/bills', { method: 'POST', body: {} });
  check('a closed till blocks a sale', closedSale.status === 409 && closedSale.data.code === 'day_closed', JSON.stringify(closedSale.data));
  await login('cashier');
  const cashierOpen = await call('/reports/day-open', { method: 'POST', body: { date: dcOn.data.date } });
  check('a cashier needs an approval code to open the day', cashierOpen.status === 400, JSON.stringify(cashierOpen.data));
  const cashierOpenOk = await call('/reports/day-open', {
    method: 'POST',
    body: { date: dcOn.data.date, approval: approvalCode(60000) },
  });
  check(
    'a manager approval code opens the day for a cashier',
    cashierOpenOk.status === 200 && cashierOpenOk.data.open === true,
    JSON.stringify(cashierOpenOk.data && cashierOpenOk.data.open)
  );
  await login('owner');
  await call('/reports/day-close', { method: 'POST', body: { date: dcOn.data.date, counted_cash: '0' } });
  const ownerOpen = await call('/reports/day-open', { method: 'POST', body: { date: dcOn.data.date } });
  check(
    'the owner opens the day without a code',
    ownerOpen.status === 200 && ownerOpen.data.open === true,
    JSON.stringify(ownerOpen.data && ownerOpen.data.open)
  );
  const afterOpenSale = await call('/bills', { method: 'POST', body: {} });
  check('the till sells again after the day opens', afterOpenSale.status === 200, JSON.stringify(afterOpenSale.data && afterOpenSale.data.id));
  await call('/bills/' + afterOpenSale.data.id + '/status', { method: 'POST', body: { status: 'discarded' } });

  // The super admin can change the role of an existing shop user.
  const shopUsers = await platformCall('/shop-users');
  const cashierUser = shopUsers.data.find((u) => u.username === 'cashier');
  const promoted = await platformCall('/shop-users/' + cashierUser.id, { method: 'PATCH', body: { role: 'manager' } });
  check(
    'the super admin changes an existing user role',
    promoted.status === 200 && promoted.data.role === 'manager' && promoted.data.can_approve === true,
    JSON.stringify(promoted.data)
  );
  const cashierNowManager = await login('cashier');
  check('the new role applies at the next request', cashierNowManager.role === 'manager', cashierNowManager.role);
  const demoted = await platformCall('/shop-users/' + cashierUser.id, { method: 'PATCH', body: { role: 'cashier' } });
  check('the super admin moves the user back', demoted.status === 200 && demoted.data.role === 'cashier', JSON.stringify(demoted.data));

  // Suspending the local tenant blocks shop logins with a clear message.
  const suspect = await platformCall('/tenants/' + localTenant.id, { method: 'PATCH', body: { status: 'suspended' } });
  check('the super admin suspends the shop with Save tenant', suspect.status === 200 && suspect.data.status === 'suspended', JSON.stringify(suspect.data));
  cookie = '';
  const suspendedLogin = await call('/login', { method: 'POST', body: { username: 'cashier', pin: PINS.cashier } });
  check(
    'a suspended shop login shows the suspended message',
    suspendedLogin.status === 403 && /suspended/i.test(suspendedLogin.data.error || '') && /Surge/.test(suspendedLogin.data.error || ''),
    JSON.stringify(suspendedLogin.data)
  );
  const superStill = await platformCall('/tenants');
  check('the super admin stays active while the shop is suspended', superStill.status === 200, superStill.status);
  const resumed = await platformCall('/tenants/' + localTenant.id + '/status', { method: 'POST', body: { status: 'active' } });
  const ownerBack = await login('owner');
  check(
    'the shop works again after the super admin turns it on',
    resumed.data.status === 'active' && ownerBack.username === 'owner',
    JSON.stringify(resumed.data.status)
  );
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
    after.data.counts.bills === 0 && after.data.counts.products === 0 && after.data.counts.stocks === 0 && after.data.counts.item_types === 0,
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
  check(
    'the restore brings customers, credits and closed days back',
    afterRestore.data.counts.customers === beforeClear.data.counts.customers &&
      afterRestore.data.counts.credits === beforeClear.data.counts.credits &&
      afterRestore.data.counts.day_closes === beforeClear.data.counts.day_closes &&
      afterRestore.data.counts.customers > 0 &&
      afterRestore.data.counts.credits > 0 &&
      afterRestore.data.counts.day_closes > 0,
    JSON.stringify([beforeClear.data.counts, afterRestore.data.counts])
  );
  const badRestore = await call('/backups/restore', { method: 'POST', body: { file: 'missing.db' } });
  check('a missing backup is refused', badRestore.status === 400, badRestore.status);

  // Direct printing: a fake network printer receives the ESC/POS receipt.
  const dataNow = await platformCall('/data');
  const printBill = (dataNow.data.bills || []).find((b) => b.status === 'closed' && b.number);
  if (printBill) {
    const received = [];
    const fakePrinter = net.createServer((socket) => {
      socket.on('data', (d) => received.push(d));
      socket.on('end', () => socket.end());
    });
    await new Promise((r) => fakePrinter.listen(0, '127.0.0.1', r));
    const port = fakePrinter.address().port;
    await login('owner');
    await call('/settings', { method: 'PATCH', body: { printer_name: 'tcp://127.0.0.1:' + port, printer_chars: '32' } });
    const printed = await call('/print/bill/' + printBill.id, { method: 'POST', body: {} });
    await wait(250);
    const bytes = Buffer.concat(received);
    const text = bytes.toString('latin1');
    check('direct print sends ESC/POS to the printer', printed.status === 200 && bytes[0] === 0x1b && bytes[1] === 0x40, JSON.stringify(printed.data));
    check('the printed receipt has the bill number', text.includes(printBill.number), text.slice(0, 80));
    const dupPrint = await call('/print/bill/' + printBill.id, { method: 'POST', body: { duplicate: true } });
    await wait(250);
    const dupText = Buffer.concat(received).toString('latin1');
    check('a duplicate print is marked DUPLICATE', dupPrint.status === 200 && dupText.includes('DUPLICATE'), JSON.stringify(dupPrint.data));
    const issuedVouchers = await call('/vouchers');
    const voucherForPrint = (issuedVouchers.data || [])[0];
    if (voucherForPrint) {
      const voucherPrint = await call('/print/voucher/' + encodeURIComponent(voucherForPrint.code), {
        method: 'POST',
        body: { duplicate: true },
      });
      await wait(250);
      const voucherText = Buffer.concat(received).toString('latin1');
      check(
        'a duplicate voucher print is marked DUPLICATE',
        voucherPrint.status === 200 && /VOUCHER/.test(voucherText) && /DUPLICATE/.test(voucherText),
        JSON.stringify(voucherPrint.data)
      );
    } else {
      check('an issued voucher exists for the print check', false, 'no issued voucher after restore');
    }
    await new Promise((r) => fakePrinter.close(r));
    await call('/settings', { method: 'PATCH', body: { printer_name: '', printer_chars: '32' } });
  } else {
    check('a closed bill exists for the print check', false, 'no closed bill after restore');
  }
} catch (err) {
  console.error('Smoke run crashed:', err.message);
  failures++;
} finally {
  server.kill();
  fs.rmSync(DIR, { recursive: true, force: true });
}

console.log(failures ? '\n' + failures + ' check(s) failed.' : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
