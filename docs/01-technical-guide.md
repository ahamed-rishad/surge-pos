# Surge POS — Technical guide

**Who this is for:** you, as the super admin, platform owner and developer of this app.
**Version:** 0.8 (December 2026)
**What it is:** a local-first shop system that runs on one Windows PC. No internet is needed. Node.js serves one web page and one SQLite file holds all the data.

---

## 1. The parts of the system

| Part | Folder | What it does |
| --- | --- | --- |
| Web server | `server.js` | Serves the files and the API on one port. Reads the session cookies and sends each request to the shop API or the platform API. |
| Shop API | `src/api.js` | Everything a shop user can do: items, stocks, bills, returns, labels, reports, users, settings. |
| Platform API | `src/platform.js` | The super admin console: tenants, apps, custom fields, shop users and **data control**. |
| Database | `src/db.js` | Creates the tables, seeds the first run, holds the settings and the stock and bill helpers. |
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
5. The first start makes the database, the three shop users, the item types and the tenant record.
6. Log in as `superadmin` / `9999`. The app asks for a new password. The default one works one time only.
7. Log in as `owner` / `1234` (shop login). The app asks for a new password.
8. Do the same at the first login of `manager` / `2222` and `cashier` / `3333`.
9. Set the business name, address, phone and currency in **Shop settings → Shop**.

The first run prints these logins in the terminal. They are defaults, not secrets: every user must replace the default password at the first login, and no other API call works before that. Existing databases get the same rule: on start the app checks the three shop logins and the super admin for a default password and sets `users.must_change_pin` on any match.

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
Log in as `superadmin` → **Platform** → **Data control**.
- See counts of every table.
- Delete one bill, or one stock (with its items and codes). A deleted bill takes its lines, payments, stock moves, its vouchers and its loyalty credit with it, and also the returns and exchanges that were started from it.
- Clear groups: bills and returns, stocks and items, audit log, used approval codes. The stock group is refused while bills still use the items; clear the bills in the same step.
- A clear resets the bill, stock and item code counters. No line, payment, voucher or credit is left behind.
- You must type `DELETE` and confirm. The clear cannot be undone.
- Login users, item types and the business settings are kept.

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
   zip -qr pos-suite-v0.8.zip server.js package.json README.md CHANGELOG.md start-windows.bat .gitignore src public scripts docs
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
11. Make the item types and the sizes for this shop, then add the first stock.
    **Inventory → Add stock** takes one shipment with many items.
12. Open **Shop settings → Backups**. Check the folder and the last copy. Press
    **Back up now** once, so there is a copy of the clean shop before the first sale.
13. Sell one test item and print the receipt. Then void it, or delete it in **Platform
    → Data control**, so the real numbering starts clean.
14. If other devices in the shop must open the screen, allow port 3001 in Windows
    Firewall (Inbound Rules → New Rule → Port → TCP 3001) and open
    `http://<shop PC LAN address>:3001` from that device.

**Every day**
15. Start the PC, then the shortcut. The app makes one backup by itself.
16. At closing, print the day report. The black window can stay open; keep the PC on
    if the shop opens again tomorrow.

### 2.6 Update the app on the shop PC
Never copy a new `data/` or `backups/` folder over the old one.
1. On the shop PC, close the black window (or press Ctrl+C in it).
2. Open **Shop settings → Backups** first, if you can, and press **Back up now**. If
   the app is already closed, copy the whole `backups/` folder to the USB stick.
3. Copy the new files from the USB stick into `C:\SurgePOS` and allow Windows to
   replace the old files. Do not delete `data/` or `backups/`.
4. Double-click the shortcut. Open the page and press **Ctrl+F5**. The bottom of the
   side bar shows the new version (`v0.8`).
5. Sell one test item, then delete it in **Platform → Data control** if it was a
   test.

If the new version does not start, put the old folder back. The `data/` folder was
never touched, so the shop records are the same.

---

## 3. Roles and permissions

| Role | Login | Can do |
| --- | --- | --- |
| `super` (super admin) | platform login | Tenants, apps, custom fields, shop user passwords, **data control**. Cannot sell. |
| `admin` (owner) | shop login | Everything in the shop. **No approval code is ever needed.** |
| `manager` | shop login | Sell, returns and exchanges with **their own** approval code. Void bills. Manage users and settings. |
| `cashier` | shop login | Sell. Returns and exchanges with the **owner's or a manager's** code. No settings. |

- Shop sessions last 12 hours. Platform sessions last 8 hours.
- Both are `HttpOnly` cookies (`sid` and `psid`), one per login type.
- A platform login cannot call the shop API and a shop login cannot call the platform API.

### 3.1 Approval codes (TOTP)
- Each approver (owner, manager) has a TOTP secret in `users.totp_secret`.
- The code is the 6 digit code from an authenticator app (Google Authenticator, Authy, Microsoft Authenticator).
- The server accepts a drift of ±3 steps (90 seconds) in `totpWindowMatch()` in `src/util.js`.
- One code can be used one time. Used codes are stored in the `approvals` table.
- The owner is written to the audit log as `approval_owner` and needs no code.
- A manager can reset an approver's secret in **Shop settings → Approval codes → New secret**. Then the approver adds the new secret to the app.

