-- Arabic for shoppers. Every switch starts off, so no shop changes until its owner
-- turns Arabic on. NULL language = not recorded (an order from before this, or one
-- taken by staff), never "English".
ALTER TABLE `shop`
  ADD COLUMN `arabicEnabled` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `arabicFirst` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `invoiceBilingual` TINYINT(1) NOT NULL DEFAULT 0;

ALTER TABLE `order` ADD COLUMN `language` CHAR(2) NULL;
ALTER TABLE `customer` ADD COLUMN `language` CHAR(2) NULL;
ALTER TABLE `abandonedcart` ADD COLUMN `language` CHAR(2) NULL;
ALTER TABLE `notifysubscription` ADD COLUMN `language` CHAR(2) NULL;

-- The owner's Arabic for a product, collection, policy page or product group.
-- `sourceHash` is the English it was written for, so a later change of the English
-- can be shown to the owner.
CREATE TABLE `contenttranslation` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `entityType` VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `entityId` INT NOT NULL,
  `field` VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `value` TEXT NOT NULL,
  `sourceHash` CHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `contenttranslation_entity_field_key` (`shopId`, `entityType`, `entityId`, `field`),
  CONSTRAINT `contenttranslation_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- The owner's Arabic for a short text used in many places ("Size", "Red", a menu
-- label, a delivery area). Kept by its English, because options and menu lines are
-- written again with new ids on every save.
CREATE TABLE `shopphrase` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `sourceHash` CHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `source` TEXT NOT NULL,
  `value` TEXT NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `shopphrase_shopId_sourceHash_key` (`shopId`, `sourceHash`),
  CONSTRAINT `shopphrase_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
