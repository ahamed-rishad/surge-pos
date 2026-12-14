# Surge POS — Business owner guide

**Who this is for:** the owner and the staff of the shop.
**Version:** 0.8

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
| **Manager** | Sell, returns, exchanges, void a bill, settings, users. Uses their own approval code. |
| **Cashier** | Sell, returns and exchanges. Needs the owner's or a manager's approval code for a return, exchange or void. |

**Change a password:** log in, press **My profile** at the bottom of the side bar, then **Change password**. You can also change your name and your login name there.

The owner can set the password of any user in **Shop settings → Users**.

**Keep the approval codes safe.** The owner and the manager install an authenticator app on the phone (Google Authenticator, Authy, Microsoft Authenticator). The app shows a new 6 digit code every 30 seconds. A code works one time only.

---

## 3. The apps in the side bar

| App | Use it for |
| --- | --- |
| **Sell** | Bills, payments, returns, exchanges, held bills. |
| **Inventory** | Stocks (shipments), items, sizes, pieces, item info. |
| **Labels** | Price and barcode labels. |
| **Reports** | Day reports, custom reports, audit log. |
| **Shop settings** | Business details, loyalty, users, approval codes, item types. |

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

### 4.2 Void a wrong bill
A bill that was already closed can be cancelled:
1. **Reports** → find the bill, or ask the manager.
2. **Void** → type the reason → enter an approval code (the owner needs none).
3. The pieces go back into stock and the bill is marked void. It does not count in the sales.

---

## 5. Returns and exchanges

The shop rule is in the receipt footer: an exchange within 4 days with the receipt, and innerwear cannot be exchanged. You can change the days in **Shop settings → Shop**.

### 5.1 Return and give a voucher
1. Press **Sell → Returns**.
2. Type the bill number from the customer's receipt. Press **Find bill**.
3. The items of that bill appear. Press **Return** on the piece that comes back.
4. Tick the checklist: hang tag is on, the item is not worn or washed, it is not innerwear.
5. Type the **approval code** from the owner or a manager. (The owner needs no code.)
6. Press **Return item**. The piece is now on a return bill.
7. Press **Issue voucher**. The voucher code is shown and printed for the customer.
8. The piece goes back into stock automatically.

The voucher is single use. It cannot be combined with another voucher or credit.

### 5.2 Exchange for another piece
1. Press **Sell → Exchanges**.
2. Find the bill.
3. Return the piece that comes back (checklist and code as above).
4. Scan or type the new piece and press **Add**.
5. The screen shows the difference: to pay, or to give back.
6. Press **Complete exchange**. Take the difference or give the change.

When the returned piece costs **more** than the new piece, the screen shows **Refund due** and the amount to give back. Leave the cash and card boxes empty and press **Complete exchange**. The bill closes, the refund is written as a negative cash line, and the day report shows it under **Refunds paid**. The customer can also take a voucher for the difference if you prefer: use the Returns tab.

### 5.3 Returned pieces appear again
Every returned piece goes back into the stock it came from, and the item audit log shows the move.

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
- Press an item to see its sizes, its stock number and the **Audit log** tab.

### 6.4 Correct the pieces or the item details
Press **Adjust** on the item:
- Change the pieces of one size. Give a reason.
- Change the name, brand, material, marked price or cost in the same save.

### 6.5 Item types
**Shop settings → Item types** holds Trousers, Shirts, Innerwear and their sizes. Set **Exchangeable** to No for innerwear, so it cannot be returned.

---

## 7. Labels

1. Press **Labels**.
2. **Custom**: pick the items and how many labels of each, then **Update preview**. Press **Print**.
3. **Bulk**: many items on one sheet.
4. **Import**: a file of codes and copies.
5. **Label and paper**: size, paper, margins, columns, font, barcode and the business name. These settings stay.

The business name prints on every label when the switch is on. A preview can be opened in its own browser window. The label for an item that is not in the inventory can still be made, and the item can be added to a stock at the same time.

---

## 8. Reports

- **Overview**: the sales of one day (today by default). Total sales, number of bills, pieces, card sales, vouchers. Press the date to change the day.
- **Custom reports**: choose the dates and the lines, then print or save as PDF.
- **Audit log**: every action with the user and the time. Filter by action.

Use the day report every evening and write down the cash. Then take the cash out of the drawer.

---

## 9. Shop settings

| Tab | What you set |
| --- | --- |
| **Shop** | Business name, address, phone, currency, default discount, marked price multiplier. |
| **Loyalty and receipt** | Loyalty %, minimum bill, exchange days, receipt footer. |
| **Cost cipher** | The 10 letters that hide the cost when someone else looks at the screen. |
| **Users** | Add users, set their role, change their password, turn a user off. |
| **Approval codes** | Give an approver a new code secret. Show the 6 digit codes status. |
| **Item types** | The types of items, their sizes and whether they can be exchanged. |
| **Backups** | The daily copies of the shop data, **Back up now**, and **Restore**. |

Settings open **locked**. Press **Edit settings**, change what you need, then **Save**.

**The owner cannot change another user's password from their profile.** The owner uses **Users**. Every user changes their own password in **My profile**.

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
3. Check the stock of fast items in **Inventory**.
4. Press **Sell → Held bills** and clear old bills.
5. Check the backup. The app makes one every morning by itself. Open **Shop settings → Backups** and look at **Last backup**. Press **Back up now** if you want a copy of right now.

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
| The password does not work | The owner sets a new one in **Shop settings → Users**. |
| "Choose your own password first" | The login still has the known first password. Set your own in the box on the screen. |
| "That backup file is not in the backup folder" | The copy was moved or deleted. Pick another file in **Shop settings → Backups**. |

**Data mistakes.** The owner cannot delete a bill. The person who runs the system (the super admin) can delete one bill, one stock, or all the test data in **Platform → Data control**. Call them before you ask for a delete. A delete cannot be undone, so make a backup first.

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
9. Sell one item to test the receipt. Then delete that test bill in **Platform → Data
   control**, so the real bills start at `A000001`.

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
