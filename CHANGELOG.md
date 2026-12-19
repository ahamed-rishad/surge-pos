# Changelog

All notable changes to Surge POS. Major releases use `1.0`, later fixes add a
third digit (`1.0.1`). The three digits are the same as `package.json`.

## 1.5.1

Verification pass for 1.5.0. Re-checked layaway cancel and expiry UI, stocktake
filters, report day cards, tab layout save and owner-only access, cashier view and
the damaged-stock pill. Fixed package.json duplicate devDependencies entry. Bumped
version numbers across the app.

## 1.5.0

Movable owner-only tabs, layaway and partial payments, phone search in returns and
exchanges, damaged stock in inventory, net day report lines, and browser regression
tests.

**Layaway and partial payments**

- A sale can be put on layaway with a deposit. The deposit must be more than zero
  and less than the bill total, and the customer needs a phone number. The pieces
  move to a reserved bucket.
- The Held tab lists open layaways with the balance due and the use-by date. The
  owner sets the layaway days in Shop settings.
- Collecting the balance closes the bill and moves the reserved pieces to sold.
  Cancelling refunds the deposit as cash or as a voucher. An expired layaway releases
  the pieces and issues a voucher for the deposit.

**Returns and exchanges**

- After a bill is picked in Returns or Exchanges the list and toolbar hide and only
  that bill is shown, with a back button. Duplicate bill works the same way.
- Returns and exchanges can be found by the customer phone number.
- An empty open return bill is discarded instead of left behind, and the same empty
  bill is reused for the same original bill.

**Inventory and stocktake**

- Inventory shows a Damaged column and the item view shows damaged pieces. Reserved
  pieces are shown too.
- Stocktake has filters for item type, search text and counted state, plus a progress
  count.

**Reports**

- The day report counts pieces and revenue net of returns, and shows net sale lines
  per bill type.

**Tabs and settings**

- The owner reorders the Sell, Inventory, Reports and Platform tabs in Shop settings
  under Tab layout. Only the owner can save the order.

**Tests**

- Added scripts/ui-test.mjs, a Playwright browser regression test.

## 1.4.0

Final voucher and loyalty rules, cumulative returns and exchanges, stocktake, day report by user, hourly backups and stock watch.

**Vouchers and loyalty**

- One loyalty code per bill. Vouchers can be stacked on one bill. The loyalty code goes on the item subtotal first, then the vouchers on the post-loyalty payable.
- Vouchers are single-use exact-ledger records and the old code is never changed. When a voucher is worth more than the bill, it is consumed in full, the bill closes at 0.00 and a new voucher is issued for the unspent rest with the earliest expiry of the vouchers used. No override approval is needed.
- The Sell panel lists each applied voucher or loyalty credit and its amount.

**Returns and exchanges**

- Every return or exchange references a valid original bill. Each line tracks its original quantity and the quantity already returned; the left quantity is the cap. A piece bought on an exchange receipt can be returned against that receipt with the same cap.
- The credit is the net paid unit price after item discounts and the loyalty code on the original bill. Voucher-paid value counts as tender and returns as voucher credit.
- Before a return is committed the piece is marked **Resellable** (back to sellable stock) or **Damaged / defective** (a separate quarantine bucket).
- Exchange balance: the customer pays a higher replacement; equal values settle at 0.00; a lower replacement issues a new voucher for the difference by default. A cash refund on an exchange is blocked unless **Cash refund with manager override** is ticked with a reason code and an approval code, and it is logged in the audit trail. The voucher-paid part of the original bill goes back as voucher credit.
- A return reduces or voids an unredeemed loyalty code from the original bill. A redeemed loyalty code is deducted from the return credit.
- Each exchange closes as a linked bill with the original bill as parent, the returned lines, the replacement lines, the net difference, any voucher issued and any override. Voiding an exchange reverses the returned quantities, both stock sides and marks its voucher VOID.

**Bill lists and duplicate bill**

