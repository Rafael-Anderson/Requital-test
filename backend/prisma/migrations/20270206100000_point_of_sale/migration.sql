-- Point of sale. Off for every shop: only the entitlement rows, no switch.
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'point_of_sale', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'point_of_sale'
);

CREATE TABLE `possetting` (
  `shopId` INT NOT NULL,
  `mode` VARCHAR(20) NOT NULL DEFAULT 'counter',
  -- 0: a cashier gives no discount until the owner says how much.
  `cashierMaxDiscountPercent` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  `cashierCustomItems` TINYINT(1) NOT NULL DEFAULT 0,
  `cashierRefunds` TINYINT(1) NOT NULL DEFAULT 0,
  `receiptFooter` VARCHAR(255) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`),
  CONSTRAINT `possetting_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- A bill staff are still working on. Paid in full, it becomes one normal order.
CREATE TABLE `postab` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  -- Made by the till, so a bill can be started without internet.
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- open | closing (paid, its order is being made) | paid | cancelled
  `status` VARCHAR(20) NOT NULL DEFAULT 'open',
  `label` VARCHAR(80) NULL,
  `customerId` INT NULL,
  `discountKind` VARCHAR(10) NULL,
  `discountValue` DECIMAL(20, 6) NULL,
  `discountCode` VARCHAR(191) NULL,
  `discountReason` VARCHAR(255) NULL,
  -- The most the person who gave it may give. A fixed amount cannot grow past it when
  -- items are taken off afterwards. NULL: no limit.
  `discountCapPercent` DECIMAL(5, 2) NULL,
  `currency` CHAR(3) NOT NULL,
  -- The bill as it stood at the first payment. The order is made from it.
  `billJson` JSON NULL,
  `version` INT NOT NULL DEFAULT 0,
  `createdByUserId` INT NULL,
  `closedByUserId` INT NULL,
  `closedAt` DATETIME(3) NULL,
  `cancelReason` VARCHAR(255) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `postab_shopId_clientKey_key` (`shopId`, `clientKey`),
  INDEX `postab_shopId_outletId_status_idx` (`shopId`, `outletId`, `status`),
  INDEX `postab_shopId_closedAt_idx` (`shopId`, `closedAt`),
  CONSTRAINT `postab_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `postab_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `postab_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `postabline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `tabId` INT NOT NULL,
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `productId` INT NOT NULL,
  `variantId` INT NULL,
  -- A hand-typed item has its own name; its product is the shop's carrier.
  `customName` VARCHAR(191) NULL,
  `name` VARCHAR(191) NOT NULL,
  `variantLabel` VARCHAR(191) NULL,
  `quantity` INT NOT NULL,
  -- What the server priced it at when it was added.
  `unitPrice` DECIMAL(20, 6) NOT NULL,
  `autoDiscountAmount` DECIMAL(20, 6) NULL,
  `autoCombinable` TINYINT(1) NULL,
  `taxClassId` INT NULL,
  `taxRate` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  `note` VARCHAR(255) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `removedAt` DATETIME(3) NULL,
  `removedByUserId` INT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `postabline_tabId_clientKey_key` (`tabId`, `clientKey`),
  INDEX `postabline_productId_idx` (`productId`),
  CONSTRAINT `postabline_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One row per step a till sent. The unique key is what makes a step count once.
CREATE TABLE `posstep` (
  `tabId` INT NOT NULL,
  `stepKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `userId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tabId`, `stepKey`),
  CONSTRAINT `posstep_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `pospayment` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `tabId` INT NOT NULL,
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- payment | refund
  `kind` VARCHAR(10) NOT NULL DEFAULT 'payment',
  `method` VARCHAR(20) NOT NULL,
  -- Always positive; `kind` says which way it went. NULL: a refund being made.
  `amount` DECIMAL(20, 3) NULL,
  `tendered` DECIMAL(20, 3) NULL,
  `changeGiven` DECIMAL(20, 3) NULL,
  `currency` CHAR(3) NOT NULL,
  `reference` VARCHAR(80) NULL,
  `returnId` INT NULL,
  `userId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `removedAt` DATETIME(3) NULL,
  `removedByUserId` INT NULL,
  `removedReason` VARCHAR(255) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `pospayment_shopId_clientKey_key` (`shopId`, `clientKey`),
  UNIQUE INDEX `pospayment_returnId_key` (`returnId`),
  INDEX `pospayment_tabId_idx` (`tabId`),
  INDEX `pospayment_shopId_outletId_createdAt_idx` (`shopId`, `outletId`, `createdAt`),
  CONSTRAINT `pospayment_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pospayment_returnId_fkey` FOREIGN KEY (`returnId`) REFERENCES `orderreturn` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One bill, one order.
ALTER TABLE `order` ADD COLUMN `posTabId` INT NULL;
CREATE UNIQUE INDEX `order_posTabId_key` ON `order` (`posTabId`);
