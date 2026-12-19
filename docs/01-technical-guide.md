# Surge POS — Technical guide

**Who this is for:** you, as the super admin, platform owner and developer of this app.
**Version:** 1.5.0 (December 2026)
**What it is:** a local-first shop system that runs on one Windows PC. No internet is needed. Node.js serves one web page and one SQLite file holds all the data.

---

## 1. The parts of the system

| Part | Folder | What it does |
| --- | --- | --- |
| Web server | `server.js` | Serves the files and the API on one port. Reads the session cookies and sends each request to the shop API or the platform API. |
| Shop API | `src/api.js` | Everything a shop user can do: items, stocks, bills, returns, labels, reports, users, settings. |
| Platform API | `src/platform.js` | The super admin console: tenants, apps, custom fields, shop users and **data control**. |
| Database | `src/db.js` | Creates the tables, seeds the first run, holds the settings and the stock and bill helpers. |
| Permissions | `src/permissions.js` | The permission keys and the built-in Owner, Manager and Cashier roles. |
| Utility | `src/util.js` | Money in cents, password hashing, TOTP approval codes, CSV helpers. |
| Screen | `public/index.html`, `public/app.js`, `public/style.css` | The single page app. |
| Receipt | `public/receipt.html`, `public/receipt.js` | The print page for a bill or a voucher. |
| Backups | `src/backup.js` | One copy of the database a day, a manual copy, and a restore that runs while the app is on. |
| Tools | `scripts/` | `smoke.js` (API test), `fresh.js`, `consolidate-stock.js` (one time opening stock). |
| Data | `data/pos.db` | The whole shop. It has `-wal` and `-shm` files next to it while the server runs. |

There are no npm packages. The app uses the SQLite driver inside Node (`node:sqlite`). Node 22.5 or newer is needed. Node 24 is recommended.

---

## 2. Install on a PC

### 2.1 First install
1. Install Node.js 24 LTS from nodejs.org. Accept the defaults.
2. Copy the app folder to the PC, for example `C:\SurgePOS`.
3. Double-click `start-windows.bat`, or open a terminal in the folder and run `node server.js`.
4. Open `http://localhost:3001` in the browser.
5. The first start makes the database, the three shop users and the tenant record. It does not make item types: the owner adds them in **Shop settings → Item types**.
6. Log in as `superadmin` / `9999`. The app asks for a new password. The default one works one time only.
7. Log in as `owner` / `1234` (shop login). The app asks for a new password.
8. Do the same at the first login of `manager` / `2222` and `cashier` / `3333`.
9. Set the business name, address, phone and currency in **Shop settings → Shop** if you want other values. Until then the shop shows the business name, address and phone of the tenant record. Default discount, loyalty % and loyalty minimum start empty. The receipt footer starts empty and prints the standard text; type your own to change it.

The first run prints these logins in the terminal. They are defaults, not secrets: every user must replace the default password at the first login, and no other API call works before that. Existing databases get the same rule: on start the app checks the three shop logins and the super admin for a default password and sets `users.must_change_pin` on any match.

The first-start pop-up asks for four things: the username, the current password, the new password and a repeat of the new password. While `must_change_pin` is set, `/api/users/me/password` and `/api/platform/me/password` refuse a `username` that does not match the logged-in login. The username is not needed once the password is changed.

### 2.2 A really clean install
Two ways, both give an empty shop with fresh numbering (bills start again at `A000001`).

**A. Delete the database before the first start**
- Do not copy `data/` from another PC.
- Or delete `data/pos.db`, `data/pos.db-wal` and `data/pos.db-shm` while the server is stopped.

**B. Use the script**
```
npm run fresh
```
or `node scripts/fresh.js`. It copies the current database into `backups/before-fresh-<date>.db`, deletes the live file, and the next start makes a new shop. Stop the server first.

### 2.3 Clear data from the screen (no file work)
Log in as `superadmin` → **Platform** → **Tenants** → press the tenant → **Data control**. Data control works on the tenant picked in Tenants. With no tenant picked it asks for one. Only the tenant that runs on this PC has live records here; for any other tenant the screen says so and the API answers `404`.
- See counts of every table.
- Delete one bill, or one stock (with its items and codes). A deleted bill takes its lines, payments, stock moves, its vouchers and its loyalty credit with it, and also the returns and exchanges that were started from it.
- Clear groups: bills and returns, stocks and items, audit log, used approval codes. The stock group is refused while bills still use the items; clear the bills in the same step.
- A clear resets the bill, stock and item code counters. No line, payment, voucher or credit is left behind.
- You must type `DELETE` and confirm. The clear cannot be undone.
- Login users and the business settings are kept. The stock group also removes the item types, so the shop starts empty.

### 2.4 Environment variables

| Name | Default | Use |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port. |
| `HOST` | `0.0.0.0` | Listen address. Use `127.0.0.1` to keep it on one PC only. |
| `POS_DATA_DIR` | `./data` | Where `pos.db` lives. Use it to keep test and live data apart. |
| `POS_BACKUP_DIR` | `./backups` | Where the daily and manual backups go. |

On Windows, set them before the start:
```
set POS_DATA_DIR=D:\SurgeData
node server.js
```

### 2.5 Share the app with a shop PC (USB stick)
This is the whole process. It takes about 15 minutes on a new PC.

**On your own PC, make the release folder**
1. Take the app files only: `server.js`, `package.json`, `README.md`,
   `start-windows.bat`, and the folders `src/`, `public/`, `scripts/`, `docs/`.
   The release zip is built with:
   ```
   zip -qr pos-suite-v1.0.zip server.js package.json README.md CHANGELOG.md start-windows.bat .gitignore src public scripts docs
   ```
