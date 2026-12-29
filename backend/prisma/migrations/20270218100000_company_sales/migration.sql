-- Company sales (docs/plans/buying-sales-books.md, stage 2). Additive only. Off for every
-- shop: the feature "company_sales" has no shop switched on, and nothing here is written
-- for a shop without it.

INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'company_sales', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'company_sales'
);

CREATE TABLE `companysetting` (
  `shopId` INT NOT NULL,
  -- Days a new quote stays open.
  `quoteDays` INT NOT NULL DEFAULT 14,
  -- ordered | delivered: what may be invoiced. A company can have its own.
  `invoicePolicy` VARCHAR(10) NOT NULL DEFAULT 'ordered',
  -- Days to pay when a company has no days of its own.
  `paymentDays` INT NOT NULL DEFAULT 0,
  -- warn | block: a new company order above the credit limit.
  `creditLimitAction` VARCHAR(10) NOT NULL DEFAULT 'warn',
  -- A branch manager may see cost and margin on a quote.
  `branchSeesMargin` TINYINT(1) NOT NULL DEFAULT 0,
  -- A mail to the customer this many days before a quote runs out. NULL: none.
  `quoteReminderDays` INT NULL,
  `quoteTerms` TEXT NULL,
  -- How to pay, printed on invoices and statements.
  `bankDetails` VARCHAR(1000) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`),
  CONSTRAINT `companysetting_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companycounter` (
  `shopId` INT NOT NULL,
  -- quote | proforma | payment
  `kind` VARCHAR(20) NOT NULL,
  `lastNumber` INT NOT NULL,
  PRIMARY KEY (`shopId`, `kind`),
  CONSTRAINT `companycounter_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `company` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  -- company | person: a private customer with a quote is kept here too, so money works the same way.
  `kind` VARCHAR(10) NOT NULL DEFAULT 'company',
  `name` VARCHAR(191) NOT NULL,
  `legalName` VARCHAR(191) NULL,
  `trn` VARCHAR(30) NULL,
  `email` VARCHAR(191) NULL,
  `phone` VARCHAR(30) NULL,
  `address` VARCHAR(500) NULL,
  `countryCode` CHAR(2) NULL,
  -- NULL: the shop's own number of days.
  `paymentDays` INT NULL,
  -- NULL: no limit. In the shop's currency at the time.
  `creditLimit` DECIMAL(20, 3) NULL,
  `creditCurrency` CHAR(3) NULL,
  `priceListId` INT NULL,
  `salespersonUserId` INT NULL,
  `invoicePolicy` VARCHAR(10) NULL,
  `monthlyInvoice` TINYINT(1) NOT NULL DEFAULT 0,
  -- When this shop's reminders must leave them alone.
  `noReminders` TINYINT(1) NOT NULL DEFAULT 0,
  `language` CHAR(2) NULL,
  `notes` TEXT NULL,
  `archivedAt` DATETIME(3) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `company_shopId_name_idx` (`shopId`, `name`),
  INDEX `company_priceListId_idx` (`priceListId`),
  CONSTRAINT `company_priceListId_fkey` FOREIGN KEY (`priceListId`) REFERENCES `pospricelist` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `company_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companyperson` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `role` VARCHAR(80) NULL,
  `email` VARCHAR(191) NULL,
  `phone` VARCHAR(30) NULL,
  -- Their account in the online shop, linked by staff only.
  `customerId` INT NULL,
  `getsInvoices` TINYINT(1) NOT NULL DEFAULT 0,
  -- May see invoices and what is owed in the customer area.
  `seesMoney` TINYINT(1) NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `companyperson_companyId_customerId_key` (`companyId`, `customerId`),
  INDEX `companyperson_customerId_idx` (`customerId`),
  CONSTRAINT `companyperson_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyperson_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companyperson_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companyaddress` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `label` VARCHAR(80) NOT NULL,
  `address` VARCHAR(1000) NOT NULL,
  `regionId` INT NULL,
  `area` VARCHAR(191) NULL,
  `receiverName` VARCHAR(191) NULL,
  `receiverPhone` VARCHAR(30) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `companyaddress_companyId_idx` (`companyId`),
  CONSTRAINT `companyaddress_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyaddress_regionId_fkey` FOREIGN KEY (`regionId`) REFERENCES `region` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companyaddress_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `quotetemplate` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `contentJson` JSON NOT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `quotetemplate_shopId_name_key` (`shopId`, `name`),
  CONSTRAINT `quotetemplate_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `quote` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `personId` INT NULL,
  -- The custom order this quote prices with, and that becomes the one normal order.
  `draftOrderId` INT NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  `title` VARCHAR(191) NULL,
  -- draft | sent | seen | accepted | declined | expired | cancelled
  `state` VARCHAR(12) NOT NULL DEFAULT 'draft',
  -- The last version the customer was sent. 0: none yet.
  `version` INT NOT NULL DEFAULT 0,
  -- Changed since that version.
  `isChanged` TINYINT(1) NOT NULL DEFAULT 1,
  `token` CHAR(32) NULL,
  `validUntil` DATE NOT NULL,
  `salespersonUserId` INT NULL,
  -- What staff are working on: texts, sections, lines, extras, deposit.
  `contentJson` JSON NOT NULL,
  `sentAt` DATETIME(3) NULL,
  `seenAt` DATETIME(3) NULL,
  `decidedAt` DATETIME(3) NULL,
  `acceptedVersion` INT NULL,
  `remindedVersion` INT NULL,
  -- Accepted, but the order could not be made yet: why.
  `orderProblem` VARCHAR(500) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `quote_draftOrderId_key` (`draftOrderId`),
  UNIQUE INDEX `quote_token_key` (`token`),
  UNIQUE INDEX `quote_shopId_number_key` (`shopId`, `number`),
  INDEX `quote_shopId_state_validUntil_idx` (`shopId`, `state`, `validUntil`),
  INDEX `quote_companyId_idx` (`companyId`),
  CONSTRAINT `quote_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `quote_personId_fkey` FOREIGN KEY (`personId`) REFERENCES `companyperson` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `quote_draftOrderId_fkey` FOREIGN KEY (`draftOrderId`) REFERENCES `draftorder` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `quote_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `quoteversion` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `quoteId` INT NOT NULL,
  `version` INT NOT NULL,
  -- Exactly what the customer saw. Never changed.
  `contentJson` JSON NOT NULL,
  `total` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `sentTo` VARCHAR(191) NULL,
  `sentByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `quoteversion_quoteId_version_key` (`quoteId`, `version`),
  CONSTRAINT `quoteversion_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quote` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `quoteversion_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `quoteevent` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `quoteId` INT NOT NULL,
  `version` INT NULL,
  -- sent | seen | question | answer | accepted | declined | cancelled | reopened | reminded
  `kind` VARCHAR(12) NOT NULL,
  `byName` VARCHAR(191) NULL,
  `byUserId` INT NULL,
  `text` TEXT NULL,
  -- The signature: a typed name, or the strokes that were drawn.
  `signatureJson` JSON NULL,
  -- The extras chosen and the total that was agreed.
  `choiceJson` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `quoteevent_quoteId_idx` (`quoteId`),
  CONSTRAINT `quoteevent_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quote` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `quoteevent_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `standingorder` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `personId` INT NULL,
  `outletId` INT NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `contentJson` JSON NOT NULL,
  -- week | month
  `every` VARCHAR(10) NOT NULL,
  `everyCount` INT NOT NULL DEFAULT 1,
  -- For weeks: 1 is Monday, 7 is Sunday, separated by commas.
  `weekdays` VARCHAR(20) NULL,
  `startsOn` DATE NOT NULL,
  `endsOn` DATE NULL,
  -- How many days before it asks staff to confirm.
  `leadDays` INT NOT NULL DEFAULT 3,
  `pausedAt` DATETIME(3) NULL,
  `salespersonUserId` INT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `standingorder_shopId_idx` (`shopId`, `pausedAt`),
  INDEX `standingorder_companyId_idx` (`companyId`),
  CONSTRAINT `standingorder_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `standingorder_personId_fkey` FOREIGN KEY (`personId`) REFERENCES `companyperson` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `standingorder_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `standingorder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `standingrun` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `standingOrderId` INT NOT NULL,
  `runOn` DATE NOT NULL,
  -- waiting | working | ordered | skipped
  `state` VARCHAR(10) NOT NULL DEFAULT 'waiting',
  `draftOrderId` INT NULL,
  `orderId` INT NULL,
  `problem` VARCHAR(500) NULL,
  `byUserId` INT NULL,
  `decidedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `standingrun_standingOrderId_runOn_key` (`standingOrderId`, `runOn`),
  INDEX `standingrun_shopId_state_idx` (`shopId`, `state`),
  CONSTRAINT `standingrun_standingOrderId_fkey` FOREIGN KEY (`standingOrderId`) REFERENCES `standingorder` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `standingrun_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `standingrun_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companyorder` (
  `shopId` INT NOT NULL,
  `orderId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `personId` INT NULL,
  `quoteId` INT NULL,
  `salespersonUserId` INT NULL,
  -- The customer's own order number.
  `poNumber` VARCHAR(80) NULL,
  -- When the whole order was paid: the month its commission belongs to.
  `paidAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`),
  INDEX `companyorder_shopId_companyId_idx` (`shopId`, `companyId`),
  UNIQUE INDEX `companyorder_quoteId_key` (`quoteId`),
  CONSTRAINT `companyorder_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyorder_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyorder_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quote` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companyorder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companyinvoice` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `personId` INT NULL,
  -- invoice | deposit | credit | proforma. A pro forma is a paper only: nothing is owed for it.
  `kind` VARCHAR(10) NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  `issuedOn` DATE NOT NULL,
  `dueOn` DATE NULL,
  `currency` CHAR(3) NOT NULL,
  `taxInclusive` TINYINT(1) NOT NULL,
  `netAmount` DECIMAL(20, 3) NOT NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL,
  `total` DECIMAL(20, 3) NOT NULL,
  -- Kept up to date in the transaction that changes them.
  `paidAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `creditedAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  -- The shop and the customer as they were on the day.
  `partiesJson` JSON NOT NULL,
  `poNumber` VARCHAR(80) NULL,
  `note` VARCHAR(1000) NULL,
  `token` CHAR(32) NOT NULL,
  `creditOfId` INT NULL,
  -- For a credit note: the pieces can go on a new invoice (it was a mistake, not a return).
  `billAgain` TINYINT(1) NOT NULL DEFAULT 0,
  `quoteId` INT NULL,
  `sentAt` DATETIME(3) NULL,
  `sentTo` VARCHAR(191) NULL,
  `clientKey` VARCHAR(64) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `companyinvoice_shopId_kind_number_key` (`shopId`, `kind`, `number`),
  UNIQUE INDEX `companyinvoice_token_key` (`token`),
  UNIQUE INDEX `companyinvoice_shopId_clientKey_key` (`shopId`, `clientKey`),
  INDEX `companyinvoice_companyId_issuedOn_idx` (`companyId`, `issuedOn`),
  INDEX `companyinvoice_creditOfId_idx` (`creditOfId`),
  INDEX `companyinvoice_shopId_dueOn_idx` (`shopId`, `dueOn`),
  CONSTRAINT `companyinvoice_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyinvoice_creditOfId_fkey` FOREIGN KEY (`creditOfId`) REFERENCES `companyinvoice` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyinvoice_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quote` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companyinvoice_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companyinvoiceline` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `invoiceId` INT NOT NULL,
  `position` INT NOT NULL,
  -- item | delivery | deposit | deposit_off
  `kind` VARCHAR(12) NOT NULL,
  `orderId` INT NULL,
  -- NULL for delivery and deposits, or when the line of the order is gone.
  `orderItemId` INT NULL,
  `outletId` INT NULL,
  `description` VARCHAR(255) NOT NULL,
  `detail` VARCHAR(255) NULL,
  `quantity` INT NULL,
  `unitPrice` DECIMAL(20, 4) NULL,
  `discountAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  -- Without tax. A deposit taken off is negative.
  `netAmount` DECIMAL(20, 3) NOT NULL,
  `taxClassId` INT NULL,
  `taxType` VARCHAR(20) NULL,
  -- NULL: not known.
  `taxRate` DECIMAL(5, 2) NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL,
  `total` DECIMAL(20, 3) NOT NULL,
  `creditOfLineId` INT NULL,
  PRIMARY KEY (`id`),
  INDEX `companyinvoiceline_invoiceId_idx` (`invoiceId`),
  INDEX `companyinvoiceline_orderId_idx` (`orderId`),
  INDEX `companyinvoiceline_creditOfLineId_idx` (`creditOfLineId`),
  CONSTRAINT `companyinvoiceline_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `companyinvoice` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companyinvoiceline_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companyinvoiceline_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companycharge` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  -- What a card payment is for: a quote's deposit or full amount, or invoices.
  `quoteId` INT NULL,
  `partsJson` JSON NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `gateway` VARCHAR(20) NOT NULL,
  `sessionId` VARCHAR(191) NULL,
  -- open | paid | expired | failed | review
  `status` VARCHAR(10) NOT NULL DEFAULT 'open',
  `gatewayReference` VARCHAR(191) NULL,
  `chargeReference` VARCHAR(191) NULL,
  `problem` VARCHAR(255) NULL,
  `paidAt` DATETIME(3) NULL,
  `lastCheckedAt` DATETIME(3) NULL,
  `checks` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `companycharge_status_lastCheckedAt_idx` (`status`, `lastCheckedAt`),
  INDEX `companycharge_companyId_idx` (`companyId`),
  INDEX `companycharge_quoteId_idx` (`quoteId`),
  CONSTRAINT `companycharge_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companycharge_quoteId_fkey` FOREIGN KEY (`quoteId`) REFERENCES `quote` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companycharge_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companypayment` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `companyId` INT NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  -- in | out: out is money given back.
  `direction` VARCHAR(3) NOT NULL DEFAULT 'in',
  `paidOn` DATE NOT NULL,
  -- bank | cash | card | card_online | cheque | other
  `method` VARCHAR(12) NOT NULL,
  `reference` VARCHAR(191) NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `note` VARCHAR(500) NULL,
  `outletId` INT NULL,
  `chargeId` INT NULL,
  `clientKey` VARCHAR(64) NULL,
  -- A payment typed by mistake is taken back, never deleted.
  `voidedAt` DATETIME(3) NULL,
  `voidReason` VARCHAR(255) NULL,
  `voidedByUserId` INT NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `companypayment_shopId_number_key` (`shopId`, `number`),
  UNIQUE INDEX `companypayment_chargeId_key` (`chargeId`),
  UNIQUE INDEX `companypayment_shopId_clientKey_key` (`shopId`, `clientKey`),
  INDEX `companypayment_companyId_paidOn_idx` (`companyId`, `paidOn`),
  CONSTRAINT `companypayment_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companypayment_chargeId_fkey` FOREIGN KEY (`chargeId`) REFERENCES `companycharge` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `companypayment_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `companypaymentpart` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `paymentId` INT NOT NULL,
  `invoiceId` INT NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `companypaymentpart_paymentId_invoiceId_key` (`paymentId`, `invoiceId`),
  INDEX `companypaymentpart_invoiceId_idx` (`invoiceId`),
  CONSTRAINT `companypaymentpart_paymentId_fkey` FOREIGN KEY (`paymentId`) REFERENCES `companypayment` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companypaymentpart_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `companyinvoice` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `companypaymentpart_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `duereminderstep` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  -- Days after the due date. Below 0: before it.
  `days` INT NOT NULL,
  `subject` VARCHAR(191) NOT NULL,
  `body` TEXT NOT NULL,
  -- Off until the owner turns it on.
  `isOn` TINYINT(1) NOT NULL DEFAULT 0,
  `turnedOnAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `duereminderstep_shopId_days_key` (`shopId`, `days`),
  CONSTRAINT `duereminderstep_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `duereminder` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `invoiceId` INT NOT NULL,
  `days` INT NOT NULL,
  `sentTo` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `duereminder_invoiceId_days_key` (`invoiceId`, `days`),
  CONSTRAINT `duereminder_invoiceId_fkey` FOREIGN KEY (`invoiceId`) REFERENCES `companyinvoice` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `duereminder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `salesperson` (
  `shopId` INT NOT NULL,
  `userId` INT NOT NULL,
  -- Of the amount before tax of paid orders. NULL: none agreed.
  `commissionPercent` DECIMAL(5, 2) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`, `userId`),
  CONSTRAINT `salesperson_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `salesperson_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `salestarget` (
  `shopId` INT NOT NULL,
  `userId` INT NOT NULL,
  `month` CHAR(7) NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  PRIMARY KEY (`shopId`, `userId`, `month`),
  CONSTRAINT `salestarget_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `salestarget_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- A card payment of a company is for invoices or a quote, not for one order.
ALTER TABLE `nomodcheckout`
  MODIFY `orderId` INT NULL,
  ADD COLUMN `companyChargeId` INT NULL,
  ADD INDEX `nomodcheckout_companyChargeId_idx` (`companyChargeId`),
  ADD CONSTRAINT `nomodcheckout_companyChargeId_fkey` FOREIGN KEY (`companyChargeId`) REFERENCES `companycharge` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- A custom order that a quote or a repeating order prices with. It is not in the list of
-- custom orders.
ALTER TABLE `draftorder`
  ADD COLUMN `forCompany` TINYINT(1) NOT NULL DEFAULT 0;
