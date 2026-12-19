# Surge POS — Business owner guide

**Who this is for:** the owner and the staff of the shop.
**Version:** 1.5.1

This guide explains how to run the shop on the PC: selling, returns, stock, labels, reports and settings. Every action is done in the browser. Nothing needs the internet.

---

## 1. Start and stop the system

**Start**
1. Turn on the PC.
2. Double-click the **Surge POS** shortcut (or `start-windows.bat` in the app folder). A black window opens. Leave it open.
3. Open the browser and go to `http://localhost:3001`.
4. Log in with your username and password.

**First start only.** The shop is made with known passwords. After the first login the app asks you to choose your own password, and it does not open the shop until you do. Each user does this at their own first login.

**Stop**
Close the black window. Do not turn the PC off while a bill is open.

**If the page looks old after an update**
Press **Ctrl+F5** on the page. This loads the new screen.

**A new PC, or a copy for a second shop?** See section 12.

---

## 2. Logins and roles

| User | What they can do |
| --- | --- |
| **Owner** | Everything. Never needs an approval code. |
| **Manager** | Sell, returns, exchanges, void a bill, inventory edits, labels, reports, settings and users. No backups. Uses their own approval code. |
| **Cashier** | Sell, view inventory, use labels and reports. Needs the owner's or a manager's approval code for a return, exchange, void or exchange cash refund override. |

The super admin can change what each role can do and add new roles in **Platform → Roles**, and can change the role of an existing user from the **Role** picker on the user's row in **Platform → Tenants → Users**. The app hides the features a role cannot use. The super admin sees the full list of permissions for each role in **Platform → Roles**.

---

## What is new in 1.1

- **Marked price markup %** in Shop settings replaces the old multiplier. Type `25` for cost + 25%. The marked price fills itself when you add a stock.
- **Hide 0 stock** tick box in Inventory → Products hides sizes with no pieces left.
- **Stocks**: click a stock row (or **View**) to see its items and sizes. **Return to supplier** sends pieces back and makes a supplier credit note at cost.
- **Sell**: **Customer** saves a phone number and name on the bill (it prints on the receipt). **Duplicate bill** tab finds any bill number and prints a copy marked DUPLICATE. A sale bill that would go below zero shows a warning before you take payment.
- **Reports**: **Customers** shows past bills and loyalty credit history per phone number. **Day close**: count the cash in the drawer, see expected cash and the difference, add a note and close the day. (Since 1.3 it is on for every shop and can be opened again.)
- **Direct printing**: Shop settings → **Receipt printer** sets a printer for one-click ESC/POS printing, with **Print test page**. Without a printer, the browser print box still works.
- **Super admin**: suspend a tenant from its **Status** box and Save tenant; suspended logins show the Surge contact message. **Features for this tenant** turns Day close and **Icon-only Edit buttons** on or off per shop.

---

## What is new in 1.2

- The whole app uses one set of text sizes and two font families. Search and filters sit on the left of a panel; action buttons sit on the right, in every screen.
- Screens fit tablets and smaller windows: toolbars stack, grids become one column, tabs scroll sideways and dialogs stay inside the screen.
- **Labels**: the builder is a snap-to-grid drag and drop editor on a 12 by 8 grid. Drag a field to move it, drag the corner to resize it. Use the pen button on a field bubble to set alignment, text size, font, column, row, width and height. The barcode has no size or font options. Old layouts convert to the grid. **Open preview window** opens a separate window like the receipt; the Labels screen stays behind it.
- **Icon-only Edit buttons** (super admin, per shop): when on, Edit buttons across the shop show a pen icon instead of the word Edit.

## What is new in 1.3

