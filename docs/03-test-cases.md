# Surge POS — Test cases

**Version:** 1.5.0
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
| T-43e | Sale receipt unchanged | Open the receipt of a sale bill | `Total`, `Discount`, `Payable` and the payment rows. No refund line. |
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
| T-54 | Approval key | Shop settings → Approval codes → New key | The old code stops working after the app is updated. The setup button reads **Hide my code setup** while the setup is open. |

### A9. Platform and data control (0.6, revised in 0.7 and 0.8)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-55 | Data counts | Super admin → Platform → Tenants → pick the shop → Data control | Counts for bills, stocks, items, codes, users, audit. They match the database. The heading names the tenant. |
| T-56 | Delete one bill | Press Delete on a bill → confirm | The bill and its lines, payments and stock moves go. The count drops by one. |
| T-57 | Delete a stock with bills | Delete a stock whose items are on a bill | `400` "This stock has items on a bill. Delete the bills first." |
| T-58 | Clear needs the word | Press Clear with an empty box | "Type DELETE in the box to confirm." No call is made. |
| T-59 | Clear sales and stock | Tick both, type `DELETE`, confirm | Bills 0, stocks 0, items 0, pieces 0, item types 0. Users and settings stay. |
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

### A11. Screen review (0.8.1)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-74 | First password needs the username | Fresh start, log in as `owner`/`1234`, then `POST /api/users/me/password` with `{current_password, password}` and no `username`, or a wrong one | `400` "Type your username to confirm this is your login." With `username: "owner"` it returns `200`. The same holds for platform `/me/password` with `superadmin`. |
| T-75 | Fresh shop defaults | New database, `GET /api/bootstrap` | `item_types` is `[]`. `settings.default_discount`, `loyalty_pct` and `loyalty_min` are empty. `business_name` is the tenant name. |
| T-76 | Shop info starts from the tenant | `PATCH /api/platform/tenants/:id` with `{name:"My Shop", contact_phone:"071 555 0100", settings:{address:"No. 5 Main Street"}}`, then `GET /api/settings` as the owner | `business_name` "My Shop", `phone` "071 555 0100", `address` "No. 5 Main Street". After the owner saves their own `business_name`, the owner's value is shown. |
| T-77 | Item type add, rename, remove | `POST /api/item-types`, `PATCH /api/item-types/:id` with a new name and sizes, then `DELETE /api/item-types/:id` | `200` each time. The list shows the new values, then the type is gone. |
| T-78 | Duplicate item type name | `POST /api/item-types` with a name that already exists, in other case | `400` "An item type with that name already exists." |
| T-79 | Type in use cannot be removed | `DELETE /api/item-types/:id` for a type that an item uses | `400` "This item type is used by N item(s). Delete those items first." |
| T-80 | Data control is per tenant | `GET /api/platform/data?tenant_id=<a tenant that is not this PC>` | `404` "This tenant has no live data on this PC." |
| T-81 | Clear removes item types | `POST /api/platform/data/reset` with `{scopes:["sales","stock"], confirm:"DELETE"}`, then `GET /api/platform/data` | `counts.item_types` is 0 and `GET /api/bootstrap` returns `item_types: []`. |
| T-82 | Receipt footer fallback | `PATCH /api/settings` with `receipt_footer: ""`, then open a receipt | The footer reads "Thank you. Exchange within 4 days with the receipt. Innerwear cannot be exchanged." A saved footer prints instead of it. |
| T-83 | Super admin account | `POST /api/platform/me/account` with a new name, then `GET /api/platform/me` | The new name is returned. The same call changes the username. |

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
| UAT-41 | Approval code key | Approval codes → New key for the manager | The manager adds the new key to the phone app and the new code works. |
| UAT-42 | Item type | Item types → Add item type → "Belts" with sizes S, M, L, not exchangeable | A belt cannot be returned. |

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
| UAT-51 | First start asks for a password | Log in on a new installation with `owner` / `1234` | A box asks for the username, the current password, the new password and a repeat. The shop does not open until it is set. The two new passwords must match. |
| UAT-52 | The shop opens after the change | Set a new password | The Sell screen opens. Log out and log in with the new password. |
| UAT-53 | The backup is there | Shop settings → Backups | The folder, **Last backup** with the date, and at least one file in the list. |
| UAT-54 | A copy on demand | Press **Back up now** | "Backup saved: …" and the new file at the top of the list. |
| UAT-55 | Restore after a mistake | Sell a test bill, press **Back up now**, delete the bill in Data control, then Backups → Restore the copy | The page reloads, the bill is back in Reports. |
| UAT-56 | Restore asks first | Press Restore on a file | A box shows the date of the copy and says the current data is copied first. Cancel does nothing. |

