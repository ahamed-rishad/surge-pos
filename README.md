# Surge POS

A local-first point of sale and stock suite for a small shop. It runs on one
Windows PC with no internet, keeps every record in one SQLite file, and opens in
any browser. No npm packages, no build step, no cloud account.

Current version: **1.5.1**. See [CHANGELOG.md](CHANGELOG.md) for what each release
changed.

## What it does

| App | What it does |
| --- | --- |
| **Sell** | Scan or type an item code, take cash and card on one bill, hold bills, returns and exchanges with resellable or damaged stock, stacked vouchers, one loyalty code per bill, refunds on a bill below zero with approval, void, customer phone on a bill, recent bill lists with search, type, date and sort, duplicate bill and voucher copies, 60 mm receipt, direct ESC/POS printing |
| **Inventory** | Item types with size sets, products, stock received as shipments, stock view with return to supplier, stock adjustments with a reason, stocktake sessions with counted pieces and differences, quarantine bucket for damaged returns, CSV import, opening stock |
| **Labels** | Label sheet from a CSV or the stock list, saved paper and grid layout designer with up to five layouts, per-field size, font and alignment, Code 39 barcode, preview window |
| **Reports** | Day report with payments by user, stock report, stock watch (low stock and slow stock), custom reports for a date range, audit log, customers with loyalty history, day close with open and reopen control |
| **Shop settings** | Business details, marked price markup %, discounts, loyalty, receipt builder and printer, cost cipher, users, approval codes, item types, backups, tills |
| **Platform** | Super admin console: overview, tenants (general settings, features, custom fields, users and roles, suspend), roles and permissions, data control for the picked tenant |

The owner makes the item types. A new shop starts with none. The business name,
address and phone start from the platform tenant record. Default discount and loyalty
are empty until the owner sets them.

Every sale moves stock, because stock is a ledger: each receive, sale, return,
adjustment and void is a row, and the quantity on hand is the sum of those rows.
That is why two tills can sell the same size offline and the stock still adds up.

Returns, refunds, voids and opening a closed day use a 6 digit approval code from
a standard authenticator app (TOTP). The owner never needs a code. A manager uses
their own code. A cashier needs the code of the owner or a manager. One code works
one time.

Day close is on for every shop. The shop closes the day with a cash count and can
open it again when it sells later. While the day is closed the till cannot sell
until someone opens the day.

The shop data is protected in three ways:

- **Automatic backup** by the app itself, one copy a day or one an hour, with an
  extra copy folder (USB drive or network folder) and a **Backups** screen to make,
  copy and restore a backup while the app runs.
- **Password change at first start.** The known first passwords work one time
  only; each user must choose their own before the shop opens.
- **Data control.** The super admin can delete one bill, one stock, or whole
  groups of test data, without leaving a record behind.

## Requirements

