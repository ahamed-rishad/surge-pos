# Surge POS — roadmap

Ideas for the next releases, in the order I would build them. Nothing here is
promised. Each item says what it needs and why it helps.

Done in 0.8: automatic daily backups with a restore screen, and the forced password
change at the first start. Move them to the bottom of the list if you keep score.

---

## 1. Day close and cash reconciliation

**What:** a small screen at the end of the day. The cashier types the counted cash in
the drawer. The app shows the expected cash from the day report (sales, card, refunds,
vouchers) and the difference. The owner adds a note and closes the day.

**Needs:** one table `day_closes` (date, counted cash, expected cash, note, user, time)
and the existing day report numbers.

**Why:** it catches a short drawer on the same day, and it gives the owner a clean
"the day is closed" mark.

## 2. Stocktake sessions

**What:** start a stocktake for a stock or the whole shop. The staff scan or type each
size and enter the counted pieces. The app shows the difference and books an
adjustment move with the reason "stocktake".

**Needs:** a `stocktake` and `stocktake_lines` table, plus the existing stock adjust
code path.

**Why:** a paper stocktake is the slowest job in the shop today.

## 3. Goods receipt list

**What:** a list of the received stocks (supplier, invoice number, date, pieces, value
at cost), and a print for the supplier. Today a stock exists but there is no list.

**Needs:** the `stocks` and `goods_receipts` tables that are already there, plus one
screen and a CSV export.

**Why:** the owner can check an invoice against what was entered.

## 4. Force a new password from the super admin

**What:** the super admin presses "Ask for a new password" on a shop user. The user
must set a new one at the next login. The `must_change_pin` column is already there.

**Needs:** one small API route and a button.

**Why:** a lost or shared password is fixed without handing out a new one by phone.

## 5. Card in the day report as a separate total by payment type

**What:** the day report already splits cash and card. Add a small table by user, so
the owner sees who took what.

**Needs:** `payments` joined to `bills.closed_by`.

**Why:** a shop with two cashiers needs it for the drawer check.

## 6. Direct printing to a thermal printer (ESC/POS)

**What:** print the receipt straight to the printer, without the browser print box.

**Needs:** a small local print helper or a Node driver. The browser cannot reach a
serial or USB printer on its own.

**Why:** one click less for every bill, and the receipt paper feeds itself.

## 7. Label designer

**What:** drag the fields on the label, save up to five label layouts, and pick one per
print.

**Needs:** a layout JSON per tenant, and the current label renderer extended.

**Why:** every shop wants a different label, and today the layout is fixed.

## 8. Purchase returns and supplier credit

**What:** send pieces back to the supplier and keep the cost right.

**Needs:** a stock move kind `purchase_return` and a supplier credit note.

**Why:** a wrong size or a fault in a delivery is common.

## 9. Customer records and loyalty history

**What:** a phone number on a bill, a list of past bills for that customer, and the
loyalty credit history in one place. Today a credit is a code on a paper receipt.

**Needs:** a `customers` table and a `customer_id` on `bills`.

**Why:** a lost receipt means a lost credit today.

## 10. Hourly backups and an off-PC copy

**What:** a choice of one copy a day or one an hour, and a "copy to this folder" that
points at a USB drive or a network folder.

**Needs:** the backup module already in `src/backup.js`, one setting and one folder
picker.

**Why:** a day of work is the most the shop can lose today.

## 11. Encrypted backup file

**What:** an option to lock a backup with a password, for the copies that leave the PC.

**Needs:** `node:crypto` (already used) and a small file header. Nothing else.

**Why:** a USB stick with the whole shop on it should not open in any SQLite viewer.

## 12. Hosted server with one database per tenant

**What:** phase 2. One hosted copy of the server, a login per shop, and one database
file per tenant. The platform console makes, suspends and opens a shop from any PC.

**Needs:** HTTPS, a tenant id on every request (the `tenant_id` setting is the start),
a sync endpoint that replays `op_log` by `op_id`, and a service worker for offline
use.

**Why:** it turns this single-PC app into the shared platform it was designed for.

## 13. Sync between two tills

**What:** two PCs in one shop, each with its own `device_code`, that push and pull
`op_log` rows.

**Needs:** the hosted server above, or a folder both PCs can see.

**Why:** a second counter during a sale day.

## 14. Reports: export and a monthly summary

**What:** CSV and PDF export for every report, and a one page monthly summary for the
owner.

**Needs:** the report queries that already exist, plus `csvEscape` in `src/util.js`.

**Why:** the owner wants the month on paper, not the screen.

## 15. Low stock and slow stock list

**What:** one list of items under the low stock limit, and one list of items with no
sale in 60 days.

**Needs:** the `low_stock` setting (already there) and a date filter on `bill_lines`.

**Why:** cash sits in the wrong sizes.

## 16. Keyboard shortcuts for the Sell screen

**What:** F2 to search, F4 to hold, F9 to take payment, Esc to clear.

**Needs:** one key handler in `public/app.js`.

**Why:** a busy counter is faster on keys than on a mouse.