### B11. Screen review (0.8.1)

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-57 | First start asks the username | New installation, log in as `owner` / `1234` | The box asks for the username. A wrong username shows "Type your username to confirm this is your login." The right one sets the new password. |
| UAT-58 | A new shop has no item type | Shop settings → Item types | "No item type yet" and **Add item type**. Inventory → Add stock also asks for an item type first. |
| UAT-59 | Item types list | Add two types. Type in the search bar. Press Edit on one, change the name, save. Press Remove on the other. | The list filters as you type. The edit and the remove work. A type that an item uses cannot be removed and says why. |
| UAT-60 | Approval codes | Shop settings → Approval codes → Show my code setup → press again | The button reads **Hide my code setup** while open and the setup hides again. The approvers sit a little below the setup. "Key" is used, not "secret". |
| UAT-61 | Users tab | Shop settings → Users | No "Change my password" button. Your own row says "Change it in My profile". Another user's row has **Reset password**, which says to contact Surge for a temporary password. |
| UAT-62 | Shop info defaults | Log in as the super admin, Tenants → this shop → General settings: set an address and a phone. Save. Then Shop settings → Shop info as the owner. | The business name, address and phone show those values. Default discount, loyalty % and loyalty minimum are empty. The receipt footer is empty and shows the standard text as a placeholder. |
| UAT-63 | Reports | Reports → Overview, change the date, press **Show report** | The report shows. The button says **Show report**. The cards have bold black labels and no border. |
| UAT-64 | Clock and clean titles | Open any app and open the side bar | A live date and clock sit at the bottom of the side bar. There is no date pill in Reports, no role pill in Shop settings, no count in Labels or Inventory and no device pill in Sell. No tab repeats its name as a heading. |
| UAT-65 | Platform tabs and tenant pick | Log in as the super admin | Three tabs: Overview, Tenants, Data control. No tenant is open in Tenants until you press one. A tenant opens in a pop-up with General settings, Custom fields and Users in one page. |
| UAT-66 | Data control has its own tenant list | Platform → Data control | The tenant list shows without picking one in Tenants. Pick a tenant there to see its counts, split bill and stock lists, and backups. A tenant that does not run on this PC says it has no shop data here. |
| UAT-67 | Super admin profile | Super admin → My profile | The name and username can be changed and saved. There is no Tenant ID row. |

### B12. Version 1.0

| # | Case | Do | Expected |
| --- | --- | --- | --- |
| UAT-68 | Shortcut hints | Open Sell | The Search, Hold and Take payment buttons show F2, F4 and F9 in brackets. |
| UAT-69 | Price above marked | On Sell, raise a line price above the marked price | The line discount shows 0, not a minus number. |
| UAT-70 | Voucher too high | Try a 1500 voucher on a 1000 bill as the cashier, then as the manager with a code | The cashier is told to use an approval override. The manager can override; the bill is 0 and a 500 voucher is issued. |
| UAT-71 | Label designer | Labels → Label and paper | The designer is inside this pop-up. The main Labels screen has no layout picker. You can add and delete layouts; the default layout cannot be deleted. The search box is above the bubbles. Drag or arrow bubbles to reorder. The barcode fills the free height. |
| UAT-72 | Receipt builder | Shop settings → Receipt builder | Available fields are buttons and add to the focused line. A discounted item prints `N% off`. The preview shows it. |
| UAT-73 | Hidden features | Log in as the cashier and as the manager | Apps and buttons they cannot use are not shown. |
| UAT-74 | Super admin roles | Platform → Roles: add a role, tick permissions, save. Add a user with it. | The role appears in the list, the user can log in and only sees the allowed features. |

