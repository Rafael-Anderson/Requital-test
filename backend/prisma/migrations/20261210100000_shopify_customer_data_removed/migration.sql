-- Shopify privacy deletions (customers/redact, shop/redact) keep the imported
-- order (amounts, lines, dates, statuses, the Shopify order number) and remove
-- the personal data on it. This records WHEN that happened so the admin order
-- view can say "Customer data removed (Shopify privacy request)" and a later
-- orders/updated event never writes personal data back.
-- NULL = not removed (every existing row; nothing is backfilled).
-- Additive: one nullable column.
ALTER TABLE `shopifyorderinfo` ADD COLUMN `customerDataRemovedAt` DATETIME(3) NULL;