- **Returns**, **Exchanges** and **Duplicate bill** list recent bills with a search bar, a bill type filter, a from and to date, and a sort option. Clicking a bill opens it in Returns or Exchanges.
- **Duplicate bill** searches bills of every type (sale, exchange and return) and vouchers, and prints or opens copies. Printing a duplicate uses the same direct printer path as a sale receipt.

**Stocktake**

- New **Inventory → Stocktake** tab. Start a stocktake for one stock or the whole shop, scan or type a code and enter the counted pieces, see the difference, then post or cancel. Posting books one adjustment per size with the reason `stocktake`. Recent stocktakes stay listed.

**Reports, backups and stock watch**

- The day report has a **Payments by user** table (cash and card, with bill count and amount) for the drawer check.
- New **Reports → Stock watch** tab: items at or below the low stock limit, and items with stock on hand and no sale in 60 days.
- **Shop settings → Backups**: choose one copy a day or one copy an hour, set an extra copy folder (USB drive or network folder), and **Copy latest now**. Each new backup is copied to the extra folder.

**Review fixes**

- Duplicate printing works for sale, exchange and return bills and for vouchers. Voucher and bill lookups accept any bill type and voucher code.
- Dark mode, day close, refund and till code paths checked; demo stock in the quarantine bucket is not offered for sale.

## 1.3.0

Day close control, refunds on sale bills, a second till, and a cleaner interface.

**Day close**

- Day close is on for every shop by default. The super admin can still turn it off
  for one shop in **Platform → Tenants → Features**.
- The Day close tab has three cards: expected cash in the drawer, card payments, and
  the day status. The two extra cards and the **Show expected cash** button are gone.
- The day can be closed and opened again from the same tab. The history shows every
  open and close of the day.
- While the day is closed the till cannot sell. Scanning or taking payment shows a
  pop-up to open the day. The owner opens it without a code, a manager uses their own
  code, and a cashier needs the code of the owner or a manager.

**Refunds**

- A sale bill can go below zero when a line is changed, removed, discounted or paid
  out. The payment screen shows **Refund due** and the amount to give back.
- Closing a bill below zero needs an approval code. The owner needs none, a manager
  uses their own code, and a cashier needs the code of the owner or a manager. The
  refund is written as a negative cash payment and shows in the day report.

**Vouchers**

- **Duplicate bill** now lists the vouchers issued on that bill, with **Open voucher
  copy** and **Print voucher copy**. The copy is marked DUPLICATE. The code stays
  single use.

**Two tills**

- A second PC on the same shop network can open the app at the main PC's address and
  sell on the same data at the same time. **Shop settings → Tills** shows the address
  and sets the till code for this browser. Bill numbers start with the till code
  (`A000001`, `B000001`).

**Interface**

- **Receipt builder** uses two columns: controls on the left, live preview on the
  right. The bill elements are a tidy grid of tick boxes.
- **Labels**: the duplicate **Load labels**, **Update preview**, **Open preview** and
  **Print** buttons are removed from the tab bodies. **Update preview** sits at the
  top, and **Print sheet** and **Open preview window** sit in the preview panel.
- Help tips show above open dialogs.
- **Dark mode** switch in **My profile**. The choice is kept in this browser.
- **Receipt printer** help text explains the printer name, the connection and the
  characters per line.

**Docs and license**

- Added the **Surge POS License** (see [LICENSE](LICENSE)).
- The owner guide covers day close, refunds, duplicate vouchers, the receipt printer
  and two tills.

## 1.2.0

A full UI sweep, tablet support, and a grid label builder.

**UI sweep**

- One fixed type scale (11, 12, 13, 14, 16, 18, 22 px) and two font families (sans and
  mono) across the app. Headings, labels, buttons, tables, cards and dialogs use the
  same sizes.
- One alignment rule: search and filter fields sit on the left of a panel; action
  buttons and help tips sit on the right. Applied to Inventory Products and Stocks,
  Duplicate bill, Reports, Day close and Customers.
- Buttons that share a line with a selector align to the bottom of the selector (the
  Label and paper layout row).