---

### A12. Review pass (0.9)

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-82 | Working tips | Hover or press an **i** tip on any screen | A small box shows the tip text. An outside click closes it. |
| T-83 | Receipt builder | Shop settings → Receipt builder: change width, add footer lines, untick an element, change a label | The preview changes before saving. Save receipt keeps the design. |
| T-84 | Label fields picker | Labels → Label and paper: remove a field, add Brand from the list, press Apply | The print uses the new fields only after Apply. |
| T-85 | Stocks name, edit and qty mode | Inventory → Stocks: edit a stock name, and add a stock item in Simple quantity mode | The new name shows and searches. A qty-mode item has one size row with its quantity. |
| T-86 | Partial return | Return 2 of 3 pieces and tick the three checklist boxes | The bill keeps 1 left to return and stock is back by 2. |
| T-87 | Label designer | Labels → Label and paper: add a layout, reorder the bubbles, pick size and font, press Apply | The layout is saved per shop (up to 5) and the label preview uses its fields in top-to-bottom order. |
| T-88 | Sell shortcuts | On Sell press F2, F4, F9 and Esc | F2 focuses search, F4 holds the bill, F9 takes payment, Esc clears the search or payment. |
| T-89 | Platform users and backups | Super admin → Tenants → Users: add and remove a shop user. Data control → Back up now | The user list changes. The backup list shows the new file. |

### A13. Roles and 1.0 features

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-90 | Sell shortcuts on buttons | Open Sell | **Search (F2)**, **Hold (F4)** and **Take payment (F9)** show their keys in brackets. |
| T-91 | Price above marked price | Sell an item, set the price above the marked price | The discount is `0`, never negative. The API returns discount total 0 and discount percent 0. |
| T-92 | Voucher higher than bill (1.4 rule) | Use a voucher of 1500 on a bill of 1000 as the cashier, then close the bill | The voucher is accepted in full with no approval; the bill total is 0. After close the old voucher is `redeemed` with amount 1500, and a new voucher of 500 is issued with `source_bill_id` and the earliest expiry of the vouchers used. |
| T-93 | Receipt discount and fields | Open Shop settings → Receipt builder | A sale line with a lower selling price prints `N% off` in the preview. **Available fields** are buttons and a click adds the token to the focused line. **Discount %** replaces **Was price**. |
| T-94 | Label designer in Label and paper | Open Labels. Check the main screen. Open Label and paper: search box is before the bubbles. New layout, change size and font, move fields, remove a field, add Brand. Check the barcode height grows. | No layout selector or designer button on the main Labels screen. The barcode fills the space left. Delete is absent on Default layout. A PUT with no default layout or six layouts returns `400`. |
| T-95 | Custom role | Super admin → Platform → Roles: add `Floor helper` with only **Use Sell**. Add a user with that role. Log in. | The side bar has Sell only. `POST /api/bills` works. `GET /api/stocks` and `GET /api/item-types` return `403`. |
| T-96 | Role delete guards | Try to delete a built-in role, then a custom role that a user has | Built-in: `400`. Role in use: `400`. A custom role with no users deletes. |
| T-97 | Hidden features | Log in as the cashier, then as the manager | Cashier sees no Shop settings, no Add stock, no item or stock edit and no layout fields. Manager sees Shop settings but no Backups tab, no stock Edit and no cost. |
| T-98 | Backups permission | `GET /api/backups` as the owner, manager and cashier | Owner: `200`. Manager and cashier: `403`. |
| T-99 | Label layout clean | `PUT /api/label-layouts` with old x/y fields | The response has the new `{key,size,font}` fields sorted top to bottom. Active layout is saved in `label_layout_id`. |

