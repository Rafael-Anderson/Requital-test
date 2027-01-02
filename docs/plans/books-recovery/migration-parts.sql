CREATE TABLE `bookevent` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NOT NULL,
  `event` VARCHAR(60) NOT NULL,
  `happenedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  -- waiting | posted | nothing | problem
  `state` VARCHAR(10) NOT NULL DEFAULT 'waiting',
  `tries` INT NOT NULL DEFAULT 0,
  `nextTryAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `problem` VARCHAR(300) NULL,
  `doneAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
--
  CONSTRAINT `bookentry_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `bookevent` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookentry_reversesEntryId_fkey` FOREIGN KEY (`reversesEntryId`) REFERENCES `bookentry` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookentry_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookentry_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `entryId` INT NOT NULL,
  `accountId` INT NOT NULL,
  -- The entry's own day and source, here too so that a report reads one table.
  `day` DATE NOT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NULL,
--
CREATE TABLE `bookdoc` (
  `shopId` INT NOT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NOT NULL,
  `currency` CHAR(3) NOT NULL,
  -- One unit of `currency` in the currency of the books, fixed the first time.
  `rate` DECIMAL(20, 10) NOT NULL DEFAULT 1,
  -- What was already so before the books started. It is in the opening balances.
  `beforeJson` JSON NULL,
  PRIMARY KEY (`shopId`, `source`, `sourceId`),
  CONSTRAINT `bookdoc_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookrate` (
  `shopId` INT NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `day` DATE NOT NULL,
  `rate` DECIMAL(20, 10) NOT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`, `currency`, `day`),
  CONSTRAINT `bookrate_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookchoice` (
--
CREATE TABLE `bookstock` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `ingredientId` INT NOT NULL,
  `outletId` INT NULL,
  `eventId` INT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NOT NULL,
  -- The role of the account on the other side.
  `against` VARCHAR(20) NOT NULL,
  `quantity` INT NOT NULL,
  -- This many of them have no known cost. They are on the list "Needs a look" and are never
  -- counted as costing nothing.
  `unknown` INT NOT NULL DEFAULT 0,
  `value` DECIMAL(20, 3) NULL,
--
  INDEX `bookstock_item_idx` (`shopId`, `ingredientId`, `id`),
  INDEX `bookstock_source_idx` (`shopId`, `source`, `sourceId`),
  CONSTRAINT `bookstock_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bookstock_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `bookevent` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookstock_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `stockvalue` (
  `shopId` INT NOT NULL,
  `ingredientId` INT NOT NULL,
  -- On the shelf and in open orders, together.
  `quantity` INT NOT NULL DEFAULT 0,
  `unknown` INT NOT NULL DEFAULT 0,
  `value` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `averageCost` DECIMAL(20, 6) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`, `ingredientId`),
  CONSTRAINT `stockvalue_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `stockvalue_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookwork` (
  `shopId` INT NOT NULL,
  `lockedUntil` DATETIME(3) NULL,
  `lastMovementId` INT NOT NULL DEFAULT 0,
  `lastRunAt` DATETIME(3) NULL,
  `lastCheckDay` DATE NULL,
  PRIMARY KEY (`shopId`),
  CONSTRAINT `bookwork_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookcheck` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `day` DATE NOT NULL,
  `differences` INT NOT NULL,
  `resultJson` JSON NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bookcheck_shopId_day_key` (`shopId`, `day`),
  CONSTRAINT `bookcheck_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;