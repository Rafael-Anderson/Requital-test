-- Restaurant side of the point of sale: rooms and tables, choices on a product (set menus
-- and extras), courses, service charge. Nothing changes for a shop until it chooses the
-- restaurant mode.
CREATE TABLE `posfloor` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `name` VARCHAR(40) NOT NULL,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `removedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `posfloor_shopId_outletId_idx` (`shopId`, `outletId`),
  CONSTRAINT `posfloor_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posfloor_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Places are cells of a plan 12 wide, so one plan fits a phone and a big screen.
CREATE TABLE `postable` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `floorId` INT NOT NULL,
  `name` VARCHAR(12) NOT NULL,
  `seats` INT NOT NULL DEFAULT 4,
  `shape` VARCHAR(10) NOT NULL DEFAULT 'square',
  `x` INT NOT NULL,
  `y` INT NOT NULL,
  `w` INT NOT NULL,
  `h` INT NOT NULL,
  `removedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `postable_shopId_outletId_idx` (`shopId`, `outletId`),
  INDEX `postable_floorId_idx` (`floorId`),
  CONSTRAINT `postable_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `postable_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `postable_floorId_fkey` FOREIGN KEY (`floorId`) REFERENCES `posfloor` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Joined tables share one bill; a split table has more than one.
CREATE TABLE `postabtable` (
  `tabId` INT NOT NULL,
  `tableId` INT NOT NULL,
  PRIMARY KEY (`tabId`, `tableId`),
  INDEX `postabtable_tableId_idx` (`tableId`),
  CONSTRAINT `postabtable_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `postabtable_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `postable` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `postab`
  -- Eaten at a table: the service charge counts for these only.
  ADD COLUMN `atTable` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `guests` INT NULL,
  ADD COLUMN `serviceOff` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `splitFromId` INT NULL;

ALTER TABLE `postabline`
  -- 1 starters, 2 mains, 3 desserts. NULL: right away.
  ADD COLUMN `course` INT NULL,
  -- Chosen with another line (a set menu, an extra): it follows that line.
  ADD COLUMN `parentId` INT NULL,
  ADD COLUMN `perParent` INT NULL,
  ADD INDEX `postabline_parentId_idx` (`parentId`);

ALTER TABLE `possetting`
  ADD COLUMN `serviceChargePercent` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN `waiterPayments` TINYINT(1) NOT NULL DEFAULT 0;

-- A question the till asks when a product is added: "Choose a main", "Extras".
CREATE TABLE `poschoicegroup` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `minPick` INT NOT NULL DEFAULT 0,
  `maxPick` INT NOT NULL DEFAULT 1,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `poschoicegroup_shopId_idx` (`shopId`),
  CONSTRAINT `poschoicegroup_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- An answer: a product of the shop (its stock counts), or only a name ("Well done").
CREATE TABLE `poschoice` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `groupId` INT NOT NULL,
  `productId` INT NULL,
  `variantId` INT NULL,
  `name` VARCHAR(80) NULL,
  `extraPrice` DECIMAL(20, 6) NOT NULL DEFAULT 0,
  `sortOrder` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  INDEX `poschoice_groupId_idx` (`groupId`),
  INDEX `poschoice_productId_idx` (`productId`),
  INDEX `poschoice_variantId_idx` (`variantId`),
  CONSTRAINT `poschoice_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `poschoicegroup` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `poschoice_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `product` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `poschoice_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `productvariant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `poschoiceproduct` (
  `groupId` INT NOT NULL,
  `productId` INT NOT NULL,
  PRIMARY KEY (`groupId`, `productId`),
  INDEX `poschoiceproduct_productId_idx` (`productId`),
  CONSTRAINT `poschoiceproduct_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `poschoicegroup` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `poschoiceproduct_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `product` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