### A14. Version 1.1 features

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-100 | Change an existing user's role | Super admin → Tenants → this shop → Users: change Cashier to Manager, then back to Cashier | The picker saves each change without removing the user. The new role applies at the user's next request; Manager shows `can_approve` and gets a key, Cashier loses it. Moving the last active user with **Manage shop settings** to Cashier is refused. |
| T-101 | Suspend a tenant | Platform → Tenants → this shop: Status Suspended → Save tenant. Try a shop login. Then set Active → Save tenant | Shop login returns `403` and shows "Your account has been suspended. Please contact your service provider (Surge)." Super admin login and API still work. After Active, the shop logs in again. `tenant_suspended` and `tenant_activated` are in the audit log. |
| T-102 | Duplicate bill | Sell → Duplicate bill: type a closed bill number and press Find | The bill shows with **Open in browser** and **Print duplicate**. Browser copy prints `DUPLICATE`. Unknown number shows a not-found message. |
| T-103 | Sale bill below zero is a refund | On a sale bill, remove lines or give a discount until the total is negative, then press **Take payment** | The panel shows **Refund due** and the amount. **Close bill** needs an approval code (owner: none). The bill closes with a negative cash payment. See T-129 and T-130. |
| T-104 | Stock view | Inventory → Stocks: click a stock row | A read-only dialog shows items, marked, cost (with `costs.view`) and each size `received N, on hand M`. Edit shows only with **Edit stocks**; Return to supplier only with **Add stock** and returnable pieces. |
| T-105 | Marked price markup % | Shop settings → Shop info shows **Marked price markup %** = 25. Add a stock: cost 1500, target 2000 | Marked price is 2500. A database with `marked_multiplier` 1.25 converts to `marked_markup_pct` 25 on start. |
| T-106 | Hide 0 stock | Inventory → Products: tick **Hide 0 stock** | Sizes with 0 pieces disappear; untick shows them again. `GET /api/skus?hide_zero=1` returns no 0-qty row. |
| T-107 | Role UI hiding | Log in as Cashier | No Add stock, Import stock, Export labels, item Edit or stock Edit; no **New item** on Labels; layout section hidden in Label and paper but paper settings still save; no approval key panel; no cost; no Backups tab. Reports tabs need `reports.view`. |
| T-108 | Label paper and preview | Open Labels, add labels, press **Update preview**. Open Label and paper, set width 2.5, Apply, reload | Toast "Preview updated." or "Add labels to see the preview." Paper width stays 2.5 after reload (`label_w`). Bulk tab reloads rows before the preview. |
| T-109 | Day close off and on | On a fresh tenant run `GET /api/reports/day-close`; then super admin unticks **Day close, open and reopen control** in the tenant's General settings and saves; then ticks it again | Before: 200 and the Day close tab shows (on by default). After untick: `403` and no tab. After tick: tab shows again; GET returns expected cash; POST with counted cash saves the close, shows Balanced/Over/Short, and the close is listed in history. |
| T-110 | Customer records | On an open bill press **Customer**, save phone 0771234567, close the bill. Open Reports → Customers | Customer appears with 1 bill. Opening it shows the bill and the loyalty credit history. Receipt shows the customer line. Empty phone unlinks the bill. |
| T-111 | Purchase return | Inventory → Stocks → a stock → **Return to supplier**: return 1 piece of an item with cost 100 | Pieces leave stock (`purchase_return` move). A supplier credit `SC-000001` for 100.00 shows in the stock view. Returning more than received or on hand is refused. |
| T-112 | Direct print | Shop settings → Receipt printer: set `tcp://127.0.0.1:<port>` of a test listener and press **Print test**. Close a bill | The listener receives ESC/POS bytes starting `1B 40` with the shop name and bill number; a duplicate adds `DUPLICATE`. With no printer set, a clear message asks for a printer name. |
| T-113 | Restore new tables | Make a backup, delete customers/credit/day close, restore the backup | Customers, supplier credits and day closes are back. A v1.0 backup restores with those three tables empty. |