---

## 4. The data model

All money is stored as integer cents. All dates are ISO strings.

| Table | Holds |
| --- | --- |
| `settings` | Key/value pairs: business name, currency, VAT, discount defaults, `device_id`, counters. |
| `users` | Shop logins. `pin_hash` holds the hashed **password**, `totp_secret` the approval key, `must_change_pin` marks a default password. |
| `sessions` | Shop login tokens. |
| `platform_users`, `platform_sessions` | Super admin logins. |
| `tenants` | The shop instance: name, code (`T-0001`), status, contact, settings JSON. |
| `tenant_apps` | Which apps a tenant has: `inventory`, `pos`, `labels`. |
| `tenant_fields` | Custom fields that the super admin adds for products or labels. |
| `item_types` | Trousers, Shirts, Innerwear and so on. Each has sizes and an `exchangeable` flag. |
| `stocks` | **One stock is one shipment.** Number `S-000001`, supplier, invoice, note, pieces. |
| `products` | One item model: type, brand, material, custom name, cost, marked price, `stock_id`. |
| `skus` | One size of a product. `code` is the 6 digit item code and the primary key. |
| `stock_moves` | The stock ledger. Each row is + or − pieces with a `kind` (`receive`, `sale`, `return`, `adjustment`, `void`) and `stock_id`. |
| `bills` | One bill: `kind` (`sale` or `return`), `status` (`open`, `closed`, `void`, `discarded`), number, totals. |
| `bill_lines` | The lines of a bill: description, qty, marked price, discount, selling price, kind (`sale`, `return`, `credit`). |
| `payments` | Cash and card amounts for a closed bill. |
| `vouchers` | Voucher codes from a return. `issued` / `redeemed`. |
| `loyalty_credits` | Loyalty codes from a sale. Single use. |
| `audit_log` | Who did what and when. The shop sees it in Reports. |
| `approvals` | Used approval codes. |
| `op_log` | Append-only queue for a future cloud sync. |

**Stock on hand** for a code = `SUM(qty)` in `stock_moves` for that SKU. There is no stored quantity to drift.

### 4.1 Numbering
- Bill numbers: `A000001` from `settings.bill_counter` and `settings.device_code`.
- Stock numbers: `S-000001` from `settings.stock_counter`.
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
1. **Returns** → type the bill number → **Find bill**. The window is `exchange_days` (default 4).
2. Press **Return** on the line. Tick the checklist. Enter an approval code (owner: none).
3. Check the return summary → **Issue voucher**. The code prints on the receipt and goes back into stock.

### 5.5 Exchange
1. **Exchanges** → find the original bill.
2. **Return** the piece that comes back (checklist and approval code as above).
3. Add the new piece with the scan box → **Complete exchange** → take the difference or refund it.

A return bill may close with a negative total (`bills.kind = 'return'`). The close call then writes one `payments` row with a negative `amount` for the refund. The payments must add up to the total, so a refund cannot be short or long. Stock: each return line adds its pieces, each sale line takes its pieces. The day report sums the negative payment into `cash` and reports it again as `refund_paid`.

### 5.6 Stock and items
- **Inventory → Stocks**: make a shipment, add many items to it in one go, and download or upload a CSV. Import makes one stock for the whole file.
- **Inventory → Products**: search, filter by type, sort by name or by date added. Items are grouped by stock.
- **Adjust**: change the pieces of one size, and edit the item info (name, brand, material, price) in the same save.
- **Audit log tab** on an item shows every move for that item.

### 5.7 Labels
- **Custom**: choose items, copies, size and fields, then preview or print.
- **Bulk**: many items on one sheet.
- **Import**: a CSV of codes and copies.
- Label and paper settings live in the pop-up (size, paper, margins, columns, font, barcode, business name).
- A label can be made for an item that is not in the inventory. That item can be added to a stock in the same step.

### 5.8 Reports
- **Overview**: today by default. Total sales, bills, pieces, card sales, vouchers.
- **Custom reports**: pick dates and lines, then print or save as PDF.
- **Audit log**: filter by action and user.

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
| GET/POST | `/item-types` | List or make a type. |
| PATCH | `/item-types/:id` | Rename, change sizes or `exchangeable`. |
| GET | `/products` | `?q=`, `?type=`, `?sort=name\|added`, stock summary. |
| POST | `/products` | One item, makes its own stock. |
| GET/POST | `/stocks` | List shipments / make one with many items. |
| GET | `/stocks/:id` | One shipment and its items. |
| GET | `/skus` | `?q=`, `?type=`, `?stock=`. |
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
| GET | `/bills/:id` | One bill with lines and payments. |
| POST | `/bills/:id/scan` | `{code, qty}` add a piece. |
| PATCH/DELETE | `/bills/:id/lines/:lineId` | Change qty, price or discount / remove a line. |
| POST | `/bills/:id/discount` | Bill discount. |
| POST | `/bills/:id/status` | `open` / `discarded` (hold, clear). |
| POST | `/bills/:id/redeem` | `{code}` voucher or loyalty code. |
| POST | `/bills/:id/close` | `{payments:[{method, amount}]}`. |
| POST | `/bills/:id/void` | `{reason, approval}`. Manager and owner. |
| POST | `/returns` | `{bill_number}` starts a return from a closed sale. |
| POST | `/bills/:id/return-line` | `{line_id, approval, checklist_ok}`. |
| POST | `/bills/:id/voucher` | Turns the return into a voucher. |
| GET | `/vouchers`, `/voucher` | List vouchers / look up one code. |