- **Day close is on for every shop.** The Day close tab has three cards: expected cash in the drawer, card payments and the day status. Close the day with the counted cash, and open it again when the shop sells later. While the day is closed the till cannot sell; a pop-up asks to open the day. The owner opens it without a code, a manager uses their own code, and a cashier needs the code of the owner or a manager.
- **Refunds on a sale bill.** Change a line, remove a line, give a discount or press **Take payment** on a sale bill. If the total goes below zero the screen shows **Refund due**. Closing the bill needs an approval code (the owner needs none).
- **Duplicate bill** also lists the vouchers from that bill, with **Open voucher copy** and **Print voucher copy**. The copy is marked DUPLICATE; the code stays single use.
- **Two tills.** A second PC on the shop network can sell on the same data. See section 13.
- **Receipt builder** has two columns: controls on the left and the live preview on the right. The bill elements are a grid of tick boxes.
- **Labels**: the extra buttons in the tab bodies are gone. **Update preview** is at the top, and **Print sheet** and **Open preview window** are in the preview panel.
- **Dark mode** switch in **My profile**. The choice is kept in this browser.
- Help tips show above open dialogs.

**Change a password:** log in, press **My profile** at the bottom of the side bar, then **Change password**. You can also change your name and your login name there.

The owner can set the password of any user in **Shop settings → Users**.

**Keep the approval codes safe.** The owner and the manager install an authenticator app on the phone (Google Authenticator, Authy, Microsoft Authenticator). The app shows a new 6 digit code every 30 seconds. A code works one time only.

---

## What is new in 1.4

- **Vouchers and loyalty.** One loyalty code per bill. Vouchers can be stacked on one bill. The loyalty code goes on the item subtotal first, then the vouchers on the post-loyalty payable. A voucher is single use and the old code never changes: if it is worth more than the bill, it is used in full, the bill closes at 0.00 and a new voucher is issued for the rest with the earliest expiry of the vouchers used. No approval is needed for that.
- **Returns** credit the net price paid after item discounts and the original bill's loyalty code. Before a piece is added you choose **Resellable** or **Damaged / defective**; damaged pieces go to a quarantine bucket and do not return to sellable stock. Voucher-paid value comes back as voucher credit.
- **Exchanges** can use a sale bill or an exchange receipt as the original, and each line stops at the pieces not yet returned. If the new piece costs less, a new voucher is issued for the difference by default. Cash out needs **Cash refund with manager override**, a reason code and an approval code, and is logged.
- **Recent bill lists** in Returns, Exchanges and Duplicate bill: search bar, bill type filter, from and to dates, and a sort option. Duplicate bill also lists vouchers and searches any bill type by number or voucher code.
- **Stocktake** in Inventory: count one stock or the whole shop, see the difference and post it.
- **Reports**: **Payments by user** table on the day report, and a **Stock watch** tab with low stock and slow stock (no sale in 60 days).
- **Backups**: choose one copy a day or one an hour, set an **Extra copy folder** (USB drive or network folder) and **Copy latest now**.

## What is new in 1.5

- **Layaway and partial payments.** A sale can be put on layaway with a deposit. The deposit must be more than zero and less than the bill total, and the customer needs a phone number. The pieces move to a reserved bucket. The Held tab lists open layaways with the balance due and the use-by date. The owner sets the layaway days in Shop settings. Collecting the balance closes the bill and moves the reserved pieces to sold. Cancelling refunds the deposit as cash or as a voucher. An expired layaway releases the pieces and issues a voucher for the deposit.
- **Returns and exchanges** hide the list and toolbar after a bill is picked, and show only that bill with a back button. Duplicate bill works the same way. Returns and exchanges can be found by the customer phone number.
- **Inventory** shows a Damaged column and the item view shows damaged pieces. Reserved pieces are shown too.
- **Stocktake** has filters for item type, search text and counted state, plus a progress count.
- **Reports**: the day report counts pieces and revenue net of returns.
- **Tabs**: the owner reorders the Sell, Inventory, Reports and Platform tabs in Shop settings under Tab layout.

## 3. The apps in the side bar

| App | Use it for |
| --- | --- |
| **Sell** | Bills, payments, returns, exchanges, held bills. |
| **Inventory** | Stocks (shipments), items, sizes, pieces, item info. |
| **Labels** | Price and barcode labels. |
| **Reports** | Day reports, custom reports, audit log, day close. |
| **Shop settings** | Business details, loyalty, users, approval codes, item types, tills. |

Press the small button at the top of the side bar to hide or show the app names.

---

## 4. A normal sale

1. Press **Sell**.
2. Scan the barcode, or type the item code, the name or the size. Pick the item from the list and press **Add**.
3. The line shows the marked price, the discount and the price to pay. The bill discount is set in the shop settings (default 20%).
4. To change a line: type the new quantity or price in the box and press Enter. Press **Remove** to take the line off.
5. Press **Take payment**.
6. Type the cash the customer gives you, or the card amount, or both. Press **Close bill**.
7. The receipt window opens. Press **Print receipt**.

**Points to remember**
- The screen stops you when the pieces are not in stock.
- A bill with no payment typed takes the full amount as cash.
- The customer gets a loyalty code when the bill is above the minimum (default Rs. 3,000, 5% back). One code per bill, single use.

### 4.1 Hold a bill
Press **Hold** when a customer goes to get more money or another item. The bill waits in **Held bills**. Press **Resume** to load it back. Press **Discard** to throw it away.

### 4.2 Refund a sale bill
A sale bill can go below zero. Change the quantity or price of a line, press **Remove**, give a discount, or press **Take payment** on a bill that was already paid.

1. The screen shows **Refund due** and the amount to give back.
2. Press **Take payment**, then **Close bill**.
3. Type an approval code from the owner or a manager. (The owner needs no code.)
4. The bill closes and the screen shows **Refund paid**. The refund is written as a negative cash payment and appears in the day report.

### 4.3 Void a wrong bill
A bill that was already closed can be cancelled:
1. **Reports** → find the bill, or ask the manager.
2. **Void** → type the reason → enter an approval code (the owner needs none).
3. The pieces go back into stock and the bill is marked void. It does not count in the sales.

---

## 5. Returns and exchanges

The shop rule is in the receipt footer: an exchange within 4 days with the receipt, and innerwear cannot be exchanged. You can change the days in **Shop settings → Shop**.

### 5.1 Return and give a voucher
1. Press **Sell → Returns**. Recent bills are listed with a search bar, a bill type filter, a from and to date, and a sort option. Type the bill number in the search bar or pick the bill from the list.
2. Press **Return** on the piece that comes back. A return always needs the original bill; there is no return without a bill.
3. Choose the condition: **Resellable** goes back to sellable stock, **Damaged / defective** goes to the quarantine bucket.
4. Tick the checklist: hang tag is on, the item is not worn or washed, it is not innerwear.
5. Type the **approval code** from the owner or a manager. (The owner needs no code.)
6. Press **Return item**. The piece is now on a return bill.
7. Press **Issue voucher**. The voucher code is shown and printed for the customer.
8. Resellable pieces go back into stock automatically. Damaged pieces are kept in quarantine and are not offered for sale.

The credit is the net price paid per piece, after item discounts and the loyalty code on the original bill. If the original bill had a loyalty code that is still unused, the code is reduced or cancelled. If that code was already used on another bill, its value is taken off the return credit. A part paid by voucher comes back as voucher credit.

The voucher is single use and can be stacked with other vouchers. It has no expiry. If it is worth more than the bill, it is used in full, the bill closes at 0.00 and a new voucher is issued for the unspent rest. The old code is marked redeemed and never changed.

### 5.2 Exchange for another piece
1. Press **Sell → Exchanges**. Recent bills are listed with the same search bar, bill type filter, dates and sort.
2. Pick the bill. A sale bill or an earlier exchange receipt can be used. Each line shows how many pieces are still left to return.
3. Return the piece that comes back (condition, checklist and code as above).
4. Scan or type the new piece and press **Add**.
5. The screen shows the difference:
   - **New piece costs more:** take the difference in cash, card or an existing voucher.
   - **Equal value:** the balance is 0.00 and no payment is taken.
   - **New piece costs less:** by default no cash leaves the till. A new voucher is issued for the difference and prints with the exchange receipt.