### A15. Version 1.2 UI and label builder

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-114 | Label grid drag and snap | Labels → Label and paper: drag SKU code to the right half of the label | The bubble shows the new column and row (for example `C7 R8`); the field snaps to a grid cell and stays after Apply and reload. |
| T-115 | Resize a label field | Select the barcode on the label, drag the corner handle inward | Width and height change in whole grid cells; the bubble updates; print preview uses the new size. |
| T-116 | Field edit pop-up | Press the pen button on Marked price | A nested pop-up opens over Label and paper. Set Extra large, Serif, Right and column 7. Apply. |
| T-117 | Field styles apply | After T-116 check the designer, the print preview and the preview window | The text is larger, serif and right aligned in all three. The bubble has no size or font selects. |
| T-118 | Barcode options | Press the pen button on Barcode | Text size and font are hidden. Position, width and height remain. The barcode fills its box. |
| T-119 | Preview window | Press **Open preview window** | A separate resizable window opens like the receipt, with Print and the label count. The Labels screen stays open behind it. |
| T-120 | Icon-only Edit switch | Platform → Tenants → this shop → Features: tick **Icon-only Edit buttons**, save, reload the shop | Edit buttons in Inventory and Shop settings show only a pen icon. Untick and save: the word Edit returns. |
| T-121 | Alignment rule | Open Inventory Products and Stocks | Both search boxes start at the same left edge; filters sit beside the search; Refresh is at the right. |
| T-122 | Tablet layout | Set the browser width to 768 px and open Products, Stocks, Reports → Day close and Label and paper | No horizontal page scroll. Tabs and toolbars fit or scroll inside their bar. Cards wrap. Dialogs stay inside the screen. The layout selector and New layout button align at the bottom. |
| T-123 | Label layouts API | `PUT /api/label-layouts` with `{align:'right',x:6,y:7,w:6,h:1}` and old top-to-bottom fields | Grid fields are saved and clamped to the 12 x 8 grid. Old fields become stacked grid rows on load. |

### A16. Version 1.3 day close, refunds, tills and UI

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-124 | Day close default on | Fresh tenant: log in as owner, open Reports | The **Day close** tab is there. `GET /api/reports/day-close` returns 200. The super admin can still turn **Day close, open and reopen control** off for the tenant; then the tab is hidden and the API returns `403`. |
| T-125 | Day close cards | Open Reports → Day close | Three cards only: expected cash in the drawer, card payments, day status. No **Cash kept from bills**, no **Change paid out**, no **Show expected cash** button. |
| T-126 | Close and open the day | Type counted cash, press **Close the day**. Then press **Open the day** as owner | Status becomes Closed with Balanced/Over/Short; history shows the close. Owner opens without a code; status returns to Open and a second history row shows the reopen. |
| T-127 | Closed till blocks selling | Close the day, then scan an item as owner | Pop-up **The till is closed** with no code field. Press OK: the day opens, the scan goes through and the line appears. |
| T-128 | Cashier opens a closed day | Close the day, log in as cashier, scan an item | Pop-up asks for an approval code. A wrong code is refused. The manager's current code opens the day, the scan goes through, and the toast says **The day is open.** |
| T-129 | Refund on a sale bill | On a closed sale bill, change the price or remove a line so the total is below zero, press **Take payment** | Panel shows **Refund due** and the amount. **Close bill** asks for an approval code (owner: none). After confirm the bill closes, shows **Refund paid**, and the day report includes the refund. |
| T-130 | Refund needs approval | As cashier, close a bill below zero without a code | Refused. With the manager's code the bill closes. The negative cash payment is saved. |
| T-131 | Duplicate voucher copy | Duplicate bill on a bill with a voucher | **Vouchers from this bill** lists the code with **Open voucher copy** and **Print voucher copy**. The copy shows DUPLICATE. The voucher stays `redeemed` and cannot be used twice. |
| T-132 | Till code and bill numbers | Shop settings → Tills: set till code B, save, reload, close a bill | Toast confirms the till code. `localStorage.surge_till` is `B`. The new bill number starts with `B`. The Tills tab lists the LAN address from `/api/network`. |
| T-133 | Receipt builder two columns | Shop settings → Shop info at 1280 px | Controls on the left, preview on the right, side by side. Bill elements are a grid of tick boxes. No **Open preview** button. At 500 px the columns stack and the page has no horizontal scroll. |
| T-134 | Labels buttons | Open Labels tabs | The tab bodies have no **Load labels**, **Update preview**, **Open preview** or **Print** buttons. **Update preview** is in the header; **Print sheet** and **Open preview window** are in the preview panel. Bulk preview loads when rows are ticked. |
| T-135 | Tip above dialog | As super admin, open a tenant dialog and hover a tip | The tip shows above the dialog. |
| T-136 | Dark mode | My profile → Dark mode on, reload | The page is dark, the switch stays on, `localStorage.theme` is `dark`. Turn it off: the page is light again. |
| T-137 | Receipt printer help | Shop settings → Receipt printer | The section explains the printer address or queue and characters per line (32 for 58 mm, 48 for 80 mm). |

