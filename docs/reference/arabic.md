# Arabic for shoppers

A shop can sell in English and Arabic. The owner turns it on (`shop.arabicEnabled`) and picks which language comes first (`shop.arabicFirst`). Both are off by default, and with them off nothing about a shop changes. The admin panel itself stays in English.

## Our own texts

Every text a shopper reads is in one file, `i18n/shopper-arabic.json`, with its Arabic beside its English. `i18n/shopper-arabic.csv` is the same list for a native speaker. Whether they are approved is a switch in Platform admin (see "Approval" below).

- In the code the English is the key: `t('Add to cart')`. `tn(n, 'one item', '{n} items')` for counts (Arabic has up to six forms), `msg('...')` for a text that is stored first and said later. `Home||address` tells two meanings of one English word apart; the part after `||` is never shown.
- After changing the file run `node tools/arabic-texts.js --write`. It writes `backend/src/common/arabic.generated.ts` and `storefront/lib/i18n/arabic.generated.ts`, each with only the texts that app uses.
- `node tools/arabic-texts.js --missing` lists texts without Arabic. A unit test in both apps fails when there is one, when a `{placeholder}` differs, or when a copy is out of date.
- `storefront/lib/i18n/untranslated.test.ts` fails when a text is written straight into a page instead of going through `t()`.
- `node tools/arabic-texts.js --from-csv FILE` takes a corrected csv back.
- Texts added since the list was last given to a reader are named under `new` in the json. They stand on top of the csv, marked NEW. Name new texts there; empty it after a review.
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
- Emails use the row's language (`languageFor`), never the request's, because a job has none. A shop that turned Arabic off writes English again, except about an order that was placed in Arabic (`orderLanguage`): its emails stay Arabic, while the addresses in them are English, because `/ar` is a 404 by then. A shop with `defaultLanguage = 'ar'` and Arabic off keeps what it had before: English labels laid out right to left.
- A campaign's footer follows the language the owner wrote the body in.
- Time slots ("10:00 AM - 11:00 AM") are names in the database. Only their look changes (`slotText`).

## Search

Arabic is searched with its usual spelling differences folded together (`src/translations/arabic-text.ts`): hamza forms, taa marbuta and haa, alif maqsura and yaa, tatweel, vowel marks, and a leading "ال". Scores of an English search are not touched.

## The shop front

- Addresses: Arabic pages are the same paths behind `/ar`. English addresses do not change. `proxy.ts` puts the language in the `[shop]` segment (`rosie~ar`), and only `lib/i18n/address.ts` knows that mark. For a shop with Arabic off, `/ar` is a 404.
- Only the home page moves a visitor: to the language they chose before (cookie `rq_lang`), else to the one the shop put first. A shared link opens as it was shared, and a crawler is never moved. Each page names the other in `hreflang`, and the sitemap lists both.
- `t()`, `tn()` and `rich()` come from `lib/i18n`. `lib/i18n/texts.test.ts` fails on a text without Arabic, on words written straight into a page, and on a client file that would send the Arabic to an English shopper. The texts, `arabic.css` and the fonts load only on an Arabic page.
- Right to left comes from logical classes (`ms-`, `start-`). An arrow that points somewhere gets the class `turns`. A price has its symbol left of the number in both languages. `arabic.css` takes letter spacing off and gives the letters room.
- The cart keeps names as they were when a product was added, and asks for them again (`/public/:shop/cart-names`) after a switch of language.
- Words a theme template came with are ours, so their Arabic is in the texts file too (`THEME_TEXTS`) and used until the owner writes their own.
- Payment pages: Tabby and Tamara are told the language, for a shop with Arabic on only. PayPal, Stripe and Nomod choose theirs themselves. The shopper comes back to the Arabic page.
- `e2e/tests/phone-pages.spec.ts` opens every shop page in Arabic at phone widths and reports English left on it. `PHONE_ROLES=arabic-atelier` (or `-market`, `-bloom`, `-heritage`, `-classic`) runs one look.

## The admin

- Settings > Arabic (`/settings/storefront/arabic`): the switches (owner only) and every text of the owner's with its English, what is missing, and what changed in English since. A store manager can write texts but not turn Arabic on. Download and Upload move all of it as one CSV; an empty cell never removes Arabic.
- The same Arabic is in the product, collection, page and option group forms (`useArabicEditor`, `ArabicSection`), saved by the form's own Save after the English. It shows only for a saved row in a shop with Arabic on.
- The products CSV has `Name (Arabic)` and `Description (Arabic)`. Blank leaves the Arabic alone.
- Theme builder: the language choice above the preview (with Arabic off: "Write Arabic texts" in the menu) shows the shop in Arabic and lists every text of the theme with its English (`lib/theme/arabic.ts`). It is part of the draft: undo, history and publish work as for the English. Colours, photos and layout are shared.

## Approval

No shop can turn Arabic (or the two-language invoice) on until a platform admin has turned on "Arabic shopper texts approved" in Platform admin > Settings (`platformswitch`, name `arabic_texts_approved`, no row = off, audited). One shop can be let in early with the feature `arabic_early_access` on its page in Platform admin. The server checks it (`ArabicAccessService`), and only for off to on: a shop that already sells in Arabic keeps it if the approval is taken back. Meanwhile the owner sees the locked switch with its reason and can write every text in Settings > Arabic.

## Invoice title

An invoice issued while the shop has a TRN is titled "Tax Invoice" (`taxInvoice` in the frozen snapshot). Without that mark, so on every invoice issued before, it stays "Invoice". Credit notes keep their title. We do not claim that the document meets the tax rules.

Tests: `arabic.e2e-spec.ts`, `arabic-text.spec.ts`, `shopper-text.spec.ts`, `theme-arabic.spec.ts`, `invoice-html.spec.ts`.
