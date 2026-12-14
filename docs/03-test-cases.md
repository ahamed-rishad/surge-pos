# Surge POS — Test cases

**Version:** 0.8
**Two parts:**
- **Part A, technical tests (T-xx):** for you, the developer or platform owner. API, database and scripts.
- **Part B, UAT (UAT-xx):** for the business. Plain steps a shop person can follow, with the expected result.

**How to record a result:** OK / FAIL / BLOCKED, the date, the tester and a note. A FAIL needs a short description and, if possible, a screenshot.

**Test data:** do the tests on a test copy, not on the live shop. Use a separate data folder:
```
set POS_DATA_DIR=D:\SurgeTest
node server.js
```
Then the live `data\pos.db` is never touched.

---

## 0. Test setup

| Item | Value |
| --- | --- |
| URL | `http://localhost:3001` |
| Owner | `owner` / `1234` |
| Manager | `manager` / `2222` |
| Cashier | `cashier` / `3333` |
| Super admin | `superadmin` / `9999` |
| Approval codes | 6 digit TOTP from the authenticator app of the owner or the manager |
| Fresh start | stop the server, run `npm run fresh`, start again |

For the automated pass run:
```
node scripts/smoke.js
```
It must end with `All checks passed.`

---

## Part A — Technical tests

### A1. Install and start

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-01 | First start | Delete `data/`, run `node server.js` | The terminal prints the three shop logins and the platform login. `data/pos.db` is made. |
| T-02 | Page loads | Open `http://localhost:3001` | The login card shows. No console error. |
| T-03 | Wrong port in use | Start a second server on 3001 | It fails with `EADDRINUSE`. The first server still answers. |
| T-04 | Data folder override | `POS_DATA_DIR=D:\T node server.js` | The start line shows `Data folder: D:\T`. A new `pos.db` appears there. |
| T-05 | Fresh script | Stop the server, `npm run fresh`, start | The old file is copied to `backups/before-fresh-*.db` and removed. The shop starts empty and the bill counter is back to zero. |
| T-06 | Backup | Start the app on a new day, or press Back up now | `backups/pos-<date>.db` is written. Old files beyond 30 are removed. |

### A2. Login and roles

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-07 | Owner login | `owner` / `1234` | The side bar shows Sell, Inventory, Labels, Reports, Shop settings. |
| T-08 | Cashier login | `cashier` / `3333` | No Shop settings. No Platform. |
| T-09 | Super admin login | `superadmin` / `9999` | Only Platform. The side bar title shows `Platform · T-0001`. |
| T-10 | Platform cannot sell | With the platform cookie, `GET /api/skus` | `403` "This is a platform login." |
| T-11 | Shop cannot use the platform | With the shop cookie, `GET /api/platform/tenants` | `401`. |
| T-12 | Wrong password | `owner` / `0000` | `401` "Wrong username or password." |
| T-13 | Session end | `POST /api/logout`, then `GET /api/bootstrap` | The bootstrap returns no user. |

### A3. Stock and items (API)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-14 | Make a stock with 2 items | `POST /api/stocks` with `items:[...]` | One stock `S-00000N`, the pieces count is right, each item gets a 6 digit code. |
| T-15 | Stock number is sequential | Make two more stocks | `S-000002`, `S-000003`. No gaps. |
| T-16 | CSV import is one stock | `POST /api/stock/import` with 3 item rows | One new stock with 3 items. |
| T-17 | Template download | `GET /api/stock/import-template` | A CSV with the right column names. |
| T-18 | Stock guard | Close a bill with a piece, then `DELETE /api/platform/data/stocks/<id>` | `400` "This stock has items on a bill." |
| T-19 | Adjust pieces and info | `POST /api/stock/adjust` with `qty` and `custom_name` | The pieces change, the name changes, the audit log has both. |
| T-20 | Item audit | `GET /api/stock/moves?sku_id=...` | One row per move with kind, qty and date. |
| T-21 | Stock on hand | Sum `stock_moves.qty` for a code and compare with the screen | The same number. |