### A17. Version 1.4 voucher, return, exchange, stocktake and report rules

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-138 | Recent bill lists | Open Returns, Exchanges and Duplicate bill | Each has a search bar, bill type filter, from and to dates and sort. Returns and Exchanges list closed returnable bills; clicking **Return** / **Exchange** opens the bill. Search by bill number filters the list. |
| T-139 | Duplicate search and print | Duplicate bill: search a sale, an exchange and a return bill number, then a voucher code; open and print each copy | All bill types are found. A voucher code finds the voucher and its source bill. Bill and voucher copies print with `DUPLICATE`; the voucher stays single use. |
| T-140 | Loyalty limit and order | On one bill apply a loyalty code, then try a second loyalty code; on another bill apply a voucher then a loyalty code | The second loyalty code is refused. A loyalty code after a voucher is refused (`Apply the loyalty code before any voucher`). |
| T-141 | Voucher stacking and overpay | Apply two vouchers on one bill; then use a voucher larger than a bill and close | Both vouchers appear as separate credit lines and the total drops by each. The larger voucher closes the bill at 0.00; the old code is `redeemed`, unchanged; a new `change` voucher for the rest keeps the earliest expiry; no approval is asked. |
| T-142 | Return cap and chain | Return 1 of 2 pieces; return again; then exchange a piece bought on an exchange receipt and return it from that receipt | The second return is capped at the remaining 1. A third return of that line is refused. The chained receipt caps at its own original minus returned quantity. |
| T-143 | Net paid credit and voucher-paid share | Sell an item with a loyalty code and/or item discount and a voucher payment; return it | Return credit equals the net paid unit price (after discounts and loyalty). The voucher-paid share comes back as voucher credit, not cash. |
| T-144 | Return condition and quarantine | Return one piece as **Resellable** and one as **Damaged / defective** | Resellable raises sellable `qty`. Damaged raises `damaged_qty` and not `qty`; the piece is not offered for sale. The return bill shows the condition chosen. |
| T-145 | Loyalty reversal | Return from a bill whose loyalty code is still unused; separately, return from a bill whose loyalty code was redeemed on another bill | Unused code is reduced proportionally or voided at zero. A redeemed code adds one `deduct` line to the return credit, tracked once (`loyalty_credits.deducted`). |
| T-146 | Exchange cases A/B/C | Exchange for (A) a dearer piece, (B) an equal piece, (C) a cheaper piece | A: customer pays the positive difference. B: total 0, no payment. C: no cash; a new voucher for `returned - new` is issued and prints; the exchange bill links to its parent. |
| T-147 | Exchange cash override | On a cheaper exchange, tick **Cash refund with manager override** without a reason; then with a reason and, as cashier, without a code; then with a valid code | Refused without a reason. Refused for a cashier without an approval code. With the override the negative cash payment is saved, the bill stores the override fields and `exchange_cash_refund_override` is in the audit log. Voucher-paid value still returns as voucher credit. |
| T-148 | Void an exchange | Void a completed exchange that returned a piece, sold a replacement and issued a voucher | `returned_qty` on the original line goes back, both stock sides reverse, the issued voucher is `void`, and the exchange bill is `void`. |
| T-149 | Stocktake | Inventory → Stocktake: start for one stock, enter a count for one size, post; start another and cancel | Difference shows before posting. Posting sets stock on hand to the counted pieces only for counted sizes and books a `stocktake` adjustment per difference. Cancel changes no stock. Recent stocktakes are listed. |
| T-150 | Day report by user and stock watch | Open Reports overview after sales by two users; open Stock watch | Overview shows **Payments by user** with cash and card amounts and bill count per user. Stock watch lists low stock and slow stock (stock on hand and no sale in 60 days). |
| T-151 | Backup mode and extra folder | Shop settings → Backups: set **One copy an hour** and an extra folder, save, then **Copy latest now** | Settings save. `/api/backups` reports `mode: hourly` and the folder. Each new backup copies there; Copied file message shows the path. |

