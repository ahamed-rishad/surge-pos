# Surge POS

A local-first point of sale and stock suite for a small shop. It runs on one
Windows PC with no internet, keeps every record in one SQLite file, and opens in
any browser. No npm packages, no build step, no cloud account.

Current version: **0.8**. See [CHANGELOG.md](CHANGELOG.md) for what each release
changed and [docs/04-roadmap.md](docs/04-roadmap.md) for what comes next.

## What it does

| App | What it does |
| --- | --- |
| **Sell** | Scan or type an item code, take cash and card on one bill, hold bills, returns, exchanges with a refund, vouchers, loyalty credits, void, 60 mm receipt |
| **Inventory** | Item types with size sets, products, stock received as shipments, stock adjustments with a reason, CSV import, opening stock |
| **Labels** | Label sheet from a CSV or the stock list, paper size, columns, margins, Code 39 barcode, print preview |
| **Reports** | Day report, stock report, custom reports for a date range, audit log |
| **Shop settings** | Business details, discounts, loyalty, receipt footer, cost cipher, users, approval codes, item types, backups |
| **Platform** | Super admin console: tenants, apps per tenant, custom fields, shop users, data control |

Every sale moves stock, because stock is a ledger: each receive, sale, return,
adjustment and void is a row, and the quantity on hand is the sum of those rows.
That is why two tills can sell the same size offline and the stock still adds up.

Returns and void use a 6 digit approval code from a standard authenticator app
(TOTP). The owner never needs a code. A manager uses their own code. A cashier
needs the code of the owner or a manager. One code works one time.

The shop data is protected in three ways:

- **Daily backup** by the app itself, with a **Backups** screen to make a copy
  on demand and to restore one while the app runs.
- **Password change at first start.** The known first passwords work one time
  only; each user must choose their own before the shop opens.
- **Data control.** The super admin can delete one bill, one stock, or whole
  groups of test data, without leaving a record behind.

## Requirements

- Windows 10 or 11 with [Node.js](https://nodejs.org) 22 or newer (24 is best).
  Install it once. No internet is needed after that.
- A browser: Chrome, Edge or Firefox.
- Optional: a USB barcode scanner that types like a keyboard, and any printer for
  labels or the 60 mm receipt.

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
- The app makes one backup a day by itself and keeps the newest 30. **Shop settings
  → Backups** lists them and restores one. Copy that folder to a USB drive now and
  then, because the copies sit on the same PC as the data.

## One PC, one shop

This build runs one shop per PC. The shop in `data/pos.db` is tenant `T-0001`, and
every shop user on the PC reads and writes that one file. The platform console can
make more tenant records, but a tenant record alone does not give a new shop its own
live data; that needs the hosted server (see below).

The owner of the PC is the super admin. The super admin login (`superadmin`) is the
only login that sees the platform console. It cannot sell. It manages the tenant
record, the apps, the shop users and the data control.

## The hosted plan

The data model is ready for a hosted version:

1. **Append-only facts.** Stock changes are rows, bills carry a device number, so a
   sync cannot double count.
2. **Operation log.** Every write also goes to `op_log` with an id, device, time and
   payload. `GET /api/sync/pending` shows the queue to an Admin.
3. **One database file.** The same schema can sit behind a hosted server, or move to
   Postgres with the same tables.

To finish it you need a hosted copy of `server.js`, HTTPS, one database per tenant,
a push and pull endpoint that applies `op_log` rows once by `op_id`, and a service
worker so the screens open offline. Details are in
[docs/01-technical-guide.md](docs/01-technical-guide.md).

## Documents

| File | For |
| --- | --- |
| [docs/01-technical-guide.md](docs/01-technical-guide.md) | Install, share the app on a USB stick, update it, the API, the data model, backups, troubleshooting |
| [docs/02-owner-guide.md](docs/02-owner-guide.md) | The shop owner and staff: selling, returns, stock, labels, reports, settings, the daily routine |
| [docs/03-test-cases.md](docs/03-test-cases.md) | Technical checks and user acceptance tests, with expected results |
| [docs/04-roadmap.md](docs/04-roadmap.md) | The next features, in order, with what each one needs |
| [CHANGELOG.md](CHANGELOG.md) | What each release changed |

## Project layout

```
server.js            HTTP server, login sessions, static files, /api routes
src/api.js           shop API (inventory, selling, returns, reports, users, settings)
src/platform.js      platform API (tenants, apps, custom fields, data control)
src/db.js            schema, seed data, settings, stock ledger, operation log
src/util.js          ids, password hashing, money, cost code, TOTP, CSV
src/backup.js        daily backup, manual backup, live restore
public/index.html    the rail, the work column and the detail column
public/app.js        the screen logic for every app
public/style.css     the look of the app
public/receipt.html  printable 60 mm receipt
public/receipt.js    receipt and voucher print page
scripts/smoke.js     end-to-end test of the main flow
scripts/fresh.js     start a new empty shop
scripts/consolidate-stock.js  one time opening stock
start-windows.bat    double-click launcher
```

## Tests

```
npm run smoke
```

It starts its own server on port 3411 with a throwaway data folder, so the shop data
is never touched. It checks the first password change, the backup, logins, items,
stocks, bills, returns, the refund, approval codes, reports, platform tenants, custom
fields, the data control and a restore. It prints `All checks passed.` or a list of
failures.

## License

You may use, copy, change and share this code, including in a shop you run for
someone else. Keep this notice with the copies you pass on. The shop data in
`data/` and `backups/` is not part of the code and is not covered by this notice.