2. Leave out `data/`, `backups/`, `node_modules/` and any screenshot or zip file.
   The shop PC makes its own data on the first start. `data/` and `backups/` are in
   `.gitignore` for the same reason.
3. Copy the zip or the folder to a USB stick. Safely remove the stick.

**On the shop PC**
4. Install Node.js 24 from the offline `.msi` once. Open a new black window and run
   `node -v`. It must print `v24` or higher. Node 22.5 is the minimum.
5. Copy the folder to the PC. Use a plain local path such as `C:\SurgePOS`. Do not
   put it in `Downloads`, in a temp folder, or in OneDrive or another synced folder;
   a sync tool can lock the database file.
6. Open the folder and check these are at the top level: `start-windows.bat`,
   `server.js`, `package.json`, `src`, `public`.
7. Make a shortcut: right-click `start-windows.bat` → **Send to** → **Desktop
   (create shortcut)**. Rename the shortcut to **Surge POS**.
   To start the app with the PC, press Win+R, type `shell:startup`, and put a copy of
   the shortcut in that folder.
8. Double-click the shortcut. A black window opens and the browser opens
   `http://localhost:3001`. Leave the black window open while the shop is open.
9. Log in as `superadmin` / `9999`. The app asks for a new password. Then log in as
   `owner` / `1234` and do the same, then `manager` and `cashier`. Each one sets its
   own password at its own first login. The default password cannot be kept.
10. In **Shop settings → Shop**, set the business name, address, phone, the default
    discount and the marked price multiplier. Check the receipt footer and the tax
    note.
11. Make the item types and the sizes for this shop in **Shop settings → Item types**
    (the list starts empty), then add the first stock in **Inventory → Add stock**.
    One shipment holds many items.
12. Open **Shop settings → Backups**. Check the folder and the last copy. Press
    **Back up now** once, so there is a copy of the clean shop before the first sale.
13. Sell one test item and print the receipt. Then void it, or delete it in **Platform
    → Tenants → this shop → Data control**, so the real numbering starts clean.
14. If other devices in the shop must open the screen, allow port 3001 in Windows
    Firewall (Inbound Rules → New Rule → Port → TCP 3001) and open
    `http://<shop PC LAN address>:3001` from that device.

**Every day**
15. Start the PC, then the shortcut. The app makes one backup by itself.
16. At closing, print the day report and close the day in **Reports → Day close**.
    The black window can stay open; keep the PC on if the shop opens again tomorrow.

### 2.6 Update the app on the shop PC
Never copy a new `data/` or `backups/` folder over the old one.
1. On the shop PC, close the black window (or press Ctrl+C in it).
2. Open **Shop settings → Backups** first, if you can, and press **Back up now**. If
   the app is already closed, copy the whole `backups/` folder to the USB stick.
3. Copy the new files from the USB stick into `C:\SurgePOS` and allow Windows to
   replace the old files. Do not delete `data/` or `backups/`.
4. Double-click the shortcut. Open the page and press **Ctrl+F5**. The bottom of the
   side bar shows the new version (`v1.3.0`).
5. Sell one test item, then delete it in **Platform → Tenants → this shop → Data
   control** if it was a test.

If the new version does not start, put the old folder back. The `data/` folder was
never touched, so the shop records are the same.

---

## 3. Roles and permissions

Roles are stored in the `roles` table. Each role has a list of permission keys. The
super admin sets them in **Platform → Roles**, adds new roles and removes custom
roles that no user has. The full permission list and the default role matrix are in
[docs/05-user-roles.md](05-user-roles.md).

| Role | Login | Can do by default |
| --- | --- | --- |
| `super` (super admin) | platform login | Tenants, apps, custom fields, roles, shop user passwords, **data control**. Cannot sell. |
| `admin` (owner) | shop login | Every permission. **No approval code is ever needed.** Sees cost. |
| `manager` | shop login | Sell, returns and exchanges with **their own** approval code. Void bills. Inventory edits. Labels and layouts. Reports. Shop settings and users. No backups, no stock edit, no cost. |
| `cashier` | shop login | Sell, inventory view, labels use and reports. No settings, no additions and no edits. Returns and exchanges need the **owner's or a manager's** code. |

The app hides every app, tab and button the role cannot use. The API checks the same
permission on each route, so a hidden control cannot be called directly.

- Shop sessions last 12 hours. Platform sessions last 8 hours.
- Both sessions are `HttpOnly` cookies (`sid` and `psid`), one per login type.
- A platform login cannot call the shop API and a shop login cannot call the platform API.

### 3.1 Approval codes (TOTP)
- Each approver (owner, manager) has a TOTP key in `users.totp_secret`.
- The code is the 6 digit code from an authenticator app (Google Authenticator, Authy, Microsoft Authenticator).
- The server accepts a drift of ±3 steps (90 seconds) in `totpWindowMatch()` in `src/util.js`.
- One code can be used one time. Used codes are stored in the `approvals` table.
- The owner is written to the audit log as `approval_owner` and needs no code.
- The owner can reset an approver's key in **Shop settings → Approval codes → New key**. Then the approver adds the new key to the app. The button **Show my code setup** changes to **Hide my code setup** while the setup is open.

---

## 4. The data model

All money is stored as integer cents. All dates are ISO strings.

