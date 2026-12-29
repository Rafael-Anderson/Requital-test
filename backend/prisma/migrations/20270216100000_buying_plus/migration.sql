-- Buying (docs/plans/buying-sales-books.md, stage 1). Additive only. Off for every shop:
-- the feature "buying_plus" has no shop switched on, and every new column on a table that
-- was already there is NULL for a row the old screens wrote.

INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'buying_plus', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'buying_plus'
);

CREATE TABLE `buyingsetting` (
  `shopId` INT NOT NULL,
  -- Orders above this need somebody else's yes. NULL: no approval.
  `approvalLimit` DECIMAL(20, 3) NULL,
  `approvalCurrency` CHAR(3) NULL,
  -- How much more than ordered may be received, in percent. NULL: nothing more.
  `overReceivePercent` DECIMAL(5, 2) NULL,
  -- ordered | received: what a supplier may bill.
  `billPolicy` VARCHAR(10) NOT NULL DEFAULT 'received',
  -- A bill price this many percent away from the order still counts as the same.
  `priceTolerancePercent` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`),
  CONSTRAINT `buyingsetting_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `buyingcounter` (
  `shopId` INT NOT NULL,
  -- request | agreement | bill | payment
  `kind` VARCHAR(20) NOT NULL,
  `lastNumber` INT NOT NULL,
  PRIMARY KEY (`shopId`, `kind`),
  CONSTRAINT `buyingcounter_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierdetail` (
  `shopId` INT NOT NULL,
  -- What buying needs to know about a supplier. No row: not told yet.
  `supplierId` INT NOT NULL,
  `taxNumber` VARCHAR(30) NULL,
  `countryCode` CHAR(2) NULL,
  `address` VARCHAR(500) NULL,
  -- Days from the bill date. NULL: not agreed.
  `paymentDays` INT NULL,
  `bankName` VARCHAR(120) NULL,
  `accountName` VARCHAR(191) NULL,
  `iban` VARCHAR(40) NULL,
  `swift` VARCHAR(20) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`supplierId`),
  INDEX `supplierdetail_shopId_idx` (`shopId`),
  CONSTRAINT `supplierdetail_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierdetail_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `buyingunit` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `ingredientId` INT NOT NULL,
  `name` VARCHAR(40) NOT NULL,
  -- How many stock units are in one. Copied to every line that uses it.
  `factor` INT NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `buyingunit_ingredientId_name_key` (`ingredientId`, `name`),
  INDEX `buyingunit_shopId_idx` (`shopId`),
  CONSTRAINT `buyingunit_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `buyingunit_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `buyingitem` (
  `shopId` INT NOT NULL,
  `ingredientId` INT NOT NULL,
  -- NULL: the shop's own choice (buyingsetting.billPolicy).
  `billPolicy` VARCHAR(10) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`ingredientId`),
  INDEX `buyingitem_shopId_idx` (`shopId`),
  CONSTRAINT `buyingitem_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `buyingitem_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierprice` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  `ingredientId` INT NOT NULL,
  -- NULL unit: the price is for one stock unit.
  `unitName` VARCHAR(40) NULL,
  `unitFactor` INT NOT NULL DEFAULT 1,
  -- From this many units on.
  `minQuantity` INT NOT NULL DEFAULT 1,
  `price` DECIMAL(20, 4) NOT NULL,
  `discountPercent` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  `currency` CHAR(3) NOT NULL,
  `leadTimeDays` INT NULL,
  `validFrom` DATE NULL,
  `validTo` DATE NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `supplierprice_shopId_ingredientId_idx` (`shopId`, `ingredientId`),
  INDEX `supplierprice_supplierId_ingredientId_idx` (`supplierId`, `ingredientId`),
  CONSTRAINT `supplierprice_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierprice_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierprice_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `buyingnote` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NULL,
  `ingredientId` INT NULL,
  -- warn | block
  `kind` VARCHAR(10) NOT NULL,
  `text` VARCHAR(500) NOT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `buyingnote_shopId_idx` (`shopId`),
  CONSTRAINT `buyingnote_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `buyingnote_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `buyingnote_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `buyingnote_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `pricerequest` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  -- draft | sent | ordered | cancelled
  `status` VARCHAR(20) NOT NULL DEFAULT 'draft',
  `answerBy` DATE NULL,
  `note` TEXT NULL,
  `createdByUserId` INT NULL,
  `sentAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `pricerequest_shopId_number_key` (`shopId`, `number`),
  INDEX `pricerequest_shopId_status_idx` (`shopId`, `status`),
  CONSTRAINT `pricerequest_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequest_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `pricerequest_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `pricerequestline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `requestId` INT NOT NULL,
  `ingredientId` INT NULL,
  `description` VARCHAR(255) NOT NULL,
  `unitName` VARCHAR(40) NULL,
  `unitFactor` INT NOT NULL DEFAULT 1,
  `quantity` INT NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `pricerequestline_requestId_idx` (`requestId`),
  CONSTRAINT `pricerequestline_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequestline_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `pricerequest` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequestline_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `pricerequestsupplier` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `requestId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  -- asked | answered | declined | closed
  `status` VARCHAR(20) NOT NULL DEFAULT 'asked',
  `currency` CHAR(3) NULL,
  `leadTimeDays` INT NULL,
  `freight` DECIMAL(20, 3) NULL,
  `note` VARCHAR(500) NULL,
  -- email | print. NULL: not sent yet.
  `sentHow` VARCHAR(10) NULL,
  `sentAt` DATETIME(3) NULL,
  `answeredAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `pricerequestsupplier_requestId_supplierId_key` (`requestId`, `supplierId`),
  INDEX `pricerequestsupplier_supplierId_idx` (`supplierId`),
  CONSTRAINT `pricerequestsupplier_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequestsupplier_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `pricerequest` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequestsupplier_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `pricerequestquote` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `lineId` INT NOT NULL,
  `askedId` INT NOT NULL,
  `price` DECIMAL(20, 4) NOT NULL,
  `discountPercent` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `pricerequestquote_lineId_askedId_key` (`lineId`, `askedId`),
  INDEX `pricerequestquote_askedId_idx` (`askedId`),
  CONSTRAINT `pricerequestquote_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequestquote_lineId_fkey` FOREIGN KEY (`lineId`) REFERENCES `pricerequestline` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pricerequestquote_askedId_fkey` FOREIGN KEY (`askedId`) REFERENCES `pricerequestsupplier` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplieragreement` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  `title` VARCHAR(191) NULL,
  `currency` CHAR(3) NOT NULL,
  `startsOn` DATE NOT NULL,
  `endsOn` DATE NOT NULL,
  -- active | ended
  `status` VARCHAR(10) NOT NULL DEFAULT 'active',
  `note` TEXT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `supplieragreement_shopId_number_key` (`shopId`, `number`),
  INDEX `supplieragreement_supplierId_idx` (`supplierId`),
  CONSTRAINT `supplieragreement_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplieragreement_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplieragreement_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplieragreementline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `agreementId` INT NOT NULL,
  `ingredientId` INT NULL,
  `description` VARCHAR(255) NOT NULL,
  `unitName` VARCHAR(40) NULL,
  `unitFactor` INT NOT NULL DEFAULT 1,
  `quantity` INT NOT NULL,
  `price` DECIMAL(20, 4) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `supplieragreementline_agreementId_idx` (`agreementId`),
  INDEX `supplieragreementline_ingredientId_idx` (`ingredientId`),
  CONSTRAINT `supplieragreementline_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplieragreementline_agreementId_fkey` FOREIGN KEY (`agreementId`) REFERENCES `supplieragreement` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplieragreementline_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ordertemplate` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `note` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ordertemplate_shopId_name_key` (`shopId`, `name`),
  INDEX `ordertemplate_supplierId_idx` (`supplierId`),
  CONSTRAINT `ordertemplate_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ordertemplate_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `ordertemplateline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `templateId` INT NOT NULL,
  `ingredientId` INT NOT NULL,
  `unitName` VARCHAR(40) NULL,
  `unitFactor` INT NOT NULL DEFAULT 1,
  `quantity` INT NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `ordertemplateline_templateId_idx` (`templateId`),
  CONSTRAINT `ordertemplateline_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ordertemplateline_templateId_fkey` FOREIGN KEY (`templateId`) REFERENCES `ordertemplate` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ordertemplateline_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- NULL everywhere on an order made without the new buying.
ALTER TABLE `purchaseorder`
  ADD COLUMN `taxTotal` DECIMAL(20, 3) NULL,
  -- needed | approved | refused
  ADD COLUMN `approval` VARCHAR(10) NULL,
  ADD COLUMN `approvalAskedByUserId` INT NULL,
  ADD COLUMN `approvalByUserId` INT NULL,
  ADD COLUMN `approvalAt` DATETIME(3) NULL,
  ADD COLUMN `approvalNote` VARCHAR(500) NULL,
  ADD COLUMN `requestId` INT NULL,
  -- The rest of the order will not come.
  ADD COLUMN `closedShortAt` DATETIME(3) NULL,
  ADD COLUMN `closedShortNote` VARCHAR(500) NULL,
  ADD COLUMN `emailedAt` DATETIME(3) NULL,
  ADD CONSTRAINT `purchaseorder_approvalAskedByUserId_fkey` FOREIGN KEY (`approvalAskedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `purchaseorder_approvalByUserId_fkey` FOREIGN KEY (`approvalByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `purchaseorder_requestId_fkey` FOREIGN KEY (`requestId`) REFERENCES `pricerequest` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- quantityOrdered stays in whole stock units. `unitQuantity` of `unitName` at `unitPrice`
-- is what the supplier reads; the line total comes from these, not from the cost per stem.
ALTER TABLE `purchaseorderline`
  ADD COLUMN `unitName` VARCHAR(40) NULL,
  ADD COLUMN `unitFactor` INT NULL,
  ADD COLUMN `unitQuantity` INT NULL,
  ADD COLUMN `unitPrice` DECIMAL(20, 4) NULL,
  ADD COLUMN `discountPercent` DECIMAL(5, 2) NULL,
  ADD COLUMN `taxRate` DECIMAL(5, 2) NULL,
  ADD COLUMN `taxAmount` DECIMAL(20, 3) NULL,
  ADD COLUMN `billPolicy` VARCHAR(10) NULL,
  ADD COLUMN `agreementLineId` INT NULL,
  ADD CONSTRAINT `purchaseorderline_agreementLineId_fkey` FOREIGN KEY (`agreementLineId`) REFERENCES `supplieragreementline` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Goods sent back out of stock again are a receipt of their own with quantities below zero.
ALTER TABLE `purchaseorderreceipt`
  ADD COLUMN `reversesReceiptId` INT NULL,
  ADD CONSTRAINT `purchaseorderreceipt_reversesReceiptId_fkey` FOREIGN KEY (`reversesReceiptId`) REFERENCES `purchaseorderreceipt` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `purchaseorderreceiptline`
  ADD COLUMN `reversesLineId` INT NULL,
  -- How many of these were more than ordered.
  ADD COLUMN `overQuantity` INT NULL,
  ADD CONSTRAINT `purchaseorderreceiptline_reversesLineId_fkey` FOREIGN KEY (`reversesLineId`) REFERENCES `purchaseorderreceiptline` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- 1 is the first choice. NULL: not decided.
ALTER TABLE `supplieritem` ADD COLUMN `position` INT NULL;

CREATE TABLE `purchaseordercost` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `poId` INT NOT NULL,
  -- freight | customs | other
  `kind` VARCHAR(10) NOT NULL,
  `label` VARCHAR(120) NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  -- value | quantity
  `splitBy` VARCHAR(10) NOT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `voidedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  INDEX `purchaseordercost_poId_idx` (`poId`),
  CONSTRAINT `purchaseordercost_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `purchaseordercost_poId_fkey` FOREIGN KEY (`poId`) REFERENCES `purchaseorder` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `purchaseordercost_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchaseordercostshare` (
  `shopId` INT NOT NULL,
  `costId` INT NOT NULL,
  `poLineId` INT NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  PRIMARY KEY (`costId`, `poLineId`),
  INDEX `purchaseordercostshare_poLineId_idx` (`poLineId`),
  CONSTRAINT `purchaseordercostshare_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `purchaseordercostshare_costId_fkey` FOREIGN KEY (`costId`) REFERENCES `purchaseordercost` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `purchaseordercostshare_poLineId_fkey` FOREIGN KEY (`poLineId`) REFERENCES `purchaseorderline` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierbill` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  -- The branch the bill is for. NULL: the whole shop.
  `outletId` INT NULL,
  -- bill | credit
  `kind` VARCHAR(10) NOT NULL DEFAULT 'bill',
  `number` VARCHAR(20) NOT NULL,
  -- The number the supplier printed.
  `supplierNumber` VARCHAR(80) NULL,
  -- draft | confirmed | void
  `status` VARCHAR(10) NOT NULL DEFAULT 'draft',
  `billDate` DATE NOT NULL,
  `dueDate` DATE NULL,
  `currency` CHAR(3) NOT NULL,
  `subtotal` DECIMAL(20, 3) NOT NULL,
  `taxTotal` DECIMAL(20, 3) NOT NULL,
  `total` DECIMAL(20, 3) NOT NULL,
  -- Paid, or taken off by a credit note. On a credit note: how much of it is used.
  `settled` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `note` TEXT NULL,
  -- A person looked at the differences and said it is fine. Kept with what they saw.
  `lookedByUserId` INT NULL,
  `lookedAt` DATETIME(3) NULL,
  `lookedNote` VARCHAR(500) NULL,
  `lookedAtProblems` VARCHAR(64) NULL,
  `createdByUserId` INT NULL,
  `confirmedByUserId` INT NULL,
  `confirmedAt` DATETIME(3) NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidReason` VARCHAR(500) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `supplierbill_shopId_number_key` (`shopId`, `number`),
  INDEX `supplierbill_shopId_status_dueDate_idx` (`shopId`, `status`, `dueDate`),
  INDEX `supplierbill_supplierId_supplierNumber_idx` (`supplierId`, `supplierNumber`),
  CONSTRAINT `supplierbill_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierbill_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierbill_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierbill_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `supplierbill_confirmedByUserId_fkey` FOREIGN KEY (`confirmedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `supplierbill_lookedByUserId_fkey` FOREIGN KEY (`lookedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierbillline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `billId` INT NOT NULL,
  -- Both NULL: something without an order (rent, fuel, electricity).
  `poId` INT NULL,
  `poLineId` INT NULL,
  `ingredientId` INT NULL,
  -- For a line without goods: rent, power, fuel and so on.
  `category` VARCHAR(30) NULL,
  `description` VARCHAR(255) NOT NULL,
  `quantity` DECIMAL(20, 4) NOT NULL,
  `unitName` VARCHAR(40) NULL,
  -- The same quantity in whole stock units, for a line of an order.
  `stockQuantity` INT NULL,
  `unitPrice` DECIMAL(20, 4) NOT NULL,
  -- Without tax.
  `lineTotal` DECIMAL(20, 3) NOT NULL,
  -- standard | zero | exempt | reverse | none
  `taxKind` VARCHAR(10) NOT NULL,
  `taxRate` DECIMAL(5, 2) NOT NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `supplierbillline_billId_idx` (`billId`),
  INDEX `supplierbillline_poLineId_idx` (`poLineId`),
  INDEX `supplierbillline_shopId_idx` (`shopId`),
  CONSTRAINT `supplierbillline_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierbillline_billId_fkey` FOREIGN KEY (`billId`) REFERENCES `supplierbill` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierbillline_poId_fkey` FOREIGN KEY (`poId`) REFERENCES `purchaseorder` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierbillline_poLineId_fkey` FOREIGN KEY (`poLineId`) REFERENCES `purchaseorderline` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierbillline_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierbillfile` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  -- NULL until the bill is saved.
  `billId` INT NULL,
  `fileKey` VARCHAR(255) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `uploadedByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `supplierbillfile_billId_idx` (`billId`),
  UNIQUE INDEX `supplierbillfile_fileKey_key` (`fileKey`),
  INDEX `supplierbillfile_shopId_idx` (`shopId`),
  CONSTRAINT `supplierbillfile_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierbillfile_billId_fkey` FOREIGN KEY (`billId`) REFERENCES `supplierbill` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierbillfile_uploadedByUserId_fkey` FOREIGN KEY (`uploadedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierpayment` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  `outletId` INT NULL,
  `number` VARCHAR(20) NOT NULL,
  -- One payment run over several suppliers.
  `batchKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- out: we paid. in: the supplier paid us back.
  `direction` VARCHAR(3) NOT NULL DEFAULT 'out',
  -- bank | cash | card | credit
  `method` VARCHAR(10) NOT NULL,
  -- The credit note used, when method is credit.
  `creditBillId` INT NULL,
  `paidOn` DATE NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `reference` VARCHAR(120) NULL,
  `note` VARCHAR(500) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(500) NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `supplierpayment_shopId_number_key` (`shopId`, `number`),
  UNIQUE INDEX `supplierpayment_shopId_batchKey_supplierId_currency_key` (`shopId`, `batchKey`, `supplierId`, `currency`),
  INDEX `supplierpayment_supplierId_idx` (`supplierId`),
  INDEX `supplierpayment_shopId_paidOn_idx` (`shopId`, `paidOn`),
  CONSTRAINT `supplierpayment_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierpayment_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierpayment_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierpayment_creditBillId_fkey` FOREIGN KEY (`creditBillId`) REFERENCES `supplierbill` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `supplierpayment_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `supplierpayment_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `supplierpaymentpart` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `paymentId` INT NOT NULL,
  `billId` INT NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `supplierpaymentpart_paymentId_billId_key` (`paymentId`, `billId`),
  INDEX `supplierpaymentpart_billId_idx` (`billId`),
  CONSTRAINT `supplierpaymentpart_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierpaymentpart_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `supplierpayment` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `supplierpaymentpart_billId_fkey` FOREIGN KEY (`billId`) REFERENCES `supplierbill` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `suppliercomplaint` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `supplierId` INT NOT NULL,
  `poId` INT NULL,
  `ingredientId` INT NULL,
  `text` VARCHAR(1000) NOT NULL,
  `photoKey` VARCHAR(255) NULL,
  -- open | solved
  `status` VARCHAR(10) NOT NULL DEFAULT 'open',
  `result` VARCHAR(500) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `solvedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  INDEX `suppliercomplaint_supplierId_idx` (`supplierId`),
  INDEX `suppliercomplaint_shopId_status_idx` (`shopId`, `status`),
  CONSTRAINT `suppliercomplaint_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `suppliercomplaint_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `suppliercomplaint_poId_fkey` FOREIGN KEY (`poId`) REFERENCES `purchaseorder` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `suppliercomplaint_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `suppliercomplaint_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