- Responsive layouts for tablets and small screens: tabs scroll sideways, toolbars
  stack, grids become one column, dialogs fit the screen, wide tables scroll inside
  their panel and the Day close cards no longer overflow.
- Optional icon-only Edit buttons: per-tenant **Icon-only Edit buttons** switch in
  **Platform → Tenants → tenant → Features**. When on, Edit buttons show a pen icon;
  when off they keep the word Edit.

**Labels**

- The label builder is a snap-to-grid drag and drop editor on a 12 by 8 grid. Drag a
  field to move it; drag its corner handle to resize; positions snap to grid cells.
  For example, put the SKU code and marked price side by side on the same row.
- Each field bubble has a small pen button. It opens a nested pop-up over **Label and
  paper** with text alignment (left, center, right), text size, font, column, row,
  width and height. The barcode has no text size or font options; it fills its box.
- Fixed the font family setting: the font name was cut by the HTML attribute quotes,
  so Serif and Mono did not change the label. Size, font and alignment now apply to
  the chosen field in the preview, the print sheet and the preview window.
- Old top-to-bottom layouts are converted to the grid on load.
- **Open preview window** opens a separate window like the receipt, so the labels
  screen stays open behind it.

**Verified from 1.1**

- Checked on fresh data in a browser: the platform role picker, the Day close tab and
  close action, and the top **Update preview** button.

## 1.1.0

Requested features, roadmap items 1, 6, 8 and 9, and a fresh review of 1.0.

**Platform and tenants**

- The super admin changes an existing shop user's role from the role list on the
  user's row in **Platform → Tenants → Users**. The change applies at the next
  request. A user who needs an approval code gets a new key, and a user who no
  longer needs one loses it. The last user with **Manage shop settings** cannot be
  moved off that permission.
- **Suspend** now works: saving a tenant with status **Suspended** blocks every shop
  login, and the login screen shows "Your account has been suspended. Please
  contact your service provider (Surge)." The super admin login always stays
  active. Setting the tenant back to **Active** opens the shop again.
- Tenant **General settings** has a **Features for this tenant** box. **Day close and
  cash reconciliation** is off for a new tenant; when off, the shop works as in 1.0.
- **Data control** counts customers, supplier credits and closed days, and a clear
  removes them with their group.

**Sell and receipts**

- **Duplicate bill** tab: type any bill number, see the bill and print a copy marked
  `DUPLICATE`. It goes to the receipt printer when one is set, or opens the receipt
  page for the browser print box.
- A sale bill can no longer go below zero through a line change, a line delete, the
  bill discount or Take payment. The screen shows a clear warning instead of a
  refund due that the close then refuses.
- **Customer** on the Sell bill: a phone number and name are saved on the bill and
  print on the receipt. A phone number links every bill to the customer record.
- **Direct printing (ESC/POS)**: **Shop settings → Receipt printer** takes a printer
  name, `tcp://host:port`, `lp` queue, device path, or Windows printer queue; the
  receipt builds with 32 or 48 columns, header, totals, loyalty and voucher codes
  and a cut. A closed bill prints at once when a printer is set, with the browser
  print button as fallback. **Print test page** checks the printer.
- Loyalty credit history and past bills are grouped under the customer in **Reports
  → Customers**.

**Inventory**

- In **Stocks**, click a stock row (or **View**) to open a read-only view with its
  items, sizes received and on hand, and supplier credits. The View dialog has
  **Return to supplier** for a user with **Add stock**.
- **Products** has a **Hide 0 stock** tick box. The server filters the same way with
  `?hide_zero=1`.
- **Return to supplier** on a stock: return up to the pieces received and still on
  hand. The pieces leave stock as a `purchase_return` move and a supplier credit
  note (`SC-000001`…) is made at cost.
- Cost is a real permission, **View cost** (`costs.view`). Owner has it; Manager and
  Cashier do not. Cost is hidden everywhere for a role without it.

**Pricing and day close**

