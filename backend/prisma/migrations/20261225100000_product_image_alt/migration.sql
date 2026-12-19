-- Alt text per product image. Additive: NULL = not set, and the storefront and
-- the feed then use the product name, exactly as before. No backfill.
ALTER TABLE `productimage` ADD COLUMN `alt` VARCHAR(255) NULL;
