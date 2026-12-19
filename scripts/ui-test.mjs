// Browser regression test against a throwaway data folder.
// Run: node scripts/ui-test.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';

const PORT = 3427;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-uitest-'));
const base = 'http://127.0.0.1:' + PORT;
let cookie = '';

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

async function callApi(path, { method = 'GET', body } = {}) {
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

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(base + '/api/bootstrap');
      if (r.ok) return;
    } catch {}
    await wait(100);
  }
  throw new Error('server did not start');
}

let failures = 0;
function check(name, ok, extra = '') {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  ' + extra));
  if (!ok) failures++;
}

try {
  await waitForServer();

  // First start: change the owner password.
  await callApi('/login', { method: 'POST', body: { username: 'owner', pin: '1234' } });
  await callApi('/users/me/password', {
    method: 'POST',
    body: { username: 'owner', current_password: '1234', password: '4321' },
  });

  cookie = '';
  const loginRes = await callApi('/login', { method: 'POST', body: { username: 'owner', pin: '4321' } });
  check('api login works', loginRes.status === 200, JSON.stringify(loginRes.data));

  // Seed one item type and one product with a known code.
  const typeRes = await callApi('/item-types', {
    method: 'POST',
    body: { name: 'Shirts', sizes: ['S', 'M', 'L'] },
  });
  const typeId = typeRes.data.id;
  await callApi('/products', {
    method: 'POST',
    body: { item_type_id: typeId, custom_name: 'Test shirt', cost: '100', marked_price: '200', sizes: [{ size: 'M', qty: 5 }] },
  });

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(base);

  // Login through the UI, including the forced password change on a fresh shop.
  // On a seeded shop the normal login is enough; keep both paths.
  const forced = await page.getByText('Choose your own password').isVisible().catch(() => false);
  if (forced) {
    await page.getByLabel('Current password').fill('1234');
    await page.getByLabel('New password').fill('4321');
    await page.getByLabel('Repeat the new password').fill('4321');
    await page.getByRole('button', { name: 'Save password' }).click();
  } else {
    await page.getByLabel('Username').fill('owner');
    await page.getByLabel('Password').fill('4321');
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await page.waitForSelector('#app', { timeout: 10000 });
  check('UI login reaches the app', await page.locator('#app').isVisible());

  // Cash sale.
  await page.getByTestId('scan').fill('100001');
  await page.getByTestId('scan').press('Enter');
  await page.waitForTimeout(500);
  await page.getByTestId('pay-cash').fill('200');
  await page.getByTestId('pay-cash').press('Enter');
  await page.getByTestId('pay-close').click();
  await page.waitForSelector('#ask-dialog[open]', { timeout: 5000 }).catch(() => {});
  if (await page.locator('#ask-dialog[open]').isVisible().catch(() => false)) {
    await page.getByTestId('ask-ok').click();
  }
  await page.waitForSelector('#result-dialog[open]', { timeout: 10000 });
  check('cash sale shows a result', await page.locator('#result-dialog[open]').isVisible());
  await page.getByTestId('result-close').click();

  // Duplicate list shows the sale.
  await page.getByTestId('pos-tab-duplicate').click();
  await page.waitForSelector('#dup-list .bill-row', { timeout: 8000 });
  const dupRows = await page.locator('#dup-list .bill-row').count();
  check('duplicate list shows the sale', dupRows >= 1, String(dupRows));

  // Inventory shows zero damaged for the sold code's sibling? Check column exists.
  await page.locator('#app-nav [data-view="inventory"]').click();
  await page.waitForTimeout(600);
  check('inventory view loads', await page.locator('#tab-inv-products').isVisible());

  // Stocktake panel opens.
  await page.locator('button[data-inv="stocktake"]').click();
  await page.waitForTimeout(600);
  check('stocktake panel opens', await page.locator('#stk-start').isVisible());

  // Reports panel opens.
  await page.locator('#app-nav [data-view="reports"]').click();
  await page.waitForTimeout(800);
  check('reports view loads', await page.locator('#tab-reports').isVisible());

  await browser.close();
} catch (e) {
  console.error('ERROR', e && e.stack ? e.stack : e);
  failures++;
} finally {
  try { server.kill('SIGTERM'); } catch {}
}

console.log(failures === 0 ? '\nAll UI checks passed.' : '\n' + failures + ' UI check(s) failed.');
process.exit(failures === 0 ? 0 : 1);