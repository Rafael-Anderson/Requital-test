# Arabic for shoppers

A shop can sell in English and Arabic. The owner turns it on (`shop.arabicEnabled`) and picks which language comes first (`shop.arabicFirst`). Both are off by default, and with them off nothing about a shop changes. The admin panel itself stays in English.

## Our own texts

Every text a shopper reads is in one file, `i18n/shopper-arabic.json`, with its Arabic beside its English. `i18n/shopper-arabic.csv` is the same list for a native speaker. `"reviewed": false` says that nobody has approved it yet, and the admin shows that next to the switch.

- In the code the English is the key: `t('Add to cart')`. `tn(n, 'one item', '{n} items')` for counts (Arabic has up to six forms), `msg('...')` for a text that is stored first and said later. `Home||address` tells two meanings of one English word apart; the part after `||` is never shown.
- After changing the file run `node tools/arabic-texts.js --write`. It writes `backend/src/common/arabic.generated.ts` and `storefront/lib/i18n/arabic.generated.ts`, each with only the texts that app uses.
- `node tools/arabic-texts.js --missing` lists texts without Arabic. A unit test in both apps fails when there is one, when a `{placeholder}` differs, or when a copy is out of date.
- `node tools/arabic-texts.js --from-csv FILE` takes a corrected csv back.
- A value put into an Arabic text is wrapped in Unicode isolates, so a price, a phone number or an English name keeps its own order. Digits are always 0 to 9.

## The owner's texts

Two tables, because the texts are of two kinds:

- `contenttranslation`: a field of one row (a product's name, a collection's description, a page). Keyed by shop, type, id and field.
- `shopphrase`: a short text used in many places (option values, menu labels, delivery areas, special days). Keyed by shop and a hash of the English, so "Large" is written once.

Each keeps a hash of the English it was written for. When the English changes the Arabic stays live and is listed as "English changed since". A text without Arabic shows the English, never a blank. `src/translations/translation-fields.ts` and `translation-groups.ts` say what can be translated.

Theme texts are not in a table. They live in the theme, in an `ar` map beside the English (`src/themes/theme-arabic.ts`), so they are saved, published and rolled back with it. A visitor reading English is never sent them.

An order keeps the English name a product had when it was bought. The Arabic name is used for it only while the product's English name is still the same.

## Which language

- The storefront adds `lang=ar` to its API calls. `RequestLanguageMiddleware` takes it off the address before any DTO sees it; `requestLanguage()` reads it.
- `order.language` is stored when the order is placed, and `customer`, `abandonedcart` and `notifysubscription` keep theirs. NULL means unknown.
- Emails use the row's language (`languageFor`), never the request's, because a job has none. A shop that turned Arabic off writes English again. A shop with `defaultLanguage = 'ar'` and Arabic off keeps what it had before: English labels laid out right to left.
- A campaign's footer follows the language the owner wrote the body in.
- Time slots ("10:00 AM - 11:00 AM") are names in the database. Only their look changes (`slotText`).

## Search

Arabic is searched with its usual spelling differences folded together (`src/translations/arabic-text.ts`): hamza forms, taa marbuta and haa, alif maqsura and yaa, tatweel, vowel marks, and a leading "ال". Scores of an English search are not touched.

Tests: `arabic.e2e-spec.ts`, `arabic-text.spec.ts`, `shopper-text.spec.ts`, `theme-arabic.spec.ts`, `invoice-html.spec.ts`.
