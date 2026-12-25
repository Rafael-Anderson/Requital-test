-- Delivery limits. No rows = no limits, which is how every shop starts.
-- NULL in a column = "not set here": a branch falls back to the whole shop, a
-- special date to the ordinary setting. 0 in a number = "no limit", set on purpose.
CREATE TABLE `fulfilmentlimit` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  -- NULL = the whole shop (every branch counts its own orders).
  `outletId` INT NULL,
  `orderType` VARCHAR(16) NOT NULL,
  `maxPerSlot` INT NULL,
  `maxPerDay` INT NULL,
  `leadMinutes` INT NULL,
  `minOrderAmount` DECIMAL(65, 30) NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `fulfilmentlimit_scope_key` (`shopId`, (IFNULL(`outletId`, 0)), `orderType`),
  KEY `fulfilmentlimit_outletId_idx` (`outletId`),
  CONSTRAINT `fulfilmentlimit_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fulfilmentlimit_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One date with its own rules: a holiday, Valentine's Day, short hours.
CREATE TABLE `fulfilmentday` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NULL,
  `orderType` VARCHAR(16) NOT NULL,
  -- A calendar day where the shop is, "YYYY-MM-DD": never converted between zones.
  `day` CHAR(10) CHARACTER SET ascii NOT NULL,
  `name` VARCHAR(80) NULL,
  `closed` TINYINT(1) NULL,
  `openTime` CHAR(5) CHARACTER SET ascii NULL,
  `closeTime` CHAR(5) CHARACTER SET ascii NULL,
  `slotMinutes` INT NULL,
  `maxPerSlot` INT NULL,
  `maxPerDay` INT NULL,
  -- The last moment to order for this day, shop wall clock: "YYYY-MM-DDTHH:MM".
  `orderBy` CHAR(16) CHARACTER SET ascii NULL,
  `minOrderAmount` DECIMAL(65, 30) NULL,
  -- 'fixed' replaces the delivery fee, 'extra' is added to it.
  `feeMode` VARCHAR(8) NULL,
  `feeAmount` DECIMAL(65, 30) NULL,
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `fulfilmentday_scope_key` (`shopId`, `day`, (IFNULL(`outletId`, 0)), `orderType`),
  KEY `fulfilmentday_outletId_idx` (`outletId`),
  CONSTRAINT `fulfilmentday_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fulfilmentday_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Whoever takes a place on a day locks this row first, so two shoppers cannot both
-- take the last one. It holds no count: places are counted from the orders.
CREATE TABLE `fulfilmentdaylock` (
  `outletId` INT NOT NULL,
  `orderType` VARCHAR(16) NOT NULL,
  `day` CHAR(10) CHARACTER SET ascii NOT NULL,
  PRIMARY KEY (`outletId`, `orderType`, `day`),
  CONSTRAINT `fulfilmentdaylock_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `order`
  -- Accepted although its day or slot was full: 'paid_late', 'payment_link', 'staff'.
  ADD COLUMN `overLimit` VARCHAR(16) NULL,
  ADD INDEX `order_outletId_deliveryDate_idx` (`outletId`, `deliveryDate`);

-- The longer notice this one product needs. NULL = the shop's own.
ALTER TABLE `product` ADD COLUMN `leadMinutes` INT NULL;