- Windows 10 or 11 with [Node.js](https://nodejs.org) 22 or newer (24 is best).
  Install it once. No internet is needed after that. On a new PC, copy or clone
  the project folder, install Node, and start the app: the data folder, database
  and first logins are made on the first start. No npm install, build step or
  database setup is needed.
- A browser: Chrome, Edge or Firefox.
- Optional: a USB barcode scanner that types like a keyboard, and any printer for
  labels or the 60 mm receipt. A thermal receipt printer can print direct with
  ESC/POS over a network socket, a Windows printer queue or an `lp` queue.

You do not need to install anything with npm. The app uses the SQLite driver that
ships inside Node.

## Quick start

1. Copy this folder to the PC, for example `C:\ShopPOS`.
2. Double-click `start-windows.bat`. A black window opens; leave it open.
3. The browser opens `http://localhost:3001`.
4. Log in. On a new installation these logins exist:

   | User | First password | Role |
   | --- | --- | --- |
   | `owner` | 1234 | Admin (owner) |
   | `manager` | 2222 | Manager |
   | `cashier` | 3333 | Cashier |
   | `superadmin` | 9999 | Super admin |

   The first password works one time only. Right after the login the app asks for
   a new password and does not open the shop until it is set. Each user does this
   at their own first login.

5. Set the business name, address, phone and currency in **Shop settings → Shop**.

On macOS or Linux, run `node server.js` in the folder and open the same address.

To stop the app, close the black window or press Ctrl+C in it.

## Where the data lives

```
data/pos.db          the whole shop (SQLite)
data/pos.db-wal      SQLite helper files, next to it while the app runs
data/pos.db-shm
backups/             the daily and manual copies
```

- Copy the folder to move the app. Copy `data/` only when you want that shop data
  on the new PC.
- `POS_DATA_DIR` moves the data folder, `POS_BACKUP_DIR` moves the backup folder,
  `PORT` changes the port (default 3001).
- The app makes a backup by itself (one a day or one an hour, set in **Shop settings
  → Backups**) and keeps the newest 30. Set **Extra copy folder** there to copy each
  backup to a USB drive or a network folder, or press **Copy latest now**. The
  Backups screen lists them and restores one.

## One shop, one or more tills

This build runs one shop per PC. The shop in `data/pos.db` is tenant `T-0001`, and
every shop user reads and writes that one file.

More than one PC can sell in the same shop. The main PC runs the app and holds the
data. A second PC on the same shop network opens the app in its browser at the main
PC's address, for example `http://192.168.1.20:3001`, and works on the same data at
the same time. No sync or copy is needed. Each browser has its own till code (A, B,
C and so on) in **Shop settings → Tills**; bill numbers start with the till code, so
the owner can see which till made a sale. Keep the main PC switched on while another
till sells.

The owner of the PC is the super admin. The super admin login (`superadmin`) is the
only login that sees the platform console. It cannot sell. It manages the tenant
record, the apps, the shop users and the data control.

## Documents

| File | For |
| --- | --- |
| [docs/02-owner-guide.md](docs/02-owner-guide.md) | The shop owner and staff: selling, returns, stock, labels, reports, settings, tills, the daily routine |
| [CHANGELOG.md](CHANGELOG.md) | What each release changed |
| [LICENSE](LICENSE) | The license for this software |

## Project layout

```
server.js            HTTP server, login sessions, static files, /api routes
src/api.js           shop API (inventory, selling, returns, reports, users, settings)
src/platform.js      platform API (tenants, apps, custom fields, data control)
src/db.js            schema, seed data, settings, stock ledger, operation log
src/util.js          ids, password hashing, money, cost code, TOTP, CSV
src/permissions.js   the permission list and the three built-in roles
src/backup.js        daily backup, manual backup, live restore
src/printer.js       ESC/POS receipt builder and printer transport
public/index.html    the rail, the work column and the detail column
public/app.js        the screen logic for every app
public/style.css     the look of the app
public/receipt.html  printable 60 mm receipt
public/receipt.js    receipt and voucher print page
docs/02-owner-guide.md  the shop owner guide
scripts/smoke.js     end-to-end test of the main flow
scripts/ui-test.mjs  browser regression test (needs Playwright)
scripts/fresh.js     start a new empty shop
scripts/consolidate-stock.js  one time opening stock
scripts/win-raw-print.ps1  raw print helper for Windows printer queues
start-windows.bat    double-click launcher
```

## Tests

```
npm run smoke
```

It starts its own server on port 3411 with a throwaway data folder, so the shop data
is never touched. It checks the first password change, the backup, logins, items,
stocks, bills, stacked vouchers and change vouchers, returns with conditions,
exchanges, refunds with approval, duplicate vouchers, bill search, approval codes,
reports including by-user and stock watch, stocktake, backup mode and extra copy,
platform tenants, custom fields, tenant suspend and the role change, customers,
day close and reopen, till codes, supplier credits, direct printing to a local fake
printer, the data control and a restore, plus the v1.5 layaway, tab order, phone
search, damaged stock and drill-down flows. It prints `All checks passed.`
or a list of failures.

Browser checks: `npm run ui:test` (requires Playwright; run `npm install -D playwright` and `npx playwright install chromium` first).

## License

See [LICENSE](LICENSE). You may use, copy, change and share this code, including in
a shop you run for someone else. Keep the license notice with the copies you pass
on. The shop data in `data/` and `backups/` is not part of the code and is not
covered by the license.
