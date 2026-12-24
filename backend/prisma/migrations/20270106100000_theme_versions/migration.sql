-- Every time a theme is published, a copy of what went live is kept here, so the shop
-- can look back and bring an earlier version back into its draft. The newest 20 per
-- theme are kept (ThemesService.publish).
CREATE TABLE `themeversion` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `shopId` INTEGER NOT NULL,
  `themeId` INTEGER NOT NULL,
  `config` JSON NOT NULL,
  `publishedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `publishedBy` INTEGER NULL,
  PRIMARY KEY (`id`),
  INDEX `themeversion_shop_theme_idx` (`shopId`, `themeId`, `id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Goes up by one on every saved draft, so two open editors cannot silently
-- overwrite each other.
ALTER TABLE `theme` ADD COLUMN `revision` INTEGER NOT NULL DEFAULT 0;