6. Press **Complete exchange**.

**Cash refund on an exchange.** A cash payout is blocked by default. To pay cash for the difference, tick **Cash refund with manager override**, type a **Reason code**, enter an **Approval code** if you are not the owner, then press **Complete exchange**. The override is kept in the audit trail. The part of the original bill paid by voucher still goes back as voucher credit, not cash.

**Void an exchange.** Voiding an exchange bill (owner or manager) restores the returned quantities on the original bill, reverses the stock on both the returned and the replacement pieces, and marks any voucher issued by that exchange as VOID.

### 5.3 Duplicate a bill or a voucher
1. Press **Sell → Duplicate bill**. The list shows recent bills of every type (sale, exchange and return) and the vouchers.
2. Use the search bar for a bill number or a voucher code, the type filter, the from and to dates and the sort option. Pick a bill or voucher from the list. You can also type a number or code and press **Find exact**.
3. Press **View** or **Print duplicate** for a copy of the bill marked DUPLICATE.
4. For a voucher press **Open copy** or **Print copy**. The copy is marked DUPLICATE. The code stays single use; a second copy is not a new voucher.

### 5.5 Layaway and partial payments
1. Make a sale with a customer phone number.
2. Press **Layaway** and enter a deposit that is more than zero and less than the bill total.
3. The bill moves to the **Held** tab with the balance due and the use-by date.
4. To finish it, press **Collect** on the Held tab and take the balance.
5. To cancel it, press **Cancel** and choose cash or voucher for the deposit.
6. If the layaway expires, the pieces return to stock and a voucher is issued for the deposit.

### 5.4 Returned pieces appear again
Resellable pieces go back into the stock they came from, and the item audit log shows the move. Damaged or defective pieces go into the quarantine bucket: they are not counted as sellable stock and cannot be sold. They stay on the item as **Damaged qty**.

---

## 6. Inventory

A **stock is one shipment**. One shipment can hold many items. Each item has sizes and pieces.

### 6.1 Add a shipment
1. **Inventory → Stocks → New stock**.
2. Type the supplier and the invoice number if you have them.
3. Add item rows: type, item name, brand, cost, marked price, sizes and pieces.
4. Press **Save stock**. The stock gets a number such as `S-000004`.

### 6.2 Add many items from a file
1. **Inventory → Stocks → Download template**.
2. Fill the file in Excel. One row is one item. Keep the column names.
3. **Import** the file. The whole file becomes **one stock**.

### 6.3 Look at the items
**Inventory → Products** shows every item and its pieces.
- Search by name, brand or code.
- Filter by item type.
- Sort by name, by the date the stock was added, or by stock number.
- Press an item to see its sizes, its stock number, the **Audit log** tab, and the damaged and reserved pieces.
- The Products table has a **Damaged** column for pieces in the quarantine bucket.

### 6.4 Correct the pieces or the item details
Press **Adjust** on the item:
- Change the pieces of one size. Give a reason.
- Change the name, brand, material, marked price or cost in the same save.

### 6.5 Stocktake
1. Press **Inventory → Stocktake**.
2. Pick a stock or **The whole shop**, add a note if you want, and press **Start stocktake**.
3. The list shows every size with its expected pieces. Scan or type an item code in the scan box and enter the counted pieces, or type the counted pieces in the row and press Enter. The difference shows at once.
4. Press **Post stocktake**. Every counted size becomes the new stock on hand and one `stocktake` adjustment is booked for each difference. Uncounted sizes stay as they are.
5. Press **Cancel** instead to drop the stocktake without changing stock. Recent stocktakes stay listed with **View** or **Continue**.

### 6.6 Item types
**Shop settings → Item types** starts empty for a new shop. Press **Add item type** and type the name and the sizes, separated by commas. Set **Exchangeable** to No for innerwear, so it cannot be returned.

