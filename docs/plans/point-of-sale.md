# Point of sale

A screen to sell in the shop. Off for every shop: the platform turns on the `point_of_sale` feature, one shop at a time. Two modes, chosen by the shop: **Counter** (no tables, for flower and gift shops) and **Restaurant** (tables and a kitchen).

Status is at the end of this file.

## The one idea

While staff are still adding things, it is a **bill**. When it is paid in full, the bill becomes **one normal order** with the source "Point of sale". There is no second copy of products, prices, tax, discounts, stock, recipes, customers, branches, staff or reports.

| Bill (new) | Order (existing) |
|---|---|
| open, on hold, on a table | does not exist yet |
| the last payment is recorded | created once, already delivered and paid |
| never counted in sales | counted like any other sale, returned with the normal return |

Stock leaves when the bill is paid. If the shelf says zero but the item is in the cashier's hand, the till warns and staff may sell anyway. That choice is in the activity log.

## Prices and money

- The till sends products and quantities, never a price. The server prices each line when it is added, with the same function as every other order.
- The first payment locks the bill: lines, discount, tax and total are saved with it. The order is made from that saved copy, so it always equals what was paid.
- Every payment has its own key from the till. Sending it twice records it once. The order carries the bill's id under a unique key, so one bill can never make two orders.
- Amounts are in the shop's own currency and are never added across currencies.
- Cash can be rounded to the smallest coin the shop uses (`possetting.cashRounding`, off by default). Only the coins change: `pospayment.amount` settles the bill, `roundingAmount` is the difference, so cash in the drawer is the sum of the two. The bill, its tax and every other way to pay stay exact. Cash given back is rounded the same way.

## Two people on one bill

The till never sends "the bill now looks like this". It sends small steps: "add this", "one more of that", each with its own key. The server applies each step once, in order, under a lock on the bill. Two waiters adding at the same moment both get their items, and a step sent twice counts once.

## When the internet drops

In plain words:

- The till shows a clear "No internet" bar. Everything already typed stays on the screen and is kept on the device. Opening the page anew needs internet once; what was typed is still there then.
- **You can go on** choosing products, changing quantities, writing notes and holding orders. They are sent by themselves when the internet is back.
- **You cannot** take a payment, refund, send to the kitchen or close the till. The price, stock, discount and order number come from the server. Taking money without it could mean a wrong price, a sale recorded twice, or a till that does not add up.
- If a customer cannot wait: write the sale on paper, and enter it when the internet is back.

Selling fully offline is possible later, but it needs a program on the tablet, prices kept on the device, and rules for what happens when two tills sell the last item.

## Who can do what

| | Sell | Discount | Refund | Till report | Floor plan, settings |
|---|---|---|---|---|---|
| Owner, admin, manager | yes | any | yes | all | yes |
| Branch manager, order manager | yes | any | yes | own branch (order manager: all) | no |
| Cashier | yes | up to the limit the owner sets (0 until then) | only if the owner allows it | own shift | no |
| Waiter (stage 3) | takes orders; payments only if the owner allows it | no | no | no | no |
| Kitchen (stage 4) | sees only the kitchen screen | | | | |

Every payment, removed payment, discount, refund, cash movement, removed item and cancelled bill is in the activity log.

## Stages

1. **The till.** Product tiles, search, categories, barcode, options, notes, customer, discount, hold and reopen, cash with change, card, split payment, receipt, refund.
2. **Opening and closing.** Tills per branch, opening cash, cash in and out with a reason, counting, difference per payment method, day report.
3. **Restaurant.** Floor plan, tables, move and join, courses, set menus and extras, split the bill, service charge.
4. **Kitchen and bar.** Screens per station, new items ring, ready, changes and cancellations, waiting time, orders from delivery apps if wanted.
5. **Guests.** QR code per table, table booking on the website, kiosk. English and Arabic.
6. **Price lists**, such as VIP.

## Card machines

The first version is "paid on the shop's own card machine": staff take the payment on the machine and record it, with the slip number if they like. Requital does not talk to the machine.

Machines and banks used in the UAE that could be connected later. "Public" means we found public documents for programmers.