| Table | Holds |
| --- | --- |
| `settings` | Key/value pairs: business name, currency, VAT, discount defaults, `device_id`, counters. |
| `users` | Shop logins. `role` is a role id from `roles`; `pin_hash` holds the hashed **password**, `totp_secret` the approval key, `must_change_pin` marks a default password. |
| `roles` | Role name, permission keys JSON, and a `builtin` flag. Seeded with Owner, Manager and Cashier. Built-in roles cannot be deleted. |
| `sessions` | Shop login tokens. |
| `platform_users`, `platform_sessions` | Super admin logins. |
| `tenants` | The shop instance: name, code (`T-0001`), status, contact, settings JSON. |
| `tenant_apps` | Which apps a tenant has: `inventory`, `pos`, `labels`. |
| `tenant_fields` | Custom fields that the super admin adds for products or labels. |
| `item_types` | The types of item the shop sells. Each has sizes and an `exchangeable` flag. A fresh shop starts with none; the owner adds, edits and removes them in **Shop settings → Item types**. A type used by an item cannot be removed. |
| `stocks` | **One stock is one shipment.** Number `S-000001`, supplier, invoice, note, pieces. |
| `products` | One item model: type, brand, material, custom name, cost, marked price, `stock_id`. |
| `skus` | One size of a product. `code` is the 6 digit item code and the primary key. |
| `stock_moves` | The stock ledger. Each row is + or − pieces with a `kind` (`receive`, `sale`, `purchase_return`, `return`, `adjustment`, `void`), `stock_id` and `bucket` (`sellable` default, `quarantine` for damaged returns). Sellable stock on hand sums only `sellable` rows; damaged qty sums `quarantine`. |
| `bills` | One bill: `kind` (`sale` or `return`), `status` (`open`, `closed`, `void`, `discarded`), number, totals, optional `customer_id`, `original_bill_id` (parent for returns and exchanges), `override_reason`, `override_by`, `override_at` (exchange cash override). |
| `bill_lines` | The lines of a bill: description, qty, marked price, discount, selling price, kind (`sale`, `return`, `credit`). Return lines add `original_qty`, `returned_qty`, `source_line_id`, `condition` (`resellable` or `damaged`). Voucher lines add `voucher_id`, `voucher_amount`; loyalty lines add `loyalty_id`. |
| `payments` | Cash and card amounts for a closed bill. |
| `vouchers` | Voucher codes from a return, exchange or voucher overpay. `issued` / `redeemed` / `void`; `kind` (`return`, `exchange`, `exchange_cash_override`, `change`); `expires_at` optional; `source_bill_id` links a voucher to its bill. Old codes are never changed except status. |
| `loyalty_credits` | Loyalty codes from a sale. Single use. `original_amount` and `deducted` track a reduction or deduction after a return on that bill. |
| `stocktakes`, `stocktake_lines` | One stocktake session (`ST-000001`, stock or whole shop, note, status `open` / `closed` / `cancelled`) and one line per SKU with expected, counted and counted-by data. Posting books one `adjustment` move per difference with reason `stocktake <number>`. |
| `customers` | One row per phone number: name and phone. A bill links to it with `customer_id`. |
| `supplier_credits` | Credit notes from purchase returns: `SC-000001`, stock, supplier, invoice, amount at cost, items JSON, note, user. |
| `day_closes` | Old day close table, kept for backups. On start its rows move once into `day_sessions` (setting `day_sessions_migrated`). |
| `day_sessions` | One row per open or close of a day: date, `opened_at`, `opened_by`, `opened_by_name`, `closed_at`, `closed_by`, `closed_by_name`, `reopened_at`, `reopened_by_name`, counted cash, expected cash, difference, note. A day can be closed and opened again, so a date can have more than one row. |
| `audit_log` | Who did what and when. The shop sees it in Reports. |
| `approvals` | Used approval codes. |
| `op_log` | Append-only queue for a future cloud sync. |

**Stock on hand** for a code = `SUM(qty)` in `stock_moves` for that SKU where `bucket = 'sellable'`. Damaged pieces are a separate `quarantine` sum. There is no stored quantity to drift.

### 4.1 Numbering
- Bill numbers: `A000001` from `settings.bill_counter` and the till code. The till code comes from the `x-till` request header (one letter, default `A`), kept per browser in `localStorage.surge_till`. The server stores it for the request in `tillStore` (`src/util.js`) and uses it in bill numbers, `op_log` and stock moves. The bill counter is shared by all tills, so `A000001` and `B000002` never collide.
- Stock numbers: `S-000001` from `settings.stock_counter`.
- Stocktake numbers: `ST-000001` from `settings.stocktake_counter`.
- Item codes: 6 digits from `settings.sku_counter` (starts at 100000).

The data control clear resets these counters, so a fresh shop starts at `A000001` / `S-000001` / `100001`.

---

## 5. Workflows, step by step

### 5.1 Sell a bill
1. **Sell** tab → scan or type a code, name or size → **Add**. The price uses the bill discount (default 20%).
2. Change a line: type in qty or price, press Enter.
3. **Take payment** → type cash and/or card → confirm. The receipt window opens.
4. The stock ledger gets one `sale` move per line. Loyalty credit is issued when the total is above the minimum.

### 5.2 Hold and resume
- **Hold** keeps the bill open with a label. **Held bills** shows it. **Resume** loads it back.
- **Discard** marks the bill `discarded`. It never counts in reports.

### 5.3 Void a closed bill
**Manager or owner only.** Find the bill, press **Void**, give a reason, and confirm the code (owner: no code). The stock moves are reversed, used vouchers and credits go back to `issued`, and the bill becomes `void`.

### 5.4 Return with a voucher
1. **Returns** → pick from the recent bill list or search by bill number. `POST /returns {bill_number}` opens a return bill with `original_bill_id` set. No original bill means no return. The window is `exchange_days` (default 4).
2. Press **Return** on the line. Choose `condition` (`resellable` or `damaged`), tick the checklist. Enter an approval code (owner: none). `return-line` checks `original_qty - returned_qty` minus what this open bill already holds.
3. Check the return summary → **Issue voucher**. A resellable line books a `return` move to sellable stock; a damaged line books it to the `quarantine` bucket. The credit is `net_paid_unit × qty`, where `net_paid_unit` is the line price after item discount and the original bill's loyalty credit. The voucher-paid share of the original bill is returned as voucher credit.