- Type in the search bar to find a type by name or size.
- **Edit** changes the name, the sizes or the exchangeable switch.
- **Remove** works only when no item uses the type. Remove the items first.

You need at least one item type before you add stock.

---

## 7. Labels

1. Press **Labels**.
2. **Custom**: pick the items and how many labels of each, then **Update preview**. Press **Print**.
3. **Bulk**: many items on one sheet.
4. **Import**: a file of codes and copies.
5. **Label and paper**: size, paper, margins, columns, font, the business name and the layout. Search a field and add it to the label. Drag a field on the label to move it on the 12 by 8 grid; drag its corner handle to resize it. Use the pen button on a field bubble to set text alignment, text size, font, column, row, width and height. The barcode fills its box and has no text options. You can save up to five layouts, and the default layout always stays.

The business name prints on every label when it is in the layout. **Open preview window** opens the preview in its own window, so the Labels screen stays open behind it. The label for an item that is not in the inventory can still be made, and the item can be added to a stock at the same time.

---

## 8. Reports

- **Overview**: the sales of one day (today by default). Total sales, number of bills, pieces, card sales, vouchers. Press the date to change the day, then **Show report**.
- **Custom reports**: choose the dates and the lines, press **Show report**, then print or save as PDF.
- **Payments by user**: the day report shows a small table of cash and card totals per user who closed bills, with the bill count. Use it for a drawer check with two cashiers.
- **Stock watch**: items at or below the low stock limit, and items with pieces on hand and no sale in 60 days.
- **Audit log**: every action with the user and the time. Filter by action.
- **Day close**: close the day with a cash count and open it again when the shop sells later.

Use the day report every evening and write down the cash. Then take the cash out of the drawer.

### 8.1 Day close
Day close is on for every shop. The tab shows three cards:

- **Expected cash in the drawer**: cash from bills less change given, including refunds paid.
- **Card payments**: card sales. This money is not in the cash drawer.
- **Day**: **Open** or **Closed**. When closed, it shows the counted cash and the difference.

**Close the day**
1. Press **Reports → Day close** and pick the date.
2. Count the cash in the drawer and type it in **Cash counted in the drawer**. Add a note if you want.
3. Press **Close the day**. The card shows **Closed** and the difference: **Balanced**, **Short** or **Over**.
4. The history below lists every open and close of the day, with the time, the user, the counted cash, the expected cash and the difference.

**Open the day again**
Press **Open the day** on the same tab. The owner opens it without a code. A manager uses their own code. A cashier needs the code of the owner or a manager.

**While the day is closed**
The till cannot sell. Scanning an item or pressing **Take payment** shows a pop-up to open the day. The owner opens it without a code; a manager or a cashier types an approval code. After the day opens, the scan or payment goes through by itself.

If the super admin turns day close off for this shop, the tab is hidden and the till can sell at any time.

---

## 8.5 Tab layout (owner only)
1. Press **Shop settings → Tab layout**.
2. Move the Sell, Inventory, Reports and Platform tabs up or down.
3. Press **Save order**. Only the owner can save it. The order is stored on the server and applies to every user of the shop.

## 9. Shop settings

| Tab | What you set |
| --- | --- |
| **Shop** | Business name, address, phone, default discount, marked price multiplier, exchange days, low stock warning, loyalty, label business name, **Layaway days**, **Receipt printer**, cost cipher and the **Receipt builder** (width, font, header, footer and voucher lines, bill elements, labels, live preview). The receipt builder has controls on the left and the preview on the right. |
| **Tab layout** | Reorder the Sell, Inventory, Reports and Platform tabs. Owner only. |
| **Cost cipher** | The 10 letters that hide the cost when someone else looks at the screen. |
| **Users** | Add users and set their role. |
| **Approval codes** | Give an approver a new key. Show or hide your own code setup. |
| **Item types** | The types of items, their sizes and whether they can be exchanged. |
| **Backups** | The copies of the shop data, **Back up now**, **Restore**, the automatic backup choice (**One copy a day** or **One copy an hour**), **Extra copy folder** and **Copy latest now**. Set the extra folder to a USB drive or network folder to copy every backup there. The owner sees this tab by default; the super admin can give it to another role. |
| **Tills** | The network address of this PC and the till code for this browser. See section 13. |

