-- Opening and closing the till: who opened it, with how much, and what was counted.
CREATE TABLE `postill` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `postill_outletId_name_key` (`outletId`, `name`),
  INDEX `postill_shopId_idx` (`shopId`),
  CONSTRAINT `postill_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `postill_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `posshift` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `tillId` INT NOT NULL,
  -- The till while it is open, NULL once closed: one open shift per till.
  `openTillId` INT NULL,
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `openingCash` DECIMAL(20, 3) NOT NULL,
  `openedByUserId` INT NULL,
  `openedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `closedByUserId` INT NULL,
  `closedAt` DATETIME(3) NULL,
  `closeNote` VARCHAR(255) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `posshift_openTillId_key` (`openTillId`),
  UNIQUE INDEX `posshift_shopId_clientKey_key` (`shopId`, `clientKey`),
  INDEX `posshift_shopId_outletId_openedAt_idx` (`shopId`, `outletId`, `openedAt`),
  INDEX `posshift_tillId_idx` (`tillId`),
  CONSTRAINT `posshift_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posshift_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posshift_tillId_fkey` FOREIGN KEY (`tillId`) REFERENCES `postill` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- What was counted when the till was closed. `counted` NULL: nobody counted it.
CREATE TABLE `posshiftcount` (
  `shiftId` INT NOT NULL,
  `method` VARCHAR(20) NOT NULL,
  `expected` DECIMAL(20, 3) NOT NULL,
  `counted` DECIMAL(20, 3) NULL,
  PRIMARY KEY (`shiftId`, `method`),
  CONSTRAINT `posshiftcount_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `posshift` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Cash put in or taken out that is not a sale.
CREATE TABLE `poscashmove` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `shiftId` INT NOT NULL,
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- in | out
  `direction` VARCHAR(3) NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `reason` VARCHAR(255) NOT NULL,
  `userId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `poscashmove_shopId_clientKey_key` (`shopId`, `clientKey`),
  INDEX `poscashmove_shiftId_idx` (`shiftId`),
  CONSTRAINT `poscashmove_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `poscashmove_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `posshift` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- NULL: taken before tills were opened and closed.
ALTER TABLE `pospayment`
  ADD COLUMN `shiftId` INT NULL,
  ADD INDEX `pospayment_shiftId_idx` (`shiftId`),
  ADD CONSTRAINT `pospayment_shiftId_fkey` FOREIGN KEY (`shiftId`) REFERENCES `posshift` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