### A4. Sell and pay (API)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-22 | Add a piece | `POST /api/bills/<id>/scan` | The line is added with the bill discount. |
| T-23 | Same piece again | Scan the same code twice | One line, qty 2. |
| T-24 | Not enough stock | Scan more pieces than the ledger has | `400` "only N in stock." |
| T-25 | Close a bill | `POST /api/bills/<id>/close` with cash | Closed, number `A000001`, a `sale` move per line, a loyalty code when above the minimum. |
| T-26 | Split payment | Close with cash and card | Two payment rows, the change is right. |
| T-27 | Voucher redeem | Close a bill, use the code on the next bill | The line is a credit, the voucher becomes `redeemed`. |
| T-28 | One code per bill | Try a second code on the same bill | `400` "Only one is allowed." |
| T-29 | Void a bill | `POST /api/bills/<id>/void` as the manager with a code and a reason | The bill is void, the stock moves are reversed, the voucher goes back to `issued`. |

### A5. Approval codes

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-30 | Owner needs no code | `POST /return-line` as the owner with an empty approval | `200`. The audit log has `approval_owner`. |
| T-31 | Manager uses their own code | Same call as the manager with their current code | `200`. `approval_used`. |
| T-32 | Cashier uses the owner code | Same call as the cashier with the owner code | `200`. |
| T-33 | Cashier uses the manager code | Same call with the manager code | `200`. |
| T-34 | Code is single use | Use the same code twice | The second call is `400` "already used". |
| T-35 | Old code | Use a code from 10 minutes ago | `400` "not valid". |
| T-36 | Checklist needed | Send `checklist_ok:false` | `400` "The approval checklist must be ticked." |
| T-37 | Innerwear | Return an innerwear piece | `400` "This item type cannot be exchanged." |

### A6. Returns, exchanges and vouchers

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-38 | Return window | Return a bill older than `exchange_days` | `400` "The exchange window of 4 days has passed." |
| T-39 | Not a sale | Return on an exchange bill number | `400` "That bill is not a sale." |
| T-40 | Voucher from a return | Return one piece, `POST /bills/<id>/voucher` | A voucher code, the bill closed, stock +1. |
| T-41 | Return already returned | Return the same line twice | The button is disabled and the API says it is not on the bill. |
| T-42 | Exchange, customer pays | Return a cheaper piece, add a dearer one, close | The bill closes, the difference is paid, stock ±1. |
| T-43 | Exchange, refund | Return a dearer piece, add a cheaper one, close with no payments | `200`. The bill total is negative, `refund` is the difference, one cash payment with a negative amount is stored, the returned piece is +1 in stock and the new piece is −1. |
| T-43b | The server sets the refund | Close the same exchange with payments in the body, or with none | `200`. The server stores one cash refund for the whole negative total and ignores the payment amounts from the screen. |
| T-43d | Refund receipt | Open `/receipt.html?id=<exchange bill id>` | The rows are `Returned pieces`, `New pieces`, `Refunded to customer` and `Cash refunded`, all as positive amounts. A line says "Money was refunded to the customer." No negative amount is printed. A mark total, discount and payable block is not shown. |
| T-43e | Sale receipt unchanged | Open the receipt of a sale bill | `Marked total`, `Discount`, `Payable` and the payment rows. No refund line. |
| T-43c | Sale cannot go negative | Try to close a sale bill below zero | `400` "The bill total cannot be negative. Add items or issue a voucher." |

### A7. Reports

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-44 | Day report | `GET /api/reports/day?date=<today>` | Sales, bills, pieces, card and vouchers match the closed bills of the day. `refund_paid` and the cash figure include the refunds. |
| T-45 | Day with no sales | Use a date with none | Zero values, no error. |
| T-46 | Custom report | `GET /api/reports/custom?from=&to=` | Rows in the range, the totals add up. |
| T-47 | Audit filter | `GET /api/reports/audit?action=bill_void` | Only void rows. |
| T-48 | Void is out of the sales | Void a bill, run the day report | The void bill is not in the total. |

### A8. Settings and users

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-49 | Settings are locked | Open Shop settings | The fields are read only. **Edit settings** unlocks them. |
| T-50 | Settings write limit | `PATCH /api/settings` with `device_id` | The key is refused or ignored. Only `SHOP_SETTING_KEYS` are written. |
| T-51 | Cost cipher | Save `ABCDEFGHIJ`, then `ABC` | 10 different A–Z letters only. |
| T-52 | Owner sets a password | Owner → Users → password for the cashier | The cashier logs in with the new password. |
| T-53 | Own account | My profile → new name and username | Both save, the login uses the new username. |
| T-54 | Approval secret | Shop settings → Approval codes → New secret | The old code stops working after the app is updated. |

### A9. Platform and data control (0.6, revised in 0.7 and 0.8)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-55 | Data counts | Super admin → Platform → Data control | Counts for bills, stocks, items, codes, users, audit. They match the database. |
| T-56 | Delete one bill | Press Delete on a bill → confirm | The bill and its lines, payments and stock moves go. The count drops by one. |
| T-57 | Delete a stock with bills | Delete a stock whose items are on a bill | `400` "This stock has items on a bill. Delete the bills first." |
| T-58 | Clear needs the word | Press Clear with an empty box | "Type DELETE in the box to confirm." No call is made. |
| T-59 | Clear sales and stock | Tick both, type `DELETE`, confirm | Bills 0, stocks 0, items 0, pieces 0. Users and item types stay. |
| T-60 | New numbering after a clear | Sell one bill | `A000001`. The next stock is `S-000001`, the next code `100001`. |
| T-61 | Audit clear | Tick Audit only | The audit count drops to 1 (the clear itself is logged). |
| T-62 | Shop still works after a clear | Log in as the owner | Inventory is empty and the Sell screen opens. No error. |
| T-63 | Clear is super admin only | Call `/api/platform/data/reset` with a shop cookie | `401`. |

### A10. Safeguards (0.8)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-64 | Forced password, shop user | Fresh start, `POST /api/login` `owner`/`1234`, then `GET /api/products` | The login returns `must_change_password: true`. The other call returns `403` "Choose your own password first." |
| T-65 | The first password is not kept | In the same state, change to `1234` again | `400` "Choose a password that is not the default one." A new password, for example `4321`, returns `200` and clears the flag. |
| T-66 | Forced password, super admin | Fresh start, platform login `superadmin`/`9999`, then `GET /api/platform/tenants` | `must_change_password: true`, then `403`. After `/me/password` the tenants list answers. |
| T-67 | Old database gets the rule | Start on a 0.7 `pos.db` whose owner still has `1234` | The owner's next login asks for a new password. A database where every default was changed is not asked. |
| T-68 | Daily backup | Start the app on a day with no backup, then start again | One file `backups/pos-<date>.db` per day. `backup_last_reason` is `auto`. A second start on the same day makes no new file. |
| T-69 | Manual backup and list | Shop settings → Backups → Back up now | A new file appears at the top of the list. `backup_last_reason` is `manual`. The folder path is shown. |
| T-70 | Restore | Write a test bill, backup, clear the data, then restore that file | The bill is back. The shop reloads and stays logged in. A file `pos-<date>.db` with `before-restore` is in the folder. |
| T-71 | Restore safety | `POST /api/backups/restore` with `{file:"missing.db"}` | `400` "That backup file is not in the backup folder." Nothing changes. |
| T-72 | Restore is owner only | `GET /api/backups` as the cashier | `403`. |
| T-73 | A clear leaves no row | Clear bills and stock, then count `bill_lines`, `payments`, `vouchers`, `loyalty_credits`, `skus`, `stock_moves`, `op_log` | Every count is 0. Used approval codes stay unless that box is ticked. |

---

## Part B — UAT (business)

