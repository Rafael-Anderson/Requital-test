-- Automatic redirect of old-website URLs (Search Console 404s after a move to
-- Requital). Additive: one shop column, default ON for every shop.
--
-- When ON and a storefront path with 2+ segments under no Requital route has
-- no redirect row, its LAST segment is tried as a slug: exactly one Available
-- product with that slug -> 301 /products/<slug>, else exactly one collection
-- -> 301 /collections/<slug>, else the normal 404. The merchant's own redirect
-- rows always win. Writer: PATCH /url-redirects/settings (shop admin).
ALTER TABLE `shop` ADD COLUMN `autoRedirectOldUrls` TINYINT(1) NOT NULL DEFAULT 1;
