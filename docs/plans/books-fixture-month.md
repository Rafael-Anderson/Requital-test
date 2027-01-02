# The fixture month of the books, worked out by hand

Written before the code that posts it was put back, from the rules in `docs/plans/buying-sales-books.md`. `backend/test/books-month.e2e-spec.ts` plays these events through the real routes and compares every account with the tables here.

**An expected number is never changed to make a test pass.** If one is wrong, it is worked out again from the rule, and the change and its reason go under "Numbers that were changed" at the end.

Above zero is debit, below zero is credit. Stage 4 adds the bank file, stage 5 the tax return, stage 6 the other reports; the accounts below stay as they are.

## The flower shop (AED, prices without tax, 5%, tax on delivery, cash rounded to 0.25)

The first day is the first of last month, so exactly one whole month is over when the events of today are posted.

| Item | Price | In stock at the start | Cost of one | Worth |
|---|---|---|---|---|
| Rose | 100.00 | 20 | 40.00 | 800 |
| Lily | 60.00 | 10 | 20.00 | 200 |
| Card | 20.70 | 50 | 8.00 | 400 |
| Ribbon | 10.00 | 5 | not known | listed, not counted |

**Start.** Typed: bank 10,000, tills 200, cash in the shop 300, tax to pay 500, put in by the owner 8,000, an old supplier is still owed 400. From the records: stock 1,400, one old delivered order of 105 nobody paid.

Have 10,000 + 200 + 300 + 1,400 + 105 = 12,005. Owe 500 + 400 = 900. The owner's part is 11,105: 8,000 put in, 3,105 earned before.