Run these on the shop PC, with a test item. Tester: the owner and one cashier.
Each case: **Do** the steps, then check the **Expected**.

### B1. Start of the day

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-01 | Start and log in | Start the app, open the page, log in as the cashier | The Sell screen opens. The title shows the shop name. |
| UAT-02 | Side bar | Press the small button at the top of the side bar | The app names hide and show. The profile and logout buttons stay in place. |
| UAT-03 | Change own password | My profile → Change password → log in again | The new password works. The old one does not. |

### B2. Selling

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-04 | One item sale | Scan one item, take cash, close | A bill number, the receipt opens, the change is right. |
| UAT-05 | Many items, one bill | Scan three items, check the bill | One bill with three lines. The total is the sum of the lines. |
| UAT-06 | Change a line | Type quantity 2 on a line, press Enter | The total doubles and the stock guard still works. |
| UAT-07 | Not enough stock | Scan more pieces than the stock shows | "Only N in stock." The line is not added. |
| UAT-08 | Hold and resume | Add an item, Hold, go to Held bills, Resume | The same lines come back on the bill. |
| UAT-09 | Discard | Add an item, press Discard | The bill leaves the screen. It is not in the day report. |
| UAT-10 | Loyalty code | Close a bill above the minimum | The receipt shows a loyalty code. |
| UAT-11 | Use a loyalty code | Start a new bill, type the code, Apply | The credit line appears and the payable goes down. |

### B3. Returns and exchanges

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-12 | Return with a voucher (cashier) | Returns → bill number → Find → Return → tick the checklist → enter the manager code | "Returned piece added." Then **Issue voucher** shows a code. |
| UAT-13 | Exchange, customer pays | Exchanges → find the bill → return a piece → add a dearer piece → Complete exchange | The difference is collected and the bill closes. Stock: ±1 piece. |
| UAT-14 | Exchange, money back | Return a dearer piece, add a cheaper one, Complete | "Exchange complete" and "Refund paid" show the difference. No error. Stock: the returned piece is back, the new piece is out. |
| UAT-15 | Return again | Try to return the same piece twice | The Return button is greyed out and says it came back before. |
| UAT-16 | Old receipt | Return a bill from more than 4 days ago | "The exchange window of 4 days has passed." |
| UAT-17 | Innerwear | Return an innerwear piece | "This item type cannot be exchanged." |
| UAT-18 | Wrong code | Return with a wrong 6 digit code | "That approval code is not valid." Nothing is added. |
| UAT-19 | Owner return | Log in as the owner, open Returns | The heading says "You are the owner, so no approval code is needed." The pop-up has no code box. |
| UAT-19b | Cashier return hint | Log in as the cashier, open Returns | The heading asks for the owner's or a manager's 6-digit code, and the pop-up has a code box. |

### B4. Inventory

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-20 | New shipment | Inventory → Stocks → New stock → add two items with sizes → Save | One stock `S-00000N` with two items and the right pieces. |
| UAT-21 | Import a file | Download the template, fill three rows, Import | One new stock with three items. |
| UAT-22 | Search and sort | Type a name in the search box; change the type filter and the sort | The list narrows and sorts as chosen. |
| UAT-23 | Edit an item | Press Adjust, change the name and the pieces, Save | The new name and pieces show at once, the old name is gone. |
| UAT-24 | Item audit | Open an item → Audit log | Every move with the date and the user. |
| UAT-25 | Long list does not scroll the head | Scroll the item list | The title, tabs and toolbar stay. Only the rows move. |

### B5. Labels

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-26 | One label | Labels → Custom → choose an item and 1 copy → Update preview | The preview shows the business name, the price and the code. |
| UAT-27 | Many copies | Ask for 5 copies of one item | Five labels. |
| UAT-28 | Many items | Pick three items on one sheet | All three appear on the sheet. |
| UAT-29 | Paper settings | Open Label and paper, change the size, Apply | The preview uses the new size. The setting stays after a reload. |
| UAT-30 | Print | Press Print | The printer dialog shows the labels, no extra page. |
| UAT-31 | Item not in stock | Make a label with a custom name and price | The label prints. The item can be added to a stock. |