- **Marked price markup %** replaces the old marked price multiplier. 25 means
  marked price is cost + 25%. Older shops convert their multiplier on start
  (1.25 becomes 25).
- **Day close and cash reconciliation** (roadmap 1): when the super admin turns it on
  for the tenant, **Reports → Day close** shows expected cash in the drawer (cash
  taken less change paid), counted cash, the difference and a note. The day is
  saved in `day_closes`.

**Labels**

- Label and paper settings (size, paper, margin, gap, columns, font, rotation) are
  saved on the server. A Labels user with **Use Labels** can set the paper without
  **Manage labels**; the layout section is hidden for that role.
- **Update preview** works in every label tab: it reloads the bulk rows, redraws the
  preview and says when there is nothing to show.

**Review and cleanup**

- Every control a role cannot use is hidden: Add item on Labels needs **Add stock**,
  the approval key panel needs **Give approval codes** or **Approve without a code**,
  the approver list comes from the server, and the catalog lookups accept Inventory
  or Sell access.
- Restore covers the three new tables; an older backup leaves them empty.
- The smoke test covers the new routes, the suspended login, the role change, the
  supplier credit, the customer history and a fake network printer.

## 1.0.0

Requested features, configurable roles, and a review pass on the 0.9 screens.

**Sell and receipts**

- The **Search**, **Hold** and **Take payment** buttons show their keyboard shortcut
  in brackets: F2, F4 and F9.
- A price above the marked price shows a discount of **0**. It never shows a
  negative discount.
- The receipt line shows the discount as a percentage (`10% off`) instead of a
  was-price. The receipt builder lists real **Available fields** buttons in place of
  the placeholder text. A click adds the field to the line being typed in. The
  receipt preview shows the discount percentage.
- The receipt builder has a **Discount %** bill element in place of **Was price**.

**Vouchers**

- The equal-or-greater rule stays. A voucher cannot be used on a bill with a lower
  value in the normal flow.
- **Override voucher limit** handles the exceptional case. A user with that
  permission enters an approval code and uses the voucher. The bill goes to zero,
  and the left-over value is issued as a new voucher with its own code. The new
  voucher is linked to the bill and prints on the receipt.
- The super admin sets the permission and who can approve it.

**Labels**

- The label designer is now inside **Label and paper**. The old **What prints**
  picker and the separate designer window are gone, and the main Labels screen has
  no layout selector.
- Layouts have a top-to-bottom field order. Drag the bubbles or use the arrows.
  Each field has fixed choices for text size and font.
- The barcode grows in height to fill the space left on the label.
- Add layouts and delete custom layouts. The **Default layout** always stays and
  cannot be deleted. Up to five layouts are saved per shop.
- The field search box sits before the selected field bubbles.
- Old x/y label layouts are converted to the new top-to-bottom order.

**Roles and permissions**

- The super admin sets what every role can do in **Platform → Roles**, including
  new custom roles. Built-in roles are Owner, Manager and Cashier. A role that users
  still have cannot be deleted.
- The app hides apps, tabs and controls the role cannot use. The server refuses
  those calls too. The owner picks the role for a new user from the full role list.
- Backups have their own **Manage backups** permission, separate from shop settings.
- New document: [docs/05-user-roles.md](docs/05-user-roles.md).

**Review and cleanup**

- First-login pop-up spacing is even above the title and below **Save password**.
- The receipt builder preview, label designer and narrow-width screens were checked
  in a browser. Label action rows wrap, mobile tabs wrap, the scan box takes its own
  row on a small screen, and label bubbles stack cleanly.
- Removed the old designer code and empty label placeholders, and simplified the
  role lookup and permission checks.

## 0.9.0

A large review pass, plus roadmap items 7 (label designer) and 16 (Sell keyboard
shortcuts).

**Login and first start**

- The login screen keeps only the form. The two helper lines are gone.
- The first password pop-up fills the username and current password from the login.
- The pop-up uses a short call to action, with equal spacing above the title and below
  **Save password**.