| # | What happens | What it moves |
|---|---|---|
| 1 | Start | bank 10,000, cash in tills 200, cash in the shop 300, stock 1,400, customers owe 105, tax to pay -500, suppliers -400, put in -8,000, opening -3,105 |
| 2 | Goods come in: 30 roses at 38, 20 lilies at 23 | stock 1,600, not billed yet -1,600. Roses: (800 + 1,140) / 50 = 38.80. Lilies: (200 + 460) / 30 = 22 |
| 3 | The bill says 39 for a rose | not billed yet 1,600, price difference 30, tax 81.50 (5% of 1,630), suppliers -1,711.50 |
| 4 | 1,000 of it paid by bank | suppliers 1,000, bank -1,000 |
| 5 | Credit note of the supplier, 46 + 2.30 | suppliers 48.30, other costs -46, tax -2.30 |
| 6 | Online order A: 2 roses and 10 delivery, paid by card. 210 + 10.50 | on the way 220.50, not delivered yet -220.50 |
| 7 | A delivered | not delivered yet 220.50, sales -200, delivery -10, tax -10.50; cost 77.60, stock -77.60 |
| 8 | Order B: 1 rose, delivered, not paid yet | customers owe 105, sales -100, tax -5; cost 38.80, stock -38.80 |
| 9 | The rider took the 105 | rider 105, customers owe -105 |
| 10 | The rider hands in 100 | cash in the shop 100, cash differences 5, rider -105 |
| 11 | Order C: 2 roses, 20 off, delivered, paid later by bank. 180 + 9 | customers owe 189, sales -200, discounts 20, tax -9; cost 77.60, stock -77.60. Then bank 189, customers owe -189 |
| 12 | Order D: 1 rose, paid by card, cancelled, paid back by hand | on the way 105 and back, not delivered yet -105 and back. Nothing is left, no sale, no return |
| 13 | Order E: 1 rose, paid by card, delivered, comes back, the card refund waits, then it is done | sale: on the way 105, sales -100, tax -5, cost 38.80. Return: returns 100, tax 5, **not delivered yet -105** (owed to the customer), cost -38.80. Done: not delivered yet 105, on the way -105 |
| 14 | Order F of Mona: 1 lily, paid by card, delivered, comes back as store credit | on the way 63, sales -60, tax -3. Then returns 60, tax 3, store credit -63. Cost 22 and back |
| 15 | Order G on the website: 1 card, paid by card. The website saves tax 1.03 and total 21.74 | on the way 21.74, tax -1.03, sales -20.71; cost 8, stock -8 |
| 15b | The same with a code for 5% off. 1.035 is saved as 1.03 by the website: 19.67 + 0.98 tax = 20.65 | on the way 20.65, sales -20.70, discounts 1.03, tax -0.98; cost 8, stock -8 |
| 16 | A gift card of 50 is sold online, paid by card | on the way 50, gift cards -50. No sale, no tax |
| 17 | The till opens with 200 | nothing, it is the 200 of the start |
| 18 | Till, cash: 1 rose | cash in tills 105, sales -100, tax -5; cost 38.80, stock -38.80 |
| 19 | Till, cash: 1 card. The till saves the same tax 1.03 and total 21.74; cash is rounded to 21.75 | cash in tills 21.75, cash differences -0.01, sales -20.71, tax -1.03; cost 8, stock -8 |
| 19b | Till, card machine: 1 card with 5% off by staff. Half a fils goes up at the till: 1.035 is 1.04 off, 19.66 + 0.98 tax = 20.64 | on the way 20.64, sales -20.70, discounts 1.04, tax -0.98; cost 8, stock -8 |
| 20 | Table: 2 roses and 1 lily, 273. Cash 100, card machine 173 | cash in tills 100, on the way 173, sales -260, tax -13; cost 77.60 + 22 = 99.60, stock -99.60 |
| 21 | Till: 1 rose with the gift card of 50 and 55 cash | gift cards 50, cash in tills 55, sales -100, tax -5; cost 38.80, stock -38.80 |
| 22 | It comes back: 50 to the card first, 55 cash | returns 100, tax 5, gift cards -50, cash in tills -55; cost -38.80, stock 38.80 |
| 23 | 30 store credit for Mona by hand | discounts 30, store credit -30 |
| 24 | Till: 1 rose with her 93 credit and 12 cash | store credit 93, cash in tills 12, sales -100, tax -5; cost 38.80, stock -38.80 |
| 25 | 20 out of the till for milk, and somebody says what it was | cash in tills -20, other costs 20 |
| 26 | 200 out of the till and brought to the bank | cash in tills -200, bank 200 |
| 27 | The till closes. Should be 200 + 105 + 21.75 + 100 + 55 - 55 + 12 - 20 - 200 = 218.75, counted 214.75 | cash in tills -4, cash differences 4 |
| 28 | 2 lilies thrown away | waste 44, stock -44 |
| 29 | 1 rose more on the shelf than in the list | stock 38.80, count differences -38.80 (average cost, not the 40 on the product) |
| 30 | 10 cards added by hand as received, at 8 | stock 80, not billed yet -80 |
| 31 | Delivery app order: 1 rose | delivery apps owe 105, sales -100, tax -5; cost 38.80, stock -38.80 |
| 32 | The app pays 79 and keeps 24.76 + 1.24 tax | bank 79, commission 24.76, tax 1.24, delivery apps owe -105 |
| 33 | The card company pays 194.75 and keeps 5 + 0.25 tax | bank 194.75, card fees 5, tax 0.25, on the way -200 |
| 34 | Fuel 105 by bank | fuel 100, tax 5, bank -105 |
| 35 | Staff pay 42 for paper with their own money, and get it back in cash | other costs 40, tax 2, staff -42. Then staff 42, cash in the shop -42 |
| 36 | Rent for 6 months paid on the first day, 6,000 | bank -6,000, paid ahead 6,000. One month over: rent 1,000, paid ahead -1,000 |
| 37 | A fridge today: 2,400 + 120 tax, 24 months | things you own 2,400, tax 120, bank -2,520. No whole month yet |
| 38 | A van bought 12 months before the start: 32,000, worth 2,000 after 60 months, 6,000 lost already | things you own 32,000, lost value -6,000, opening -26,000. One month over: 500 more lost |
| 39 | Loan of 5,000, first payment 450 + 50 interest | bank 5,000, loans -5,000. Then loans 450, interest 50, bank -500 |
| 40 | The owner takes 300 from the shop | taken out 300, cash in the shop -300 |
| 41 | Company order: 3 lilies, 189, delivered and invoiced, 100 paid by bank | customers owe 189, sales -180, tax -9; cost 66, stock -66. Then bank 100, customers owe -100 |
| 42 | Another company order of 1 rose, not delivered: deposit invoice of half, 52.50, paid | bank 52.50, not delivered yet -52.50 |
| 43 | Software, a bill of USD 100 at 3.67, paid at 3.68 | software 367, suppliers -367. Then suppliers 367, bank -368, exchange differences 1 |
| 44 | The 500 tax of before is paid | tax to pay 500, bank -500 |
| 45 | 1 ribbon sold by card: 10 + 0.50 | on the way 10.50, sales -10, tax -0.50. Its cost is not known: listed, not zero |
| 46 | Somebody says a ribbon costs 4 | the 5 at the start: stock 20, opening -20. The sold one: cost 4, stock -4 |
| 47 | The old order of 105 is paid in cash at the shop | cash in the shop 105, customers owe -105 |

