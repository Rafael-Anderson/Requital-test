# Gifts

Two switches on Settings > Selling > Gifts, both off by default: `shop.giftOptionsEnabled` (gift options and saved recipients) and `shop.occasionRemindersEnabled` (needs the first). While they are off, checkout and the account pages are as they were.

## At checkout

With gift options on, one choice replaces "Receiver is someone else": **Me**, or **Someone else, as a gift**. The second asks for the recipient's name and phone (required for delivery, optional for pickup), a card message, and two promises stored on the order: `giftHidePrices` (ticked at first) and `giftHideSender`.

| Who | Prices hidden | Sender hidden |
|---|---|---|
| Packing slip | It never shows item prices; the "cash to collect" block is left out | No "From" line. Any gift's slip leaves out the buyer's phone, email and note |
| Rider (app, driver link, run sheet) | Sees no price anyway | Is not sent the buyer's name or phone at all, sees "Surprise gift. Do not tell them who it is from" |
| Shop | Sees everything, plus a reminder of what to keep quiet about | Same |
| Buyer | Their email and order page show the prices, and ask them not to share the link | Same |
| Recipient | Gets no message from Requital | Same |

- **The recipient is not asked for money** (`giftPaymentProblem`). A gift for somebody else (always for a delivery; for a pickup, when a receiver is named) is paid online whenever the shop has an online payment method, whatever is hidden or not. A shop that is only paid at the door still takes gifts, but offers neither promise and checkout says that the person receiving it will be asked to pay. The server refuses anything else.
- **Orders made by staff** carry the same promises (`draftorder.isGift`, `giftHidePrices`, `giftHideSender`) and the same rule: cash at the door is refused (`cashProblem` says why), a payment link or "Mark as paid" is not. "Online" for staff means a working card payment link.
- The invoice is the buyer's document. The admin opens the packing slip first and says which paper goes in the parcel.
- The card message is printed as written, also if the buyer signs it.
- Marketplace orders carry no promises.
- The order card in the lists shows a "Gift" or "Surprise gift" tag (`GiftTag`).

`backend/src/common/order-gift.ts` holds the rules and the wording; `admin/lib/gift.ts` mirrors the wording.

## Saved recipients

`giftrecipient` and `giftoccasion` belong to a signed-in customer (50 people, 10 dates each). A date is a day and a month: no year of birth. "Order again" (`GET .../recipients/:id/last-order`) puts the last order in the cart at today's prices and leaves out what cannot be bought. The chosen person travels to checkout as an id in the browser tab's storage, never in a stored copy of their details.

## Reminders

`occasion-reminders.service.ts` runs hourly and sends between 9:00 and 20:00 shop time, 3, 7 or 14 days before, once per date per year (`remindedYear`, compare-and-swap). It sends only when both switches are on, the customer ticked the box (`giftreminderconsent` keeps when and in which words) and their email is confirmed. The email goes to the customer, never to the recipient. Its stop link (`/reminders/stop?token=`) changes nothing until the button is pressed; mail apps get a one-tap `List-Unsubscribe`. Asking for a reminder is not marketing consent and does not give any.

## Privacy

The recipient did not sign up. Their details are used to deliver and nothing else: no campaign, segment or pixel reads them. They are in the customer's export. Deleting or anonymising the customer deletes the saved people and clears names, phones, addresses and messages from finished orders and their invoice copies; an open order is cleared by the nightly sweep after it ends (`recipient-privacy.ts`).

Tests: `gift-options.e2e-spec.ts`, `GiftFields.test.tsx`, `account/recipients/page.test.tsx`.