### 6.4 Labels and reports
| Method | Path | Note |
| --- | --- | --- |
| GET | `/labels/rows` | Rows for the label sheet (`?stock=`, `?codes=`). |
| GET | `/labels.csv` | The same rows as a CSV download. |
| GET | `/reports/day` | `?date=YYYY-MM-DD`. |
| GET | `/reports/custom` | `?from=&to=`. |
| GET | `/reports/audit` | `?action=&from=&to=`. |

### 6.5 Users and settings
| Method | Path | Note |
| --- | --- | --- |
| POST | `/users/me/account` | Change own name and username. |
| POST | `/users/me/password` | `{current_password, password}`. |
| GET/POST | `/users` | List / add a user (owner only). |
| POST | `/users/:id/password` | Owner sets another user's password. |
| POST | `/users/:id/totp` | New approval secret for an approver (owner only). |
| GET | `/users/me/totp` | Own secret for the authenticator app. |
| GET/PATCH | `/settings` | Shop settings. Only the keys in `SHOP_SETTING_KEYS` can be written. |
| GET | `/backups` | The backup folder, the last copy and the file list. Owner only. |
| POST | `/backups/run` | Copy the database now. Owner only. |
| POST | `/backups/restore` | `{file}`. Put every record back from one copy. Owner only. |

### 6.6 Platform
Base: `/api/platform`. Needs the `psid` cookie (super admin).
| Method | Path | Note |
| --- | --- | --- |
| POST | `/login`, `/logout` | Platform session. |
| GET | `/me`, POST `/me/account`, `/me/password` | Own profile. |
| GET | `/apps` | The app catalogue. |
| GET/POST | `/tenants` | List / make a tenant. |
| PATCH | `/tenants/:id` | Name, contact, notes, settings (for example `pos_title`). |
| POST | `/tenants/:id/status` | `active` / `suspended`. |
| PUT | `/tenants/:id/apps` | Turn apps on or off. |
| GET/POST | `/tenants/:id/fields` | Custom fields. |
| PATCH/DELETE | `/fields/:id` | Change or remove a field. |
| GET | `/shop-users` | The shop logins on this PC. |
| POST | `/shop-users/:id/password` | Set a shop password. |
| **GET** | **`/data`** | **Counts + newest bills, stocks and items.** |
| **POST** | **`/data/reset`** | **`{scopes:[sales, stock, audit, approvals], confirm:"DELETE"}`** |
| **DELETE** | **`/data/bills/:id`** | **One bill, its lines, payments and stock moves.** |
| **DELETE** | **`/data/stocks/:id`** | **One stock with its items and codes. Blocked if the items are on a bill.** |
| **DELETE** | **`/data/products/:id`** | **One item and its codes. Blocked if it is on a bill.** |

---

## 7. Backup, restore and the shop PC

### 7.1 Backup
The app copies the database by itself one time a day, on the first start of that day, and it checks again every 30 minutes. The copy is a clean SQLite file made with `VACUUM INTO`, so the WAL file cannot make it half done.

- The folder is `backups/` next to the app (`POS_BACKUP_DIR` moves it).
- The newest 30 files stay. Older ones are removed.
- The file name is `pos-<date>T<time>.db`.
- **Shop settings → Backups** lists the files, shows the last copy and has **Back up now**.
- The settings keys `backup_last_at`, `backup_last_file`, `backup_last_day` and `backup_last_reason` (`auto`, `manual`, `before-restore`) record the last run.

Copy the backup folder to a USB drive or a second disk now and then, and keep it off the PC.

### 7.2 Restore
Use **Shop settings → Backups → Restore** on the PC that runs the shop. It works while the app is running:
1. The app checks the file has the shop tables, then reads every row of it.
2. It copies the live database to `backups/` first (`before-restore`), in case the wrong file is picked.
3. It replaces the 22 shop tables in one transaction and keeps the person who pressed Restore logged in.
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
Starts its own server on port 3411 with a throwaway data folder. It checks the forced password change, the daily backup, logins, items, stocks, bills, returns, the refund, the approval codes, reports, platform tenants, custom fields, the data control (with no leftover row), and a full restore. It prints `All checks passed.` or a list of failures, and exits with code 1 on failure.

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
| Login fails for one user | The super admin can set any shop password in **Platform → tenant → shop users**. |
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