### What every account must say

| Account | Sum | Must be |
|---|---|---|
| Cash in tills | 218.75 - 4 | 214.75 |
| Cash in the shop | 300 + 100 - 42 - 300 + 105 | 163.00 |
| Cash with riders | 105 - 105 | 0 |
| Bank | 10,000 - 1,000 + 189 + 200 + 79 + 194.75 - 105 - 6,000 - 2,520 + 4,500 + 100 + 52.50 - 368 - 500 | 4,822.25 |
| On the way | 220.50 + 63 + 21.74 + 20.65 + 50 + 20.64 + 173 + 10.50 - 200 | 380.03 |
| Delivery apps owe | 105 - 105 | 0 |
| Customers owe | 189 - 100 | 89.00 |
| Stock | 41 roses at 38.80 = 1,590.80; 24 lilies at 22 = 528; 56 cards at 8 = 448; 4 ribbons at 4 = 16 | 2,582.80 |
| Tax on what you buy | 81.50 - 2.30 + 1.24 + 0.25 + 5 + 2 + 120 | 207.69 |
| Paid ahead | 6,000 - 1,000 | 5,000.00 |
| Things you own | 32,000 + 2,400 | 34,400.00 |
| Lost value (asset) | -6,000 - 500 | -6,500.00 |
| Suppliers | -400 - 1,711.50 + 1,000 + 48.30 | -1,063.20 |
| Not billed yet | the 10 cards | -80.00 |
| Tax on what you sell | 10.50 + 5 + 9 + 1.03 + 0.98 + 5 + 1.03 + 0.98 + 13 + 5 + 5 + 9 + 0.50 (E, F and 21 went back) | -66.02 |
| Tax to pay | -500 + 500 | 0 |
| Paid, not delivered yet | the deposit | -52.50 |
| Gift cards | -50 + 50 - 50 | -50.00 |
| Store credit | -63 - 30 + 93 | 0 |
| Staff | -42 + 42 | 0 |
| Loans | -5,000 + 450 | -4,550.00 |
| Put in by the owner | | -8,000.00 |
| Taken out by the owner | | 300.00 |
| Opening balances | -3,105 - 26,000 - 20 | -29,125.00 |
| Sales | 200 + 100 + 200 + 100 + 60 + 20.71 + 20.70 + 100 + 20.71 + 20.70 + 260 + 100 + 100 + 100 + 180 + 10 | -1,592.82 |
| Delivery | | -10.00 |
| Discounts | 20 + 1.03 + 1.04 + 30 | 52.07 |
| Returns | 100 + 60 + 100 | 260.00 |
| Cost of what you sold | 77.60 + 38.80 + 77.60 + 8 + 8 + 38.80 + 8 + 8 + 99.60 + 38.80 + 38.80 + 66 + 4 | 512.00 |
| Waste | | 44.00 |
| Count differences | | -38.80 |
| Supplier price differences | | 30.00 |
| Card fees | | 5.00 |
| Commission | | 24.76 |
| Fuel | | 100.00 |
| Rent | | 1,000.00 |
| Software | | 367.00 |
| Other costs | -46 + 20 + 40 | 14.00 |
| Lost value (cost) | | 500.00 |
| Interest | | 50.00 |
| Cash differences | 5 - 0.01 + 4 | 8.99 |
| Exchange differences | | 1.00 |