### A18. Version 1.5 layaway, tab order, phone search, damaged stock and drill-down

| # | Case | Steps | Expected |
| --- | --- | --- | --- |
| T-152 | Day report net pieces | Sell two pieces, return one, run the day report | Pieces sold shows 1; revenue is net of the return; by bill type shows net sale lines. |
| T-153 | Damaged stock view | Return one piece as damaged, open Inventory → Products | The **Damaged** column shows 1 for the item; opening the item shows the damaged count; it is not in sellable stock. |
| T-154 | Drill-down returns | Returns: pick a bill from the list | The list and toolbar hide; only the picked bill shows with a back button. Back returns to the list. |
| T-155 | Drill-down exchanges | Exchanges: pick a bill from the list | Same drill-down and back behaviour. |
| T-156 | Drill-down duplicate | Duplicate bill: pick a bill or voucher | Same drill-down and back behaviour; no scroll to the bottom. |
| T-157 | Duplicate type filter | Duplicate bill: set type to Sales | Voucher rows are hidden; only sale bills show. All types shows bills and vouchers in issue order. |
| T-158 | Phone search in returns | Returns: type a customer phone in the search box | Bills for that phone show. |
| T-159 | Phone search in exchanges | Exchanges: type a customer phone in the search box | Bills for that phone show. |
| T-160 | Phone search in duplicate | Duplicate bill: type a customer phone in the search box | Bills for that phone show. |
| T-161 | Empty return discard | Open a return for a bill, add no line, press back | The empty return bill is discarded and does not stay in the list. Reopening the same original reuses an empty open return bill. |
| T-162 | Stocktake filters | Inventory → Stocktake: use item type, search text and counted-state filters | Rows filter as expected; progress count updates. |
| T-163 | Layaway start | Sell with a customer phone; press Layaway with a deposit between 0 and the total | Bill moves to Held; pieces move to reserved; balance due and use-by date show. |
| T-164 | Layaway collect | Collect the balance on a held layaway | Bill closes; reserved pieces move to sold; credits and loyalty are applied. |
| T-165 | Layaway cancel cash | Cancel a layaway and choose cash | Deposit is refunded as a negative cash payment; pieces return to sellable stock. |
| T-166 | Layaway cancel voucher | Cancel a layaway and choose voucher | A voucher for the deposit is issued; pieces return to sellable stock. |
| T-167 | Layaway expiry | Let a layaway expire (or set the date back in the database) | Pieces return to sellable stock; the bill is expired; a voucher for the deposit is issued. |
| T-168 | Tab order owner save | Shop settings → Tab layout: move a tab and save as owner | Order saves and applies to every user. As a manager or cashier the save is refused. |
| T-169 | Browser regression | Run `npm run ui:test` | Login, cash sale, duplicate list, inventory, stocktake and reports all pass. |

## Part C — Open issues in 1.5.1

| # | Issue | Effect | Workaround |
| --- | --- | --- | --- |
| 1 | The shop user cannot delete a bill. | Deletes need the super admin. | Platform → Tenants → this shop → Data control. |
| 2 | A clear deletes the history, so the day report of an old date is empty. | By design. Make a backup before a clear. | Shop settings → Backups. |
| 3 | The backups stay on the same PC unless **Extra copy folder** is set. | A disk failure loses the shop and the copies on that disk. | Set the extra copy folder to a USB drive or network folder in Shop settings → Backups. |
| 4 | A second till works only while the main PC is on and reachable on the shop network. | No offline selling on the second PC. | Keep the main PC on; offline sync is the top roadmap suggestion. |
| 5 | Damaged pieces stay in the quarantine bucket with no write-off screen yet. | Damaged stock is visible as **Damaged qty** but cannot be cleared in the app. | Keep the pieces aside; a write-off action is a future item. |
| 6 | (Fixed in 1.5) Day report pieces and revenue now count sale lines net of returns. | — | — |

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
