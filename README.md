# Shop POS — local first

A point-of-sale and stock app for one small shop. It runs on one Windows PC with no
internet. It is built so that a cloud version with sync can be added later without
a rewrite.

## Requirements

- Windows PC with [Node.js](https://nodejs.org) 22 or newer installed once.
- A USB barcode scanner that types like a keyboard (keyboard-wedge).
- A browser: Chrome, Edge or Firefox.

There are **no npm packages to install**. Node's own SQLite module holds the data,
so the whole folder can be copied to another PC as it is.

## Run it on the shop PC

1. Copy this folder to the PC, for example `C:\ShopPOS`.
2. Double-click `start-windows.bat`.
3. The browser opens `http://localhost:3001`.
4. Log in. The first run makes these users:

   | User      | PIN  | Role    |
   |-----------|------|---------|
   | `owner`   | 1234 | Admin   |
   | `manager` | 2222 | Manager |
   | `cashier` | 3333 | Cashier |

   Change all three PINs in **Admin → Users** the first day.

To stop the app, close the black window or press Ctrl+C in it.

## Where the data lives

- `data/pos.db` — the database (SQLite). Copy this file to move or restore data.
- `data/pos.db-wal`, `data/pos.db-shm` — SQLite helper files; copy them too
  when the app is stopped.
- `backups/` — copies made by `npm run backup` (or `node scripts/backup.js D:\Backups`).

### Backups

- Run `start-windows.bat` first, then in a second window:
  `node scripts/backup.js "D:\Backups"` — it keeps the newest 30 files.
- Add a Windows Task Scheduler job that runs that command once a day.
- Copy the backup folder to a USB drive or Google Drive now and then.
- Test a restore on a spare PC before you rely on it.

## What works now

- Login with roles: Admin, Manager, Cashier.
- Items: item types with size sets, products with cost and prices, one SKU per size.
- Target price to marked price: target + 25%, rounded to cents.
- Stock is a ledger. Every receive, sale, return, adjustment and void is a row.
  Quantity is always the sum of the rows.
- Stock adjustments with a reason.
- Opening stock CSV import.
- Label CSV export, one row per SKU with a `copies` column.
- Selling: scan or type a code, bill discount, per-line discount, hold and resume
  bills, cash or card, stock guard.
- Receipt page at 60 mm width with marked price, discount, price, bill barcode and
  the loyalty credit barcode.
- Returns from the receipt number, 4-day window, innerwear blocked, approval code.
- Voucher issue, voucher redemption, loyalty credit issue and redemption.
- Void with an approval code.
- Daily report, stock report, audit log.
- Approval codes use a standard 6-digit authenticator code (TOTP). Show your
  secret in **Admin → My authenticator** and add it to a free app.

Not built yet: shift/cash reconciliation screen, stocktake sessions, goods receipt
list, custom fields, super-admin multi-business layer, the separate label app,
encrypted backup file format, direct ESC/POS printing from the browser.

## Taking it to another PC

1. Stop the app on the old PC.
2. Copy the whole folder, including `data/`.
3. Install Node.js on the new PC (the offline `.msi` installer is fine).
4. Double-click `start-windows.bat` on the new PC.
5. Log in and check stock and one test sale.

Change `device_code` in the settings table if the new PC is a second till, so bill
numbers cannot collide. (The Admin screen does not show this field yet.)

## The cloud plan (phase 2)

The app is ready for sync in three ways:

1. **Append-only facts.** Stock changes are rows in `stock_moves`. Bills are rows
   with a device number. Two devices can sell the same SKU offline and the stock is
   still correct after sync, because it is a sum, not a stored number.
2. **Operation log.** Every write also goes to `op_log` with an id, device, time and
   payload (`GET /api/sync/pending` shows the queue for an Admin). The server copies
   these rows to the cloud in order.
3. **One database file.** The same SQLite schema can run behind a hosted server, or
   be replaced by Postgres with the same tables.

To finish phase 2 you need: a hosted copy of `server.js`, HTTPS, a login that is not
shared between shops (a tenant id on every row), a push/pull sync endpoint that
applies `op_log` rows idempotently by `op_id`, and a service worker that lets the
browser cache the screens while offline. Nothing in the current code blocks this.

## Files

```
server.js            HTTP server, login session, static files, /api routes
src/api.js           all API routes (inventory, selling, returns, reports)
src/db.js            schema, seed data, settings, stock ledger, op log
src/util.js          ids, PIN hashing, money, cost code, TOTP, CSV
public/index.html    the app screens
public/app.js        screen logic
public/receipt.html  printable 60 mm receipt
scripts/smoke.js     end-to-end test of the main flow
scripts/backup.js    database backup
start-windows.bat    double-click launcher
```

Run the test with `npm run smoke`. It uses a temporary database, so shop data is
never touched.