**Result.** Income 1,592.82 + 10 - 52.07 - 260 = 1,290.75. Costs 512 + 44 - 38.80 + 30 + 5 + 24.76 + 100 + 1,000 + 367 + 14 + 500 + 50 + 8.99 + 1 = 2,617.95. A loss of 1,327.20.

**Does it add up?** What the shop has: 214.75 + 163 + 4,822.25 + 380.03 + 89 + 2,582.80 + 207.69 + 5,000 + 34,400 - 6,500 = 41,359.52. What it owes: 1,063.20 + 80 + 66.02 + 52.50 + 50 + 4,550 = 5,861.72. The owner's part: 8,000 - 300 + 29,125 - 1,327.20 = 35,497.80. 5,861.72 + 35,497.80 = 41,359.52.

## A shop in Kuwait (KWD, three decimals, no tax)

Start: bank 500, 10 bouquets at 3.250 = 32.500, put in 532.500.

| # | What happens | What it moves |
|---|---|---|
| 1 | 2 bouquets at 7.125 and 1.500 delivery, paid by card, delivered | on the way 15.750, sales -14.250, delivery -1.500; cost 6.500 |
| 2 | 1 bouquet, 0.125 off, delivered, not paid | customers owe 7.000, sales -7.125, discounts 0.125; cost 3.250 |
| 3 | 3 come in at 3.333 | stock 9.999, not billed yet -9.999. (22.750 + 9.999) / 10 = 3.2749 |
| 4 | 1 bouquet, delivered, not paid | customers owe 7.125, sales -7.125; cost 3.275 (3.2749 rounded once) |
| 5 | The card company pays 15.500 and keeps 0.250 | bank 15.500, card fees 0.250, on the way -15.750 |
| 6 | Phone 1.005 by bank | phone 1.005, bank -1.005 |

Must be: bank 514.495, on the way 0, customers owe 14.125, stock 29.474, not billed yet -9.999, put in -532.500, sales -28.500, delivery -1.500, discounts 0.125, cost 13.025, card fees 0.250, phone 1.005. Have 558.094, owe 9.999, put in 532.500, result 15.595.

## A shop whose prices include the tax (AED, 5%)

Start: bank 1,000, 10 roses at 40 = 400, 10 lilies at 20 = 200, 5 cards at 4 = 20, put in 1,620.

| # | What happens | What it moves |
|---|---|---|
| 1 | 1 rose at 105 and 10.50 delivery, paid by card, delivered. Tax inside: 5 + 0.50 | on the way 115.50, sales -100, delivery -10, tax -5.50; cost 40 |
| 2 | 2 roses, 21 off, delivered, not paid. 189, tax inside 9. The discount without its tax is 20 | customers owe 189, sales -200, discounts 20, tax -9; cost 80 |
| 3 | Till, cash: 1 lily at 63 | cash in tills 63, sales -60, tax -3; cost 20 |
| 4 | Till, cash: 1 card at 10. Tax inside 10 x 5 / 105 = 0.476 | cash in tills 10, sales -9.52, tax -0.48; cost 4 |
| 5 | The lily comes back, cash | returns 60, tax 3, cash in tills -63; cost -20 |

Must be: bank 1,000, cash in tills 10, on the way 115.50, customers owe 189, stock 496, tax -14.98, put in -1,620, sales -369.52, delivery -10, discounts 20, returns 60, cost 124.

## Numbers that were changed

- **Event 19, tax -1.04 is -1.03 and sales -20.70 is -20.71.** The rule was read wrongly here. "Half a fils goes up at the till" is how the till takes a percentage off a bill. The tax of an order is saved the same way at the till and on the website. The books use what was saved, so 1.03.
- **Events 15b and 19b are new.** The change above left the month without an order of each rounding, which is what the two were for. The same 5% off the same card is 1.03 on the website and 1.04 at the till. Every sum these two touch was worked out again by hand.