A return bill may close with a negative total (`bills.kind = 'return'`). The close call writes a negative cash payment only for an exchange cash override. Stock: each return line adds its pieces to the chosen bucket, each sale line takes sellable pieces. The day report sums the negative payment into `cash` and reports it again as `refund_paid`.

### 5.5 Exchange
1. **Exchanges** → pick the original bill (a sale or an earlier exchange receipt) from the recent list or search.
2. **Return** the piece that comes back (condition, checklist and approval code as above). The same remaining-quantity cap applies to chained exchanges.
3. Add the new piece with the scan box → **Complete exchange**.

Balance cases at close:
- `total > 0`: take cash, card or an existing voucher as usual.
- `total = 0`: no payment.
- `total < 0` (new piece costs less): by default no cash leaves the till. The server issues a new voucher (`kind = 'exchange'`) for `-total` and returns it in `change_vouchers`. With `refund_cash: true`, a non-empty `reason` and `checkApproval(body.approval, 'refund', user)`, the cash part becomes a negative payment and the voucher-paid share of the original bill becomes a voucher (`kind = 'exchange_cash_override'`). The bill stores `override_reason`, `override_by` and `override_at`; the audit log gets `exchange_cash_refund_override`.

At close the server also updates `returned_qty` on the original lines and calls `adjustLoyaltyOnReturn`: an `issued` loyalty code from the original bill is reduced by the cumulative returned-value ratio (voided at zero); a `redeemed` code adds one `deduct` line to the return bill, tracked by `loyalty_credits.deducted`. Voiding an exchange reverses `returned_qty`, both stock sides and marks issued vouchers `void`.

### 5.5.1 Vouchers and loyalty stacking
- One loyalty code per bill, applied to the item subtotal before any voucher (the server refuses a loyalty code after a voucher). Vouchers stack.
- A voucher is used in full at `POST /bills/:id/redeem`: `applied = min(payable, voucher.amount)`. At close the original voucher becomes `redeemed` and each unspent rest becomes a new voucher (`kind = 'change'`, expiry = earliest `expires_at` of the consumed vouchers, `source_bill_id` = this bill).
- A voucher or loyalty code cannot be on two open bills at once, and an expired voucher is refused.

### 5.5.2 Duplicate bill and recent lists
- `GET /bills/search` filters by `q` (bill number, bill id or voucher code), `type` (`all`, `sale`, `exchange`, `return`), `from`, `to`, `sort` (`newest`, `oldest`, `number`), `status` (`closed`, `void`, `any`), `returnable=1`, `vouchers=1`. It returns bills and, with `vouchers=1`, matching vouchers with their source bill number.
- Returns and Exchanges use `returnable=1&status=closed`; Duplicate bill uses `status=any&vouchers=1`. `GET /bills/by-number` accepts a bill number of any type, a bill id or a voucher code (`matched_voucher`).
- `GET /bills/search` also matches the customer phone number (`bills.customer_phone`), and returns `customer_name` and `customer_phone` on each bill.
- After a bill is picked in Returns, Exchanges or Duplicate bill, the list and toolbar hide and only that bill is shown, with a back button. `POST /bills/:id/discard` removes an empty open return bill; `POST /returns` reuses the same user's empty open return bill for the same original.

### 5.5.3 Layaway and partial payments
- `POST /bills/:id/layaway {deposit}`: deposit must be > 0 and < total, customer phone required. Sets `status='layaway'`, stores `layaway_deposit` and `layaway_expires_at` (`now + layaway_days`), inserts a deposit payment, and moves pieces `layaway_reserve` (sellable −, reserved +).
- `GET /layaways`: lists open layaways; calls `expireLayaways()` first.
- `POST /bills/:id/layaway/pickup {payments}`: takes the balance, moves reserved pieces as `sale`, closes the bill, redeems credits via `applyBillCredits`, issues loyalty.
- `POST /bills/:id/layaway/cancel {refund}`: `cash` refunds the deposit as a negative payment; `voucher` issues a voucher (`kind='layaway_deposit'`). Releases reserved stock.
- `expireLayaways()`: releases expired layaways, marks them `expired`, issues deposit vouchers. Called from `/layaways`, `/bills` GET, `/bills/:id/layaway*`, and a 60 s server timer.
- Open layaway bills block edits through `validateNotClosed`; voucher and loyalty "on another open bill" checks include `open,held,layaway`.

### 5.6.1 Stock buckets
- `stockOnHand(skuId)` counts only the `sellable` bucket. `quarantineOnHand` counts `quarantine` (damaged returns). `reservedOnHand` counts `reserved` (layaways). `addStockMove(skuId, qty, type, bucket)` accepts `sellable`, `quarantine` or `reserved`.

### 5.6 Stock and items
- **Inventory → Stocks**: make a shipment, add many items to it in one go, and download or upload a CSV. Import makes one stock for the whole file.
- **Inventory → Products**: search, filter by type, sort by name or by date added. Items are grouped by stock.
- **Adjust**: change the pieces of one size, and edit the item info (name, brand, material, price) in the same save.
- **Audit log tab** on an item shows every move for that item.
- **View** on a stock (or a click on its row) opens the read-only stock view: items, cost code, marked price, and each size with pieces received and on hand. **Return to supplier** sends up to the pieces received and still on hand back. It writes a `purchase_return` stock move and a supplier credit note at cost (`SC-000001`).
- **Products** has a **Hide 0 stock** tick box. The API filters the same way with `/skus?hide_zero=1`.
- **Stocktake**: `GET/POST /stocktakes`, `GET /stocktakes/:id`, `POST /stocktakes/:id/count` (`{sku_id|code, counted_qty}`), `POST /stocktakes/:id/commit` and `POST /stocktakes/:id/cancel`. Posting needs `inventory.edit` and at least one counted line.
- Damaged returns sit in the `quarantine` bucket. `skuRow` exposes `damaged_qty`; sellable `qty` excludes it.
- Cost is a permission: `costs.view`. Only roles with it see cost code, cost value and stock cost reports.

