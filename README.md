# Surge POS — local first

Version 0.7. An exchange can now give money back. When the returned piece costs
more than the new piece, the screen shows the refund due and the bill closes with a
negative cash payment. The stock moves stay right (the returned piece goes back, the
new piece goes out) and the day report shows a **Refunds paid** card. A sale bill still
cannot go below zero. The Returns heading now depends on the role: the owner reads
that no code is needed. The Data control tab is tidier: it refuses to clear the stock
while bills still use the items, it deletes the returns and exchanges that belong to a
deleted bill, and it keeps the used approval codes unless you ask for them.

Version 0.6. The super admin has a Data control tab in the Platform console: it
shows how many bills, stocks, items, codes, users and audit rows are on the PC, it
deletes one bill or one stock, and it clears whole groups (bills and returns, stocks
and items, audit log, used approval codes). A stock or an item that is on a bill is
protected. To start a new shop with no test data, stop the server and run
`npm run fresh`: it saves the old database in `backups/` and makes an empty one on
the next start. A clear resets the numbering, so the first bill is A000001 again.
Three guides are in `docs/`: the technical guide, the business owner guide and the
test cases.

Version 0.5. A stock is one shipment and can hold many items, so one delivery is
added in one go. The item list shows the stock number, filters by item type and
sorts by name, newest stock or stock number. The stock pop-up edits the item
information and the pieces together. Each import becomes a new stock and there is
a CSV template to fill in. Labels has tabs (Custom, Bulk, Import), label and paper
settings in a pop-up, and a preview you can open in the browser. Reports has tabs
(Overview, Custom reports, Audit logs). Settings is locked until you press Edit
settings, uses passwords instead of PINs, and keeps approval codes and item types
in their own tabs. The owner never needs an approval code.

Version 0.4. The Inventory app now has a tabs bar (Products, Add stock, Import stock).
Stock is added as a stock: one product, its sizes and the pieces. Only sizes with
pieces make a stock record. Item codes are sequential numbers and are also the SKU
primary key. Stock changes use a pop-up, and the Sell screen title is set per tenant
by the super admin.

Version 0.3. The Sell page now has four tabs (Sell, Returns, Exchanges, Held bills).
It shows change due before the bill closes, takes cash and card on one bill, lets any
user change the price of a line for that bill only, searches items by name or code,
and uses pop-ups in place of message boxes.

A small platform for shop apps. It runs on one Windows PC with no internet. The
first apps are Inventory, POS and Labels. A super admin can make more tenants when
the platform is hosted in the cloud.

## The screen

Three columns:

1. **Left rail** — the apps. Press ☰ to show or hide the app names.
2. **Middle** — the work: lists and edit forms.
3. **Right** — the result: totals, item detail, label sheet, tenant settings.

## Apps and rules

| App | What it does | Needs |
|-----|--------------|-------|
| Inventory | Products, sizes, stock ledger, stock adjustments, CSV import | nothing |
| POS | Selling, bills, returns, vouchers, reports | Inventory |
| Labels | Reads a CSV or the stock list and prints a label sheet | nothing |

Inventory can run alone. POS is only on when the tenant also has Inventory, because
a sale must move stock. The super admin sets the custom fields a tenant may use; the
same fields can print on a label.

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

   | User        | PIN  | Role        |
   |-------------|------|-------------|
   | `owner`     | 1234 | Admin       |
   | `manager`   | 2222 | Manager     |
   | `cashier`   | 3333 | Cashier     |
   | `superadmin`| 9999 | Super admin |

   Change all four PINs the first day. Staff change their own PIN in **My profile**.
   The shop Admin changes other PINs in **Shop settings → Users**.

   The super admin sees only the **Tenants** app. Shop users never see it.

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
  secret in **Reports** or **Shop settings** and add it to a free app.
- Label app: reads a CSV or the stock list. Each label is 2 by 2 inch by default.
  Set the paper (A4, Letter, A3, A5, 4x6 or a custom size), the page margin, the
  gap, the columns and the font size. The sheet fits the labels to the paper and
  prints on any printer the browser can see. The barcode is Code 39.
- Custom fields: the super admin adds fields per tenant (text, number, date or pick
  list). They show in the Inventory product form and can print on a label.
- Platform console: the super admin makes tenants, sets their apps, suspends and
  restarts them, and edits their contact details and custom fields.

Not built yet: shift/cash reconciliation screen, stocktake sessions, goods receipt
list, one database per tenant on a shared hosted server, encrypted backup file
format, direct ESC/POS printing from the browser.

## Taking it to another PC

1. Stop the app on the old PC.
2. Copy the whole folder, including `data/`.
3. Install Node.js on the new PC (the offline `.msi` installer is fine).
4. Double-click `start-windows.bat` on the new PC.
5. Log in and check stock and one test sale.

Change `device_code` in the settings table if the new PC is a second till, so bill
numbers cannot collide. (The Admin screen does not show this field yet.)

## Tenants on this PC

This PC runs one tenant: the shop in the `data/` folder. The super admin can make
more tenants in **Tenants**, but a new tenant record only proves the setup. To give
a new tenant its own live data you need the hosted server (phase 2). On this PC,
all shop users read and write the same `data/pos.db`.

The local tenant is `T-0001`. If you suspend it, the shop apps close for all staff.
Set it back to **Active** in the platform console to open them again.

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
src/api.js           shop API routes (inventory, selling, returns, reports)
src/platform.js      platform API (tenants, apps, custom fields)
src/db.js            schema, seed data, tenants, settings, stock ledger, op log
src/util.js          ids, PIN hashing, money, cost code, TOTP, CSV
public/index.html    the rail, the work column and the detail column
public/app.js        screen logic for every app
public/receipt.html  printable 60 mm receipt
scripts/smoke.js     end-to-end test of the main flow
scripts/backup.js    database backup
start-windows.bat    double-click launcher
```

Run the test with `npm run smoke`. It uses a temporary database, so shop data is
never touched.