### B6. Reports

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-32 | Day report | Reports → Overview | Today's sales, bills, pieces. Card sales only when there are card sales. Vouchers only when they exist. |
| UAT-33 | Yesterday | Change the date | The values of that day. |
| UAT-34 | Custom report | Pick a range, run it, print or save as PDF | The file opens and the totals match the screen. |
| UAT-35 | Audit log | Filter by "bill void" | Only the void rows. |
| UAT-36 | Cash check | Count the drawer and compare with the day report | The cash matches the report plus the opening float. |

### B7. Settings

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-37 | Locked settings | Open Shop settings | Locked. Press Edit settings. |
| UAT-38 | Business name | Change the name and the address, Save | The receipt and the labels show the new name. |
| UAT-39 | Cost cipher eye | Press the eye on the cost cipher | The letters show and hide. |
| UAT-40 | Add a user | Users → add a cashier, give a password | The new user logs in and has no settings. |
| UAT-41 | Approval code secret | Approval codes → New secret for the manager | The manager adds the new secret to the phone app and the new code works. |
| UAT-42 | Item type | Item types → make "Belts" with sizes S,M,L, not exchangeable | A belt cannot be returned. |

### B8. Data control (super admin)

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-43 | See what is there | Platform → Data control | The counts match what the shop has. |
| UAT-44 | Delete one bill | Delete one test bill | It disappears from the counts and from Reports. |
| UAT-45 | Clear the test data | Tick bills and stock, type DELETE, confirm | The shop is empty. Users and settings stay. |
| UAT-46 | First real sale after a clear | Sell one item | The bill is `A000001`. |
| UAT-47 | Protection | Try to delete a stock that has sold items | The app says to delete the bills first. |

### B9. Failure cases

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-48 | PC clock wrong | Set the PC clock 10 minutes back, ask for a code | The code fails until the clocks agree. Set the clock back and sync. |
| UAT-49 | Power cut | Pull the power while the app is open, then start again | The last closed bill is still there. No half bill in the reports. |
| UAT-50 | Old page after an update | Update the app, open the page | Some screens may look old. Ctrl+F5 fixes it. |

### B10. Backups and first start (0.8)

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-51 | First start asks for a password | Log in on a new installation with `owner` / `1234` | A box asks for the current and the new password. The shop does not open until it is set. The two new passwords must match. |
| UAT-52 | The shop opens after the change | Set a new password | The Sell screen opens. Log out and log in with the new password. |
| UAT-53 | The backup is there | Shop settings → Backups | The folder, **Last backup** with the date, and at least one file in the list. |
| UAT-54 | A copy on demand | Press **Back up now** | "Backup saved: …" and the new file at the top of the list. |
| UAT-55 | Restore after a mistake | Sell a test bill, press **Back up now**, delete the bill in Data control, then Backups → Restore the copy | The page reloads, the bill is back in Reports. |
| UAT-56 | Restore asks first | Press Restore on a file | A box shows the date of the copy and says the current data is copied first. Cancel does nothing. |

---

## Part C — Open issues in 0.8

| # | Issue | Effect | Workaround |
| --- | --- | --- | --- |
| 1 | The shop user cannot delete a bill. | Deletes need the super admin. | Platform → Data control. |
| 2 | A clear deletes the history, so the day report of an old date is empty. | By design. Make a backup before a clear. | Shop settings → Backups. |
| 3 | The backups stay on the same PC. | A disk failure loses the shop and the copies. | Copy the `backups/` folder to a USB drive now and then. |

---

## Part D — Result sheet

| # | Date | Tester | Result | Note |
| --- | --- | --- | --- | --- |
| T-01 | | | | |
| T-22 | | | | |
| UAT-04 | | | | |
| UAT-12 | | | | |
| UAT-14 | | | | |
| … | | | | |