Settings open **locked**. Press **Edit settings**, change what you need, then **Save**. The business name, address and phone start from the platform tenant record. Default discount, loyalty % and loyalty minimum are empty until you set them. Leave the receipt footer empty to print the standard text.

**Passwords.** Every user changes their own password in **My profile**. To reset the password of another user, press **Reset password** on their row and contact Surge. Surge sends a temporary password to that user, and the user chooses a new password at the next login.

**Small tips.** A small **i** next to the buttons shows a tip when you hover over it. Tips show above open dialogs.

**Receipt printer.** Direct printing sends a closed bill to the printer at once, without the browser print box. Leave the printer box empty to keep using the browser print window.
- **Printer address or queue**: where the app sends each receipt. For a network printer type `tcp://` and its address, for example `tcp://192.168.1.50:9100`. For a USB printer on a Windows printer queue, type the queue name, for example `POS-80`. The printer must be switched on and reachable from this computer. The app keeps no connection open; it connects each time a receipt prints. Press **Print test page** to check it.
- **Characters per line**: how many characters fit on one line of the paper roll. It sets the receipt layout, not the printer. Use 32 for 58 mm paper and 48 for 80 mm paper. Check the printer manual when unsure.

**Dark mode.** Press **My profile** at the bottom of the side bar and turn on **Dark mode**. The choice is kept in this browser on this PC.

---

## 10. Daily routine

**Before opening**
- Start the PC and the app.
- Check the date and time on the PC. The approval codes depend on the clock.
- Check the cash float.

**During the day**
- Sell every item through the POS, even the small ones.
- Hold a bill when the customer steps away.
- Ask for the approval code only for returns, exchanges and voids.

**At closing**
1. Print the day report.
2. Count the cash and compare it with the report.
3. Press **Reports → Day close**, type the counted cash and press **Close the day**. The till stops selling until someone opens the day again.
4. Check the stock of fast items in **Inventory**.
5. Press **Sell → Held bills** and clear old bills.
6. Check the backup. The app makes one every morning by itself. Open **Shop settings → Backups** and look at **Last backup**. Press **Back up now** if you want a copy of right now.

---

## 11. When something goes wrong

| You see | Do this |
| --- | --- |
| "Only 3 in stock" | Receive the pieces in Inventory, or adjust the size. |
| "That approval code is not valid" | Ask for a new code. The phone and the PC clocks must agree. |
| "That code was already used" | Use the next code. One code, one use. |
| "The exchange window of 4 days has passed" | The shop rule does not allow it. Only the owner can decide. |
| "That bill is not a sale" | You typed an exchange bill number. Use the original sale bill. |
| The page freezes | Press Ctrl+F5. If that fails, restart the app. |
| The password does not work | Contact Surge. Surge sends a temporary password; the user chooses a new one at the next login. |
| "Choose your own password first" | The login still has the known first password. Set your own in the box on the screen. |
| "That backup file is not in the backup folder" | The copy was moved or deleted. Pick another file in **Shop settings → Backups**. |
| "The till is closed" | The day is closed. Press **Open the day** in the pop-up. The owner needs no code; a manager or a cashier types an approval code. |
| "Refund due" | The bill total is below zero. Press **Take payment**, then **Close bill**, and type an approval code (the owner needs none). |
| The second PC cannot open the page | Check that both PCs are on the same shop network, the main PC is switched on, and the address is typed with `http://` and the port `3001`. |

**Data mistakes.** The owner cannot delete a bill. The person who runs the system (the super admin) can delete one bill, one stock, or all the test data in **Platform → Tenants → this shop → Data control**. Call them before you ask for a delete. A delete cannot be undone, so make a backup first.