### 5.7 Labels
- **Custom**: choose items, copies, size and fields, then preview or print.
- **Bulk**: many items on one sheet.
- **Import**: a CSV of codes and copies.
- **Label and paper** holds the size, paper, margins, columns, font and business name. It also holds the **Layout** section: pick the layout for printing, edit its fields, add a layout or delete a custom layout. The **Default layout** always stays and cannot be deleted. Up to five layouts are saved per shop.
- In **What prints**, the field search box comes first. Add a field from the search results. The label is a 12 column by 8 row grid. Drag a field on the label to move it; positions snap to grid cells. Drag the corner handle to resize the field. Each field bubble has a pen button that opens a nested pop-up with text alignment (left, center, right), text size (Small, Medium, Large, Extra large), font (Sans, Serif, Mono), column, row, width and height. The barcode has no size or font options; it fills its box. The selected field also shows a pen button on the label for the same pop-up.
- Old top-to-bottom layouts are converted to the grid on load. Press **Apply** to save the paper and layout settings. A user without **Manage labels** sees the paper settings only.
- **Open preview window** opens a separate window like the receipt; the Labels screen stays open behind it.
- A label can be made for an item that is not in the inventory. That item can be added to a stock in the same step.
- In **Shop info**, the super admin can turn on **Icon-only Edit buttons** per tenant from **Platform → Tenants → tenant → Features**. When on, Edit buttons show only a pen icon.

### 5.8 Reports
- **Overview**: today by default. Total sales, bills, pieces, card sales, vouchers, plus **Payments by user** (join `payments` to `bills.closed_by`) for the drawer check.
- **Stock watch**: `GET /reports/stock-watch` returns `low` (items with sellable qty at or below `low_stock`) and `slow` (items with stock and no sale line on a closed bill in 60 days).
- **Custom reports**: pick dates and lines, then print or save as PDF.
- **Audit log**: filter by action and user.
- **Customers** lists customer records with past bills and loyalty credit history.
- **Day close** is on for every tenant unless the super admin turns `day_close` off. The tab shows three cards: expected cash in the drawer (cash payments less change paid), card payments, and the day status. `GET /reports/day-close?date=` returns the latest `day_sessions` row for the date, the history and the expected cash. `POST /reports/day-close` closes the open session. `POST /reports/day-open` opens the day again; it needs an approval code unless the user has `approvals.bypass` (owner) or uses their own code (`approvals.give`, manager). A closed day makes every sell write return `409 {code:'day_closed', date}`; the client asks to open the day and retries once.

### 5.9 Receipt builder
- In **Shop settings → Shop info**, scroll to **Receipt builder**. Set the width and
  font size, add header, footer and voucher footer lines, and tick the bill elements.
- **Available fields** are buttons. Put the cursor in a line and press a field to add
  it. Voucher lines also take the voucher code and amount.
- A discounted sale line prints the discount as a percentage (`N% off`). A price set
  above the marked price prints no discount, never a negative one.
- The preview shows a sample bill with a discounted line. Press **Save receipt** to
  keep the design.

### 5.10 Direct receipt printing (ESC/POS)
- **Shop settings → Receipt printer**: type the printer name or address in `printer_name`:
  - `tcp://192.168.1.50:9100` (network thermal printer, port 9100 is usual),
  - a Windows printer queue name (uses `scripts/win-raw-print.ps1` with winspool RAW),
  - an `lp` queue name on Linux or macOS,
  - a device path such as `/dev/usb/lp0`.
- `printer_chars` is the paper width in characters: 32 for 58/60 mm or 48 for 80 mm.
- With a printer set, a closed bill prints at once. If printing fails, the bill is still saved and the receipt window opens for the browser print box. **Print test page** sends a short test slip.
- **Duplicate bill** prints a copy with `DUPLICATE` on it. A voucher copy prints with `DUPLICATE` too (`buildVoucherEscpos`, `POST /print/voucher/:code`). The receipt build lives in `src/printer.js`.

### 5.11 Customers and duplicate bill
- On the Sell bill, **Customer** saves a phone number and name (PATCH `/bills/:id/customer`). An empty phone takes the customer off the bill. The phone upserts the `customers` row.
- **Duplicate bill** tab looks up any bill number with `GET /bills/by-number?number=…` and prints a copy. The lookup also returns the vouchers issued on that bill; each can be opened or printed as a copy marked `DUPLICATE`. The code stays single use.
- A sale bill can go below zero (line edit, remove, discount, or **Take payment** on a paid bill). The payment panel shows **Refund due**. Closing a bill with a negative total needs an approval code (`checkApproval(body.approval, 'refund', user)`); the owner needs none. The negative cash amount is saved as a payment.

---

## 6. API reference

Base: `/api`. Every call needs a login cookie unless noted. Errors return `{ "error": "text" }` with the HTTP status.

### 6.1 Auth and boot
| Method | Path | Note |
| --- | --- | --- |
| POST | `/login` | `{username, pin}` → sets `sid` cookie. |
| POST | `/logout` | Clears the cookie. |
| GET | `/me` | Current user + settings. |
| GET | `/bootstrap` | User, settings, tenant, apps, custom fields, item types in one call. |

