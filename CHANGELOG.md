# Changelog

All notable changes to Surge POS. The app follows a simple version number:
`0.<n>` for each release, and the three digits are not used.

## 0.8

**Safeguards**

- The app copies the database one time a day by itself, on the first start of the
  day, and keeps the newest 30 copies in `backups/`.
- New **Backups** tab in Shop settings: the folder, the last copy, every file,
  **Back up now** and **Restore**.
- Restore runs while the app is on. It saves the current data first, then puts every
  record back in one step, and keeps the person who pressed Restore logged in.
- Every default login must choose its own password before the shop opens. The
  default password cannot be reused. The super admin follows the same rule. An
  older database is checked on start and a default password is marked.

**Refund receipt**

- An exchange that gives money back prints `Returned pieces`, `New pieces`,
  `Refunded to customer` and `Cash refunded` as positive amounts, plus the line
  "Money was refunded to the customer." No negative payable is printed.
- Returned lines show their value without a minus sign.

**Refund close path**

- The server records the refund itself as one cash payment of the whole negative
  total. The screen cannot send a refund amount.
- A sale bill still cannot close below zero.
- Fixed the stored refund amount, which was 100 times too small.

**Data control**

- One sweep runs after every delete and every clear. It removes a line, payment,
  voucher, loyalty credit or stock move whose bill or item is gone.
- It also removes sync queue rows for deleted records, so a sync cannot bring a
  deleted bill back.
- A bill delete and a clear leave no record behind.
- Removed an unused field from the data counts.
- `scripts/backup.js` and `npm run backup` are gone; the app does the backups now.

**Docs**

- Technical guide: sharing the app on a USB stick, updates, and how one PC runs one
  shop.
- Owner guide: getting the app onto the shop PC, and the Backups screen.
- Test cases: T-64 to T-73 and UAT-51 to UAT-56.
- New `docs/04-roadmap.md` with the next features.

## 0.7

- An exchange can give money back. When the returned piece costs more than the new
  piece, the screen shows the refund due and the bill closes with a negative cash
  payment.
- The stock moves stay right: the returned piece goes back, the new piece goes out.
- The day report shows a **Refunds paid** card.
- A sale bill cannot go below zero.
- The Returns heading depends on the role: the owner reads that no code is needed.
- Data control refuses to clear the stock while bills still use the items.
- A deleted bill takes its returns and exchanges with it.
- Used approval codes stay unless they are cleared on their own.

## 0.6

- **Platform console → Data control**: counts of bills, stocks, items, codes, users
  and audit rows. Delete one bill or one stock, and clear whole groups (bills and
  returns, stocks and items, audit log, used approval codes).
- A stock or an item that is on a bill is protected.
- `npm run fresh` starts a new shop with no test data. It saves the old database in
  `backups/` first.
- A clear resets the numbering, so the first bill is `A000001` again.
- Three guides in `docs/`.

## 0.5

- A stock is one shipment and holds many items, so one delivery is added in one go.
- The item list shows the stock number, filters by item type and sorts by name,
  newest stock or stock number.
- The stock pop-up edits the item information and the pieces together.
- Each import becomes a new stock. There is a CSV template to fill in.
- Labels has tabs (Custom, Bulk, Import), label and paper settings in a pop-up, and
  a preview that opens in the browser.
- Reports has tabs (Overview, Custom reports, Audit logs).
- Shop settings is locked until **Edit settings**, uses passwords instead of PINs,
  and keeps approval codes and item types in their own tabs.
- The owner never needs an approval code.

## 0.4

- Inventory has a tabs bar: Products, Add stock, Import stock.
- Stock is added as a stock: one product, its sizes and the pieces. Only sizes with
  pieces make a stock record.
- Item codes are sequential numbers and are also the SKU primary key.
- Stock changes use a pop-up.
- The super admin sets the Sell screen title per tenant.

## 0.3

- The Sell page has four tabs: Sell, Returns, Exchanges and Held bills.
- It shows the change due before the bill closes, takes cash and card on one bill,
  and lets any user change the price of a line for that bill only.
- It searches items by name or code.
- Pop-ups replace the browser message boxes.

## 0.1 – 0.2

- The first build: logins with roles, item types, products, sizes, the stock ledger,
  the first bills and the label sheet.