**A wrong delete or a wrong entry.** Open **Shop settings → Backups**, pick the copy from before the mistake, and press **Restore**. The app saves the current data as a copy first, so a restore can be undone the same way. The shop reloads with the old records.

---

## 12. Get the app onto a shop PC

You need three things: a USB stick, the app folder, and Node.js on the shop PC. Ask
the person who looks after the PC to install Node.js once, if it is not there.

**Copy the app to the USB stick**
1. On the PC where you keep the app, open the app folder.
2. Copy these to the USB stick: `start-windows.bat`, `server.js`, `package.json`,
   `README.md`, and the folders `src`, `public`, `scripts` and `docs`.
3. Do **not** copy the `data` folder or the `backups` folder to a new shop. The new
   PC makes its own shop data.

**Set up the shop PC**
1. Install Node.js from nodejs.org once. Use the offline installer if the shop has no
   internet.
2. Copy the app folder to `C:\SurgePOS`. Do not put it in Downloads or in a OneDrive
   folder.
3. Right-click `start-windows.bat`, then **Send to → Desktop (create shortcut)**.
   Rename the shortcut to **Surge POS**.
4. Double-click the shortcut. The black window opens and the shop page opens in the
   browser.
5. Log in as the owner. The app asks you to choose your own password. Ask the manager
   and the cashier to log in once and do the same.
6. In **Shop settings → Shop**, type the business name, address and phone. Check the
   receipt footer.
7. Make the item types and sizes for this shop, then add the first stock in
   **Inventory → Add stock**.
8. Open **Shop settings → Backups**, check the folder, and press **Back up now**.
   This is your clean copy, before the first sale.
9. Sell one item to test the receipt. Then delete that test bill in **Platform →
   Tenants → this shop → Data control**, so the real bills start at `A000001`.

**Move a shop that already sells**
Close the app on the old PC first. Copy the app folder **and** the `data` folder and
the `backups` folder. Then start the app on the new PC and check one bill.

**Update the app later**
Close the app. Copy the new files into the same folder and say yes to replace. Do not
delete `data` or `backups`. Start the app and press **Ctrl+F5** on the page. The bottom
of the side bar shows the new version number.

**Keep the data safe**
- The app makes a backup every morning by itself. Look at **Shop settings → Backups**
  once a week.
- Once a week, copy the `backups` folder to the USB stick and keep the stick in a
  different place from the PC.
- Do not copy `data` or `backups` into a cloud folder that syncs all day. A sync tool
  can lock the database.

---

## 13. A second till in the same shop

Two PCs in one shop can sell at the same time on the same data. The main PC runs the
app and holds the data. The second PC opens the app in its browser at the main PC's
address. No sync and no copy are needed.

**On the main PC**
1. Start the app as usual. Keep the black window open while any till sells.
2. Open **Shop settings → Tills**. The tab shows the addresses of this PC on the shop
   network, for example `http://192.168.1.20:3001`.
3. The till code of this browser is `A`. Leave it as it is.

**On the second PC**
1. Connect the PC to the same shop network (the same Wi-Fi or router).
2. Open the browser and type the address from the Tills tab, with `http://` at the
   start and `:3001` at the end.
3. Log in with your own username and password.
4. Open **Shop settings → Tills**, type `B` in **Till code** and press **Save till**.
   This browser now uses `B` at the start of its bill numbers, for example `B000001`.

**Points to remember**
- The till code belongs to the browser on that PC. Each till PC sets its own code.
- Both tills see the same stock, bills and reports at once.
- If the main PC is off or asleep, the second PC cannot open the page. Start the app
  on the main PC again.
- The second PC needs no copy of the app and no Node.js. Only a browser.
- If the page does not open, check that both PCs are on the same network and that the
  main PC's firewall allows port 3001.
- The second till works only while it is connected to the main PC. It cannot sell
offline.
