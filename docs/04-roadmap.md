# Surge POS — roadmap

Ideas for the next releases, in rough order. Nothing here is promised. Each item
says what it needs and why it helps.

Done so far: 0.8 automatic daily backups and the forced first password change; 0.9
item 7 (label designer) and item 16 (Sell keyboard shortcuts); 1.0 configurable
roles and permissions, a new voucher for the rest of an overpay, the grid label
layout designer, receipt builder fields and discount percent, shortcut hints; 1.1
item 1 (day close), item 6 (direct ESC/POS printing), item 8 (purchase returns and
supplier credit) and item 9 (customer records and loyalty history); 1.3 item 13 (a
second till on the shop network) plus day close open/reopen, sale refunds and dark
mode; 1.4 item 2 (stocktake), item 5 (day report by user), item 10 (hourly backups
and extra copy folder), item 15 (low and slow stock list), the final voucher and
loyalty stacking rules, cumulative returns with net paid value and quarantine, and
the recent-bill lists with search; 1.5 item 1 (day report net pieces and returns),
item 5 (layaway and partial payments), item 7 (find a bill by customer phone),
item 10 (browser regression tests), movable owner-only tabs, a damaged-stock
column, stocktake filters and drill-down bill views.

---

## Dropped from the roadmap

These old items were reviewed and rejected. They are not planned.

- **Old 3 — Goods receipt list:** unnecessary; the stock view and CSV already cover
  the check.
- **Old 4 — Force a new password from the super admin:** redundant; users change
  their own password and the owner can reset one.
- **Old 11 — Encrypted backup file:** not serious enough for the added recovery risk.
- **Old 14 — Reports export and monthly summary:** not serious enough now. Revisit
  after UAT if shops ask for it.

---

## Ranked next priorities (suggested, not started)

These are ranked by value to a running shop against the cost to build. None of them
has been started.

### 1. Report corrections for exchange lines and net returns (fix) — done in 1.5

**What:** count replacement lines from exchange receipts in the day report pieces,
revenue and by-type totals, and show net returns (value returned less replacement
sales) so the report matches the cash and the stock ledger.

**Needs:** the existing day report queries, plus small changes to the `bill_lines`
joins and totals.

**Why:** today the day report counts only `bills.kind = 'sale'` for pieces and
revenue, so an exchange replacement does not show as a sale and a return credit can
look like a loss. Owners will trust the report only if it adds up.

### 2. Offline-first second till and hosted sync (old item 12)

**What:** phase 1, a hosted server with one database per shop and HTTPS; phase 2, a
second till that can sell while the main PC or the network is down and syncs when it
reconnects.

**Needs:** a tenant id on every request, an HTTPS host, an `op_log` push/pull
endpoint with conflict checks, and a service worker queue.

**Why:** the second till is only a browser on the main PC today. If the main PC or
the Wi-Fi drops, the second counter stops selling. This is the largest remaining
business risk and the largest job.

### 3. Profit, discount and stock-value report

**What:** a date-range report showing revenue, cost of goods sold, gross margin,
discounts given and stock value at cost and marked price, with totals per item type.

**Needs:** the cost snapshot already kept on `bill_lines`, `products.cost`, the
existing stock value query and the custom report tables.

**Why:** the owner sees sales and pieces today but not margin or where discounts are
eating profit. The data is already stored, so the cost is mostly a report screen.

### 4. Cashier shift and drawer handover

**What:** open and close a cashier shift per user: starting float, expected cash from
that user's bills, counted cash, difference and a handover slip.

**Needs:** a `shifts` table and the `payments` → `bills.closed_by` join added in 1.4
for the by-user table.

**Why:** two cashiers sharing one drawer cannot prove who is short. The day close
covers the whole day, not one shift.

### 5. Layaway and partial payments — done in 1.5

**What:** take a deposit on a bill, keep the pieces reserved, and collect the balance
later. Show the balance due on the held bill and in a small list of open layaways.

**Needs:** a deposit payment path on an open bill, a balance field on bills, and a
rule for releasing reserved stock when the layaway expires or is cancelled.

**Why:** clothing shops often hold a piece with a deposit. Held bills exist but do
not take money, so staff use paper today.

### 6. Printable day-close slip

**What:** print a short Z report at day close: date, user, cash and card totals,
refunds, vouchers issued and redeemed, counted cash and difference.

**Needs:** the existing day-close figures and the ESC/POS receipt builder.

**Why:** the owner signs the drawer count at the end of the day and keeps the paper
with the cash. It is a small job on top of 1.3 day close.

### 7. Find a bill by customer phone in Returns and Exchanges — done in 1.5

**What:** add the customer phone to the recent-bill search in Returns and Exchanges
and show a customer's bills to pick the right receipt.

**Needs:** the `customers` table and `bills.customer_id` already exist; the search
route needs a join.

**Why:** when the paper receipt is lost, the bill number is hard to find. The phone
is already on many bills, and the rule still requires a real original bill.

### 8. Bulk price and markup update

**What:** pick an item type or stock and raise or lower marked prices by a percent or
amount in one step, with a preview before saving.

**Needs:** one bulk update route and a preview table.

**Why:** a price change across many sizes means editing items one by one, which is
slow and easy to get wrong.

### 9. Digital receipt and voucher by WhatsApp or SMS (optional internet)

**What:** send the receipt link or voucher code to the phone saved on the bill.

**Needs:** an internet connection, an opt-in setting and a messaging provider.

**Why:** paper vouchers get lost and cause disputes. This waits until a shop asks for
it because the app is designed to run without internet.

### 10. Browser regression tests for the counter flow — done in 1.5

**What:** scripted browser checks for login, sale, cash/card, voucher stack, return,
exchange cases A/B/C, stocktake and day close.

**Needs:** Playwright or a similar local runner, plus stable test ids on the main
controls.

**Why:** `public/app.js` is one large module and API tests do not catch screen
regressions. A short browser suite would protect each release before UAT.