| Company | What its own pages say | Public | Next step |
|---|---|---|---|
| Network International (N-Genius) | Tills can connect to its machines through a cloud connection or a cable ([source](https://www.network.ae/en/merchant-solutions/in-person-payments/integrated-payments)) | no | ask their integration team |
| Mashreq (NEOPAY) | A "Retail Integration Solution" that puts the payment inside the till software ([source](https://www.mashreq.com/en/uae/neobiz/banking-solution/daily-banking-solutions/merchant-solutions/retail-integration-solution/)) | no | ask through a Mashreq account |
| Magnati, Geidea | Both sell machines in the UAE; Geidea works with Magnati there ([source](https://zawya.com/en/press-release/companies-news/leading-saudi-fintech-geidea-announces-strategic-expansion-into-uae-with-magnati-partnership-p9dlt8j6)). We found no till documents | no | ask both |
| Adyen | Public Terminal API ([source](https://docs.adyen.com/point-of-sale/design-your-integration/terminal-api/)); its pages list the UAE ([source](https://docs.adyen.com/point-of-sale/what-we-support/supported-languages)) | yes | confirm UAE terms for small shops |
| Tabby | Pay later at the counter with a QR code on the screen ([source](https://docs.tabby.ai/offline-payment-methods/pos-integration)) | yes | easiest first step: Requital already works with Tabby |
| Nomod | Tap to Pay inside its own app ([source](https://nomod.com/docs/payment-methods/tap-to-pay)); no way found to start it from another till | no | ask Nomod |
| Stripe Terminal | We did not find the UAE in its list of countries ([source](https://docs.stripe.com/terminal/payments/regional)) | yes | check again later |

Suggested order: Tabby at the counter, then Network International, because it is a big UAE provider that says tills can connect.

## Printing

Receipts and kitchen tickets print from the browser on 80 mm paper, with any printer the device knows. The browser shows its print window each time. Desktop Chrome can skip that window when it is started in kiosk printing mode.

Printing straight to the printer, and opening the cash drawer by itself, would need:

- a network receipt printer with its own web connection, for example an Epson TM model with ePOS ([source](https://download4.epson.biz/sec_pubs/pos/reference_en/epos_js/index.html)), on the same Wi-Fi as the tablet;
- a certificate on the printer, because a secure page may not talk to an insecure one, or a small helper (our phone app, or a box in the shop);
- a printer setup page per branch, and a test on the real printer.

## What an accountant must confirm

We do not claim that any tax or receipt rule is met.

- whether the 80 mm receipt is enough as a tax document, what it must be called and what it must show;
- how a service charge is taxed, and whether the shop may add one;
- whether cash totals may be rounded, and how to book the difference (the owner can switch it on; it is off by default);
- the paper a customer must get for a refund;
- how long receipts and closing reports must be kept;
- set menus that mix items with different tax;
- what e-invoicing will ask of tills.

## Status

- Stage 1: done. Not in it: cash rounding, printing without the browser window.
- Stage 2: done. A till is opened before the first payment, cash in and out needs a reason, closing compares expected with counted per way of paying, and there is a day report. Not in it: opening the cash drawer by itself (needs direct printing).
- Stage 3: done. Restaurant mode: a floor plan per branch, seat, move and join tables, courses, set menus and extras with their own stock, split by item, by person or by amount, a service charge that is off until the owner sets it, and a waiter role. Not in it: reservations on the plan (stage 5), service charge per person or by table, courses with other names.
- Stage 4: done. Screens for the kitchen and the bar, each with its own categories; new items ring; ready items are told to the till; changes and cancellations stay marked until the cook has seen them; time waiting in amber and red; tickets on 80 mm paper; a kitchen role. Not in it: a push to a locked phone, printing without the browser window, making times per product.
- Stage 5: done. A QR code per table (menu only, order after staff say yes, or straight to the kitchen), calling a waiter, asking for the bill, a kiosk with order numbers, and table booking on the shop's website. All in English and Arabic, all off until the owner switches them on. Not in it: paying from the phone or at the kiosk, booking emails or SMS, a deposit for a booking, a waiting list.
- Stage 6: done. Special price lists with a percent, own prices per product or option, and customers who always get them. Not in it: lists on the website, lists that work on some days or hours only, a report per list.

- Real use, after stage 6: done.
  - Practice mode on the real screens with the shop's own products, and a sample restaurant or counter. It is a hidden shop, so nothing reaches real stock, reports, numbers, customers, the kitchen or the cash. An owner or manager sets it up and clears it. Not in it: guests' QR orders and the kiosk.
  - Gift cards and store credit pay at the till, one of each per bill.
  - A busy evening is a test (`backend/test/pos-busy-evening.e2e-spec.ts`): 30 tables, 6 waiters, 2 tills, kitchen, bar, QR orders and bookings, with one till and one waiter offline in the middle.
  - Speed with 1,500 products, 24 open tables and a processor slowed 6 times: opening the till 1.0 s, adding an item 0.07 s, opening a table 0.26 s, taking a payment 0.18 s. The till saves its bills to the device a moment after the last tap, and product tiles use small copies of the photos.
  - One page guides for owner, cashier, waiter and kitchen at `/pos/guide` (`admin/lib/pos-guides.ts`, pictures in `admin/public/guides/`, taken from the sample restaurant).

### Tables, in plain words

- Seating, moving, joining and splitting need the internet, because the server holds the table while it decides. Ordering at an open table does not.
- One table has one bill until it is split. Two waiters who open the same table get the same bill.
- The service charge is its own line on the order, after the discount, with the shop's normal tax. A manager can take it off one bill, and that is in the activity log.
- What is chosen in a set menu is a line under it. It uses the stock and the tax of its own product, at the price of the choice.

### The kitchen, in plain words

- There are no screens until the owner adds one. Until then nothing at the till changes.
- An item goes to the first screen, in the owner's order, that has its category. Otherwise to the screen that takes "everything else". Otherwise nowhere.
- Items go to the kitchen when somebody presses "Send to the kitchen". What is paid before that is sent by itself.
- The first course that is sent starts at once. Later courses are shown but wait until the waiter calls them.
- Taking off an item the kitchen already has asks first, is shown on the screen until the cook presses "Seen", and is in the activity log.
- Without internet the screen says so, keeps the last orders and keeps what the cook marks. New orders do not arrive until it is back.
- Orders from delivery apps, or all online orders, show there only if the owner chooses that. Only accepted orders for today. Ready in the kitchen changes nothing in Orders or in the app.
- No prices and no phone numbers on the screen or on the kitchen ticket.

### Guests, in plain words

- The code on a table opens the menu for that table only. A new code can be made at any time; the old one stops at once.
- "Straight to the kitchen" works only at a table staff have opened. At an empty table staff still say yes first, so nobody can order from home with a photo of the code.
- The server checks every price again. If the menu changed while somebody was choosing, they are told and see the new menu.
- If the answer to an order gets lost, the phone sends the same order with the same key, and it counts once.
- Guests pay with the staff. A kiosk order gets a number, waits at the till under "Bills on hold", and the kitchen starts when it is paid.
- The kiosk goes back to its first page by itself and keeps nothing of the last guest.
- A booking takes the smallest free table that fits. Two people can never get the same table for the same time. Staff answer each booking unless the owner chooses "say yes by itself".
- A guest sees and cancels the booking on a private link. Staff answer with a WhatsApp message that is ready to send; nothing is sent by itself.
- Waiters do not see phone numbers. Names, numbers and notes of bookings are cleared after 90 days, and orders sent by guests are deleted after 90 days.

### Special price lists, in plain words

- A list is a percent off everything, own prices for some products, or both. The owner makes them under Settings, Point of sale. A shop has none until then.
- A customer can be on one list. Its prices come with them as soon as they are on the bill, and go when they are taken off.
- Staff can also choose a list by hand. Managers may choose any list, cashiers only the ones the owner allows, waiters none. A list chosen by hand stays when the customer changes. Every choice is in the activity log.
- Nobody pays more with a list than without it. A list does not add up with a sale: the lower price counts. Staff discounts and codes come after it, as on any bill.
- A list changes the price of products only. Extras chosen with a product, items typed by hand and the service charge stay as they are.
- An open bill follows the list if the owner changes it. From the first payment the bill is fixed.
- Only at the till. The website, the QR menu and the kiosk show the normal prices.
