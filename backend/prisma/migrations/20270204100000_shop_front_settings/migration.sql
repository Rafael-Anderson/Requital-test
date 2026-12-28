-- Both start off, so no shop changes by itself.
-- "AI services may read the shop" (Settings > Search engines): 1 = asked to stay out.
ALTER TABLE `shopseosettings` ADD COLUMN `aiReadersBlocked` TINYINT(1) NOT NULL DEFAULT 0;
-- "Hide links to empty collections" (Online store > Menu).
ALTER TABLE `shop` ADD COLUMN `hideEmptyMenuLinks` TINYINT(1) NOT NULL DEFAULT 0;