### 6.2 Items and stock
| Method | Path | Note |
| --- | --- | --- |
| GET/POST | `/item-types` | List or make a type (owner only). A duplicate name is refused. |
| PATCH | `/item-types/:id` | Rename, change sizes or `exchangeable` (owner only). |
| DELETE | `/item-types/:id` | Remove a type (owner only). Refused while any item uses it. |
| GET | `/products` | `?q=`, `?type=`, `?sort=name\|added`, stock summary. |
| POST | `/products` | One item, makes its own stock. |
| GET/POST | `/stocks` | List shipments / make one with many items. |
| GET | `/stocks/:id` | One shipment, its items and its supplier credits. |
| POST | `/stocks/:id/returns` | `{items:[{sku_id, qty}], note}`. Return pieces to the supplier (needs `inventory.add`). Up to the pieces received and still on hand. Makes a `purchase_return` move and a supplier credit note at cost. |
| GET | `/skus` | `?q=`, `?type=`, `?stock=`, `?hide_zero=1`. |
| GET | `/sku-by-code` | `?code=`. |
| POST | `/stock/adjust` | `{sku_id, qty, item info}` — piece change and item edit. |
| GET | `/stock/moves` | The ledger for one code or product. |
| POST | `/stock/import` | CSV import. The whole file becomes one stock. |
| GET | `/stock/import-template` | Downloads the CSV template. |
| GET | `/reports/stock` | Stock value and counts. |

### 6.3 Bills
| Method | Path | Note |
| --- | --- | --- |
| GET/POST | `/bills` | List or start a bill. |
| GET | `/bills/:id` | One bill with lines, payments and customer. |
| GET | `/bills/by-number` | `?number=A000001`. Find a bill of any type, or a voucher code (`matched_voucher`), for a duplicate copy. |
| GET | `/bills/search` | `q, type, from, to, sort, status, returnable=1, vouchers=1`. Recent bill list, duplicate lookup and voucher search. |
| PATCH | `/bills/:id/customer` | `{phone, name}`. Link the open bill to a customer; empty phone unlinks it. |
| POST | `/bills/:id/scan` | `{code, qty}` add a piece. |
| PATCH/DELETE | `/bills/:id/lines/:lineId` | Change qty, price or discount / remove a line. A sale bill cannot go below zero. |
| POST | `/bills/:id/discount` | Bill discount. Refused if it would push a sale bill below zero. |
| POST | `/bills/:id/status` | `open` / `discarded` (hold, clear). |
| POST | `/bills/:id/redeem` | `{code}` loyalty code (one per bill, before any voucher, on the item subtotal) or voucher (stacks, single use, `applied = min(payable, voucher.amount)`). |
| POST | `/bills/:id/close` | `{payments:[{method, amount}], approval, refund_cash, reason}`. Exchange below zero issues a voucher by default; `refund_cash:true` needs a reason and approval. |
| POST | `/bills/:id/void` | `{reason, approval}`. Manager and owner. |
| POST | `/print/bill/:id` | `{duplicate}`. Send the bill to the printer set in `printer_name` (needs `sell.use`). |
| POST | `/print/voucher/:code` | Print a voucher copy marked `DUPLICATE` (needs `sell.use`). |
| POST | `/print/test` | Send a test slip (needs `settings.manage`). |
| POST | `/returns` | `{bill_number}` starts a return or exchange from a closed sale or exchange receipt. |
| POST | `/bills/:id/return-line` | `{line_id, qty, condition ('resellable'|'damaged'), approval, checklist_ok}`. Capped at original minus returned. |
| POST | `/bills/:id/voucher` | Turns the return into a voucher. |
| GET | `/vouchers`, `/voucher` | List vouchers / look up one code. |

### 6.4 Labels and reports
| Method | Path | Note |
| --- | --- | --- |
| GET | `/labels/rows` | Rows for the label sheet (`?stock=`, `?codes=`). Needs `labels.use`. |
| GET | `/labels.csv` | The same rows as a CSV download. Needs `labels.manage`. |
| PUT | `/label-layouts` | `{layouts:[{id,name,fields:[{key,size,font,align,x,y,w,h}]}], active}`. Up to five layouts, one must have id `default`. Fields sit on a 12 x 8 grid: `x` 0–11, `y` 0–7, `w` 1–12, `h` 1–8; `align` is `left\|center\|right`, `size` is `sm\|md\|lg\|xl`, `font` is `sans\|serif\|mono`. Needs `labels.manage`. |
| PUT | `/label-paper` | Label size, paper, margin, gap, columns, font and rotation (`label_w`, `label_h`, `label_paper`, `label_paper_w`, `label_paper_h`, `label_margin`, `label_gap`, `label_cols`, `label_font`, `label_rotate`). Needs `labels.use`. |
| GET | `/reports/day` | `?date=YYYY-MM-DD`. |
| GET/POST | `/reports/day-close` | `GET ?date=` shows expected cash, counted cash, difference, the latest session and history. `POST {date, counted_cash, note}` closes the open session. Needs `reports.view` and the tenant feature `day_close`; `403` when the feature is off. |
| POST | `/reports/day-open` | `{date, approval}` opens a closed day. Needs `reports.view`. A user without `approvals.bypass` must give an approval code (`refund` action); a manager can use their own code. |
| GET | `/network` | LAN addresses of this PC and the port, for the **Tills** tab. |
| GET | `/reports/custom` | `?from=&to=`. |
| GET | `/reports/audit` | `?action=&from=&to=`. |
| GET | `/customers` | `?q=` search by name or phone, with bill count. |
| GET | `/customers/:id` | Customer, past bills and loyalty credit history. |

