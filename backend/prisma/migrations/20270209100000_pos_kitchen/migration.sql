-- Kitchen and bar screens for the point of sale. A shop without a station has no kitchen
-- screen and nothing changes for it.
CREATE TABLE `posstation` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `name` VARCHAR(40) NOT NULL,
  -- Gets every item that belongs to no other station. At most one per shop.
  `takesRest` TINYINT(1) NOT NULL DEFAULT 0,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `removedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `posstation_shopId_idx` (`shopId`),
  CONSTRAINT `posstation_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `posstationcollection` (
  `stationId` INT NOT NULL,
  `collectionId` INT NOT NULL,
  PRIMARY KEY (`stationId`, `collectionId`),
  INDEX `posstationcollection_collectionId_idx` (`collectionId`),
  CONSTRAINT `posstationcollection_stationId_fkey` FOREIGN KEY (`stationId`) REFERENCES `posstation` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posstationcollection_collectionId_fkey` FOREIGN KEY (`collectionId`) REFERENCES `collection` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- What was sent to the kitchen at one moment: from a bill, or one order from elsewhere.
CREATE TABLE `posticket` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `tabId` INT NULL,
  -- One ticket per order: two screens that look at the same moment make one.
  `orderId` INT NULL,
  `userId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `posticket_orderId_key` (`orderId`),
  INDEX `posticket_shopId_outletId_createdAt_idx` (`shopId`, `outletId`, `createdAt`),
  INDEX `posticket_tabId_idx` (`tabId`),
  CONSTRAINT `posticket_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posticket_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posticket_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posticket_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `posticketitem` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `ticketId` INT NOT NULL,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `stationId` INT NOT NULL,
  -- The bill line it was sent from. Lines of a split bill keep the first line's id.
  `lineRootId` INT NULL,
  `orderItemId` INT NULL,
  -- Chosen with another item of the same screen; `withName` when that one is elsewhere.
  `parentItemId` INT NULL,
  `withName` VARCHAR(191) NULL,
  `name` VARCHAR(191) NOT NULL,
  `variantLabel` VARCHAR(191) NULL,
  `note` VARCHAR(255) NULL,
  `course` INT NULL,
  `quantity` INT NOT NULL,
  `cancelled` INT NOT NULL DEFAULT 0,
  -- NULL: a later course that nobody has asked for yet.
  `calledAt` DATETIME(3) NULL,
  `readyAt` DATETIME(3) NULL,
  `readyByUserId` INT NULL,
  `servedAt` DATETIME(3) NULL,
  -- Changed or taken off after it was sent, until a cook has seen it.
  `noticeAt` DATETIME(3) NULL,
  -- 1 while a cook still has something to do with it.
  `open` TINYINT(1) NOT NULL DEFAULT 1,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `posticketitem_ticketId_idx` (`ticketId`),
  INDEX `posticketitem_shopId_outletId_open_idx` (`shopId`, `outletId`, `open`),
  INDEX `posticketitem_shopId_outletId_readyAt_idx` (`shopId`, `outletId`, `readyAt`),
  INDEX `posticketitem_lineRootId_idx` (`lineRootId`),
  CONSTRAINT `posticketitem_ticketId_fkey` FOREIGN KEY (`ticketId`) REFERENCES `posticket` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posticketitem_stationId_fkey` FOREIGN KEY (`stationId`) REFERENCES `posstation` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `postabline`
  ADD COLUMN `sentQuantity` INT NOT NULL DEFAULT 0,
  ADD COLUMN `rootId` INT NULL;

-- The highest course that was asked for.
ALTER TABLE `postab` ADD COLUMN `calledCourse` INT NOT NULL DEFAULT 0;

ALTER TABLE `possetting`
  -- Which orders from outside the till also show in the kitchen: none, apps, all.
  ADD COLUMN `kitchenOrders` VARCHAR(10) NOT NULL DEFAULT 'none',
  ADD COLUMN `kitchenLateMinutes` INT NOT NULL DEFAULT 15;
