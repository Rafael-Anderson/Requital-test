---
paths:
  - "backend/src/{products,collections,templates,brands,menu,metafields,merchant-feed,suppliers,scan}/**"
  - "backend/src/common/{slugify,sanitize-html,safe-fetch,xlsx-reader}*"
  - "admin/components/{Product,Variants,Attributes,Faqs}*"
  - "admin/lib/useProductForm.ts"
---
# Catalog

Background: `docs/reference/catalog.md`, `docs/reference/inventory-purchasing.md`.

- `collections/` is the category tree; `templates/` is marketing groupings. "Template" elsewhere can also mean a theme template.
- Automated collections are evaluated when read. Every membership reader goes through `CollectionRulesService`. Rule columns are literals in `collection-rules.ts`, values are bound, and NULL never matches.
- Product images are matched by URL on save. Never delete and recreate them: variants point at image ids.
- Deleting a product deletes its variants first (MySQL 1452 otherwise). A product with orders answers 409.
- A simple child list goes in the product DTO. One that regenerates variants gets its own endpoint (`PUT /products/:id/options`).
- `product.systemRole` marks hidden carrier products for custom lines: keep them out of lists, search, exports, collections and feeds.
- Metafields have no foreign key to their owner: resolve the owner by shop first, and clean up on delete. Public payloads carry only `visibleOnStorefront` values, flat as `metafields["namespace.key"]`.
- `publicProductSql` is the one visibility rule for every public read, the sitemap and the Google feed.
- Imports preview without writing, and confirm re-parses the file; the preview is never trusted. Unknown Salla and Zid columns are reported, not guessed. The importers do not set brand, `isNew` or a collection icon.
- Changing a handle on an Available product adds a 301, on the same connection. `slugifyText` is mirrored in admin.
- Renaming image files keeps the old files. A failed copy never fails the save.
- AI scan: the document is untrusted data, usage is reserved before the call, and any failure falls back to the basic scanner. See `docs/reference/scan-ai.md`.