### 6.5 Users and settings
- `PATCH /settings/tab-order` is owner only (`user.role === 'admin'`). It stores the JSON setting `tab_order`. The client reorders tab buttons through `TAB_ORDER_META` and `applyTabOrder`.
| Method | Path | Note |
| --- | --- | --- |
| POST | `/users/me/account` | Change own name and username. |
| POST | `/users/me/password` | `{current_password, password}`. Add `username` while `must_change_password` is true. |
| GET/POST | `/users` | List / add a user. Needs `settings.manage`. `POST` takes any role id from `GET /roles`.
| GET | `/roles` | The shop roles for the user form. Needs `settings.manage`. |
| POST | `/users/:id/password` | Owner sets another user's password. |
| POST | `/users/:id/totp` | New approval key for an approver (owner only). |
| GET | `/users/me/totp` | Own key for the authenticator app. |
| GET/PATCH | `/settings` | Shop settings. Only the keys in `SHOP_SETTING_KEYS` can be written. Empty `business_name`, `phone` or `address` reads back from the tenant record; empty `default_discount`, `loyalty_pct` and `loyalty_min` mean off. `marked_markup_pct` is the marked price markup over cost (default `25` = +25%). `printer_name` and `printer_chars` set direct printing. |
| GET | `/backups` | The backup folder, the last copy and the file list. Needs `backups.manage`. |
| POST | `/backups/run` | Copy the database now. Needs `backups.manage`. |
| POST | `/backups/restore` | `{file}`. Put every record back from one copy. Needs `backups.manage`. |

### 6.6 Platform
Base: `/api/platform`. Needs the `psid` cookie (super admin).
| Method | Path | Note |
| --- | --- | --- |
| POST | `/login`, `/logout` | Platform session. |
| GET | `/me`, POST `/me/account`, `/me/password` | Own profile. `/me/password` takes `username` while `must_change_password` is true. |
| GET | `/apps` | The app catalogue. |
| GET/POST | `/tenants` | List / make a tenant. |
| PATCH | `/tenants/:id` | Name, contact, notes, `status` (`active` / `suspended`), settings (`pos_title`, `address`, `day_close`, `icon_buttons`). Audits `tenant_suspended` / `tenant_activated` when the status changes. |
| POST | `/tenants/:id/status` | `active` / `suspended`. Same effect as `PATCH` with `status`; writes the same audit rows. |
| PUT | `/tenants/:id/apps` | Turn apps on or off. |
| GET/POST | `/tenants/:id/fields` | Custom fields. |
| PATCH/DELETE | `/fields/:id` | Change or remove a field. |
| GET | `/roles` | List the roles and the permission catalogue: `{roles, permissions}`. |
| POST | `/roles` | `{name, permissions}`. Add a custom role. |
| PATCH | `/roles/:id` | Change a role name or its permissions. |
| DELETE | `/roles/:id` | Remove a custom role that no user has. Built-in roles are refused. |
| GET | `/shop-users` | The shop logins on this PC, with role, role name and `can_approve`. |
| POST | `/shop-users` | `{username, name, role, password}`. Add a shop user with any role id. |
| PATCH | `/shop-users/:id` | `{role}`. Change an existing shop user's role. Applies at the next request; sets or clears `totp_secret` for the new role; refuses to move the last active user with `settings.manage` off it. Audits `shop_user_role`. |
| DELETE | `/shop-users/:id` | Remove a shop user. The last active user with `settings.manage` stays. |
| POST | `/shop-users/:id/password` | Set a shop password. |
| **GET** | **`/data?tenant_id=…`** | **Counts + newest bills, stocks and items for that tenant.** |
| **POST** | **`/data/reset`** | **`{tenant_id, scopes:[sales, stock, audit, approvals], confirm:"DELETE"}`** |
| **DELETE** | **`/data/bills/:id?tenant_id=…`** | **One bill, its lines, payments and stock moves.** |
| **DELETE** | **`/data/stocks/:id?tenant_id=…`** | **One stock with its items and codes. Blocked if the items are on a bill.** |
| **DELETE** | **`/data/products/:id?tenant_id=…`** | **One item and its codes. Blocked if it is on a bill.** |

`tenant_id` is the tenant picked in **Tenants**. It must be the tenant that runs on this PC (`settings.tenant_id`); any other tenant gets `404` "This tenant has no live data on this PC." Without `tenant_id` the local tenant is used. The stock group removes `item_types` as well. The sales group removes `customers`, `day_closes` and `day_sessions`, and the stock group removes `supplier_credits`.

When a tenant is `suspended`, every shop login and every shop API call on that tenant fails with `403` and the message "Your account has been suspended. Please contact your service provider (Surge)." The platform login and platform API stay active.

---

## 7. Backup, restore and the shop PC

### 7.1 Backup
The app copies the database by itself. `backup_mode` is `daily` (one copy on the first start of that day) or `hourly` (one copy per clock hour); the server checks every 5 minutes. The copy is a clean SQLite file made with `VACUUM INTO`, so the WAL file cannot make it half done.

- The folder is `backups/` next to the app (`POS_BACKUP_DIR` moves it).
- The newest 30 files stay. Older ones are removed.
- The file name is `pos-<date>T<time>.db`.
- `backup_copy_dir` (set in **Shop settings → Backups**) copies every new backup to an extra folder (USB drive or network folder). `POST /backups/copy` copies the newest backup there now. `backupInfo()` reports `mode`, `copy_dir`, `copy_at`, `copy_file` and `copy_error`.
- **Shop settings → Backups** lists the files, shows the last copy and has **Back up now**, **Save backup settings** and **Copy latest now**.
- The settings keys `backup_last_at`, `backup_last_file`, `backup_last_day`, `backup_last_hour`, `backup_last_reason` (`auto`, `auto-hourly`, `manual`, `before-restore`) and `backup_last_copy_*` record the last runs.

Copy the backup folder to a USB drive or a second disk now and then, and keep it off the PC.