**Platform console**

- A tenant opens in one pop-up with General settings, Custom fields and Users stacked.
  There are no tabs inside a tenant.
- The super admin can add and remove shop users. The last admin cannot be removed.
- **Data control** has its own tenant list and does not need a tenant picked in
  **Tenants** first. Bill and stock delete lists are separate.
- The super admin can make backups from Data control and read the backup list.

**Shop settings**

- All **i** tips work: hover or press one, and an outside click closes it.
- A new **Receipt builder**: width, font, any number of header, footer and voucher
  lines, element switches, labels, tax note and live preview. The voucher has its own
  footer.
- The cost cipher explanation moved into an **i** tip.
- Approval key and link fields have a copy button inside the field.
- Item types has no duplicate **Add item type** button in the empty state.
- **Stocks** is a new Inventory tab with search and owner-only edit. A stock has a
  name. Each item can use **Pieces for each size** or **Simple quantity**.
- Labels: **Label and paper** uses a searchable field picker with default fields Item
  name, Marked price, SKU code, Barcode and Cost (code only). Changes apply on
  **Apply**. The cost code prints without the word "Cost".
- **Update preview** sits next to **Label and paper**, and works in Custom, Bulk and
  Import labels. Barcodes are shorter so the SKU code is not cut off.
- **Label designer**: drag fields on the label, save up to 5 layouts per shop and pick
  one in the Labels header for printing.

**Sell, receipts and returns**

- The quantity selector and **Apply cash** are gone from Sell. The **Take payment**
  button is below the voucher code.
- Receipts print real Code 39 barcodes. The default total label is **Total**.
- Partial returns: the return pop-up asks for the quantity (default is the bill
  quantity), and the checklist has three separate rows.
- Shortcuts: **F2** search, **F4** hold, **F9** take payment, **Esc** clear.

## 0.8.1

A screen review pass. No change to the selling flow.

**First start**

- The password pop-up now asks for the username as well. A wrong username is
  refused with a clear message. This applies to shop users and the super admin.

**Platform console**

- Three tabs: **Overview**, **Tenants** and **Data control**.
- Overview shows the tenant counts, the tenant list and the app list.
- No tenant is open by default. Press a tenant in **Tenants** to open it.
- Tenant settings use tabs: **General settings**, **Custom fields** and **Users**.
  General settings now has the business address.
- **Data control** belongs to the tenant picked in Tenants. With no tenant picked it
  asks for one. A tenant that does not run on this PC has no live data here, and the
  screen says so. The API refuses such a tenant.
- **My profile** lets the super admin change the display name and username. The
  tenant ID is no longer shown in the profile.

**Shop settings**

- **Item types** is a real list: a search bar with **Add item type** on its right, and
  **Edit** and **Remove** on each type. Add and Edit use one pop-up. A duplicate name
  is refused. A type used by an item cannot be removed.
- A fresh shop has no item types. "Clear data" with the stock box removes the item
  types too, so the shop starts empty.
- **Approval codes**: the button changes to **Hide my code setup**. The approvers sit
  below the setup with a gap. "Secret" is now called **key** everywhere.
- **Users**: the second "Change my password" button is gone; passwords are changed in
  **My profile** only. Another user's row has **Reset password**, which tells the
  owner to contact Surge for a temporary password.
- **Shop info** starts with the business name, address and phone of the platform
  tenant record, until the owner saves their own. Default discount, loyalty % and
  loyalty minimum are empty by default. The receipt footer shows the standard text as
  a placeholder; the receipt prints it when the box is empty.

**Reports**

- The **Run** button is now **Show report**.
- The data cards have no border and the labels are bold and black.

**Around the screens**

- A live clock sits at the bottom of the side bar and shows while the rail is open.
- Removed the date pill in Reports, the role pill in Shop settings, the line count in
  Inventory, the label count in Labels and the device pill in Sell.
- A heading that only repeated the tab name is gone. Help text is now a small **i**
  tip next to the panel buttons: hover it to read the tip.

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