### 7.2 Restore
Use **Shop settings → Backups → Restore** on the PC that runs the shop. It works while the app is running:
1. The app checks the file has the shop tables, then reads every row of it.
2. It copies the live database to `backups/` first (`before-restore`), in case the wrong file is picked.
3. It replaces the 26 shop tables in one transaction (including `customers`, `supplier_credits`, `day_closes` and `day_sessions`) and keeps the person who pressed Restore logged in. A table that is missing from an older backup is left empty.
4. The screen reloads. The restored `must_change_pin` flags and passwords apply as they were in the copy.

The older way still works with the server stopped: replace `data/pos.db` with a copy of a backup file and delete `pos.db-wal` and `pos.db-shm` if they are there.

### 7.3 Move to the shop PC
A new shop PC with no data: follow section 2.5.

A PC that already runs a shop, moved to new hardware:
1. Close the app on both PCs.
2. On the old PC, copy the app folder **and** `data/` (with `pos.db`, `pos.db-wal`
   and `pos.db-shm`) and the `backups/` folder.
3. On the new PC, install Node.js 24 and paste the whole folder in place.
4. Double-click `start-windows.bat`, log in, and check the stock and one test sale.
5. Make a desktop shortcut as in section 2.5, step 7.
6. Change `device_code` in the settings table if the new PC is a second till, so bill
   numbers cannot collide. (The shop screen does not show this field yet.)

### 7.4 One PC, one shop
Every PC runs one shop: the data in its `data/pos.db`, tenant `T-0001`. The platform
console on that PC is the super admin login for that one shop.

- A tenant record made in **Platform → Tenants** is a record on this PC only. It does
  not get its own database file, so it cannot hold its own bills and stock yet.
- To run a second shop today, use a second PC with its own copy of the app and its
  own `data/` folder.
- To control many shops from one place, the server must be hosted (see section 11).
  Then the platform console in a browser at home reaches the hosted copy, and each
  tenant gets its own database on that server. The screens, the API and the data
  model are already split by tenant for that step.

---

## 8. Tests and checks

```
node scripts/smoke.js
```
Starts its own server on port 3411 with a throwaway data folder. It checks the forced password change, backups and extra copy, logins, items, stocks, bills, stacked vouchers and change vouchers, returns with conditions, exchanges (voucher default and cash override), the sale refund, approval codes, reports (by user and stock watch), stocktake, bill and voucher search, platform tenants, custom fields, the data control (with no leftover row), and a full restore. It prints `All checks passed.` or a list of failures, and exits with code 1 on failure.

The browser test list, with expected results, is in `docs/03-test-cases.md`. The next
features, with what each one needs, are in `docs/04-roadmap.md`.

---

## 9. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `EADDRINUSE` on start | Another copy is running. Close it, or start with `set PORT=3002`. |
| The page shows old screens | The browser kept an old `app.js`. Press Ctrl+F5. |
| `That approval code is not valid` | The phone clock and the PC clock differ, or the code is older than about 90 seconds. Sync both clocks; the window is ±3 steps. |
| `That code was already used` | One code, one use. Wait for the next code. |
| `Only N in stock` | The ledger has fewer pieces. Receive a new stock, or adjust the pieces. |
| A refund shows as a positive amount | The receipt prints `Refunded to customer` and `Cash refunded`. A negative payable is never printed. The stored cash payment is negative on purpose. |
| `Choose your own password first` | The login still has a default password. Set a new one in the pop-up that appears after the login. |
| `This stock has items on a bill` | Delete the bills first, in Data control. |
| Login fails for one user | The super admin can set any shop password in **Platform → Tenants → tenant → Users**. |
| `Type your username to confirm this is your login.` | The first-start pop-up needs the login name exactly as typed at login. |
| `This item type is used by N item(s).` | Items still use the type. Remove the items first. |
| The database is locked | Two server processes use the same file. Keep one. |

---

## 10. Do and do not

- Do keep exactly one server process on one database file.
- Do change every default password before the shop opens. The app forces it.
- Do make a backup before you clear data or move the file, and check **Shop settings → Backups** once a week.
- Do not edit `data/pos.db` with another program while the server runs.
- Do not copy the `data/` folder to a new PC unless you want that shop data there.
- Do not delete `data/` while the server runs.

---

## 11. The hosted plan (phase 2)

Today each PC is a complete shop with its own database. The code is already split for
many shops on one server:

1. **The tenant is a row, not a folder.** `settings.tenant_id` names the tenant this
   database serves. `tenants`, `tenant_apps` and `tenant_fields` hold its setup. The
   shop API reads that tenant on every call (`tenantContext()` in `src/db.js`).
2. **Every write is a fact plus a queue row.** Stock is the sum of `stock_moves`, and
   each write also appends to `op_log` with an `op_id`, a device and a payload.
   Replaying a queue row twice cannot double count a sale.
3. **One schema.** SQLite today, Postgres with the same tables later.

To host it, you need:

| Step | Work |
| --- | --- |
| Server | Run `server.js` on a host with HTTPS (a small VPS or a Node host). |
| One database per tenant | Today one file per PC. Hosted: one `pos.db` per tenant, opened by that tenant's requests. |
| Login | A shop login must name its tenant, so a session cannot read another shop. The `sid` cookie gains a tenant, or the hostname picks the tenant. |
| Sync | `GET /api/sync/pending` shows the queue. Add a push endpoint that applies the rows by `op_id`, and a pull endpoint for the other tills. |
| Offline | A service worker caches the screens, so the counter keeps selling when the line drops. |
| Platform console | The same console, pointed at the hosted copy. The super admin then makes, suspends and opens a shop from any PC, including one at home. |

Nothing in the current code blocks these steps. Until they are done, the platform
console acts on one PC only: the shop on that PC.
