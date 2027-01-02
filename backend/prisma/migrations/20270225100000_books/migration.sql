-- The books (docs/plans/buying-sales-books.md, stage 3). Additive only. Off for every shop:
-- the feature "books" has no shop switched on, and nothing here is written for a shop that
-- has not started its books.

INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'books', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'books'
);

CREATE TABLE `booksetting` (
  `shopId` INT NOT NULL,
  -- 1 once somebody pressed "Start". Events are only written for these shops.
  `active` TINYINT(1) NOT NULL DEFAULT 0,
  `startDate` DATE NULL,
  -- The currency the books are kept in. It stays when the shop changes its own.
  `currency` CHAR(3) NULL,
  -- What the shop had and owed on that day, as it was shown before the start.
  `openingJson` JSON NULL,
  `openingVersion` INT NOT NULL DEFAULT 0,
  `startedAt` DATETIME(3) NULL,
  `startedByUserId` INT NULL,
  -- Nothing is posted on or before this day any more.
  `lockedUntil` DATE NULL,
  -- The same, only for what changes a tax return.
  `taxLockedUntil` DATE NULL,
  `lastExpenseNumber` INT NOT NULL DEFAULT 0,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`),
  CONSTRAINT `booksetting_startedByUserId_fkey` FOREIGN KEY (`startedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `booksetting_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookaccount` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `code` VARCHAR(10) NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  -- asset | liability | equity | income | cost
  `type` VARCHAR(10) NOT NULL,
  -- What the posting rules ask for. NULL: an account the shop added itself.
  `role` VARCHAR(20) NULL,
  `category` VARCHAR(20) NULL,
  `archivedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bookaccount_shopId_code_key` (`shopId`, `code`),
  UNIQUE INDEX `bookaccount_shopId_role_key` (`shopId`, `role`),
  UNIQUE INDEX `bookaccount_shopId_category_key` (`shopId`, `category`),
  CONSTRAINT `bookaccount_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `bookjournal` (
  `shopId` INT NOT NULL,
  -- sales | purchases | bank | cash | cards | general
  `journal` VARCHAR(10) NOT NULL,
  `prefix` VARCHAR(4) NOT NULL,
  `lastNumber` INT NOT NULL DEFAULT 0,
  PRIMARY KEY (`shopId`, `journal`),
  CONSTRAINT `bookjournal_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Something that happened to an order, a bill, a payment. Written with the thing itself and
-- posted later by a job. The unique key makes it count once.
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
  UNIQUE INDEX `bookevent_once_key` (`shopId`, `source`, `sourceId`, `event`),
  INDEX `bookevent_todo_idx` (`shopId`, `state`, `nextTryAt`),
  INDEX `bookevent_source_idx` (`shopId`, `source`, `createdAt`),
  CONSTRAINT `bookevent_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Only ever added. A mistake is put right by a new entry.
CREATE TABLE `bookentry` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `journal` VARCHAR(10) NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  `day` DATE NOT NULL,
  -- The day it is really for, when that day was locked already.
  `belongsTo` DATE NULL,
  `currency` CHAR(3) NOT NULL,
  `text` VARCHAR(255) NOT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NULL,
  `eventId` INT NULL,
  `reversesEntryId` INT NULL,
  `clientKey` VARCHAR(64) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `bookentry_shopId_number_key` (`shopId`, `number`),
  UNIQUE INDEX `bookentry_shopId_clientKey_key` (`shopId`, `clientKey`),
  UNIQUE INDEX `bookentry_eventId_key` (`eventId`),
  UNIQUE INDEX `bookentry_reversesEntryId_key` (`reversesEntryId`),
  INDEX `bookentry_day_idx` (`shopId`, `day`, `id`),
  INDEX `bookentry_source_idx` (`shopId`, `source`, `sourceId`),
  CONSTRAINT `bookentry_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `bookevent` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookentry_reversesEntryId_fkey` FOREIGN KEY (`reversesEntryId`) REFERENCES `bookentry` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookentry_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookentry_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `booklabel` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `name` VARCHAR(80) NOT NULL,
  `budget` DECIMAL(20, 3) NULL,
  `currency` CHAR(3) NOT NULL,
  `startsOn` DATE NULL,
  `endsOn` DATE NULL,
  `archivedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `booklabel_shopId_name_key` (`shopId`, `name`),
  CONSTRAINT `booklabel_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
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
  `debit` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `credit` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `outletId` INT NULL,
  `labelId` INT NULL,
  -- Which card company or delivery app.
  `detail` VARCHAR(40) NULL,
  `customerId` INT NULL,
  `companyId` INT NULL,
  `supplierId` INT NULL,
  `taxKind` VARCHAR(10) NULL,
  `taxRate` DECIMAL(6, 3) NULL,
  PRIMARY KEY (`id`),
  INDEX `bookline_entryId_idx` (`entryId`),
  INDEX `bookline_report_idx` (`shopId`, `accountId`, `day`, `debit`, `credit`),
  INDEX `bookline_day_idx` (`shopId`, `day`, `accountId`, `outletId`, `debit`, `credit`),
  INDEX `bookline_source_idx` (`shopId`, `source`, `sourceId`),
  INDEX `bookline_label_idx` (`labelId`),
  CONSTRAINT `bookline_entryId_fkey` FOREIGN KEY (`entryId`) REFERENCES `bookentry` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bookline_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `bookaccount` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `bookline_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookline_labelId_fkey` FOREIGN KEY (`labelId`) REFERENCES `booklabel` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookline_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookline_companyId_fkey` FOREIGN KEY (`companyId`) REFERENCES `company` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookline_supplierId_fkey` FOREIGN KEY (`supplierId`) REFERENCES `supplier` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookline_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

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
  CONSTRAINT `bookrate_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookrate_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- A person said what money was for that the shop's own records do not name.
CREATE TABLE `bookchoice` (
  `shopId` INT NOT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NOT NULL,
  `accountId` INT NOT NULL,
  `note` VARCHAR(200) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`, `source`, `sourceId`),
  CONSTRAINT `bookchoice_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `bookaccount` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `bookchoice_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookchoice_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `booklabellink` (
  `shopId` INT NOT NULL,
  `source` VARCHAR(20) NOT NULL,
  `sourceId` INT NOT NULL,
  `labelId` INT NOT NULL,
  PRIMARY KEY (`shopId`, `source`, `sourceId`),
  CONSTRAINT `booklabellink_labelId_fkey` FOREIGN KEY (`labelId`) REFERENCES `booklabel` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `booklabellink_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- What each paper moved in stock, and what that was worth.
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
  `day` DATE NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `bookstock_item_idx` (`shopId`, `ingredientId`, `id`),
  INDEX `bookstock_source_idx` (`shopId`, `source`, `sourceId`),
  CONSTRAINT `bookstock_ingredientId_fkey` FOREIGN KEY (`ingredientId`) REFERENCES `ingredient` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `bookstock_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `bookevent` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `bookstock_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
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

-- One worker at a time for a shop.
CREATE TABLE `bookwork` (
  `shopId` INT NOT NULL,
  `lockedUntil` DATETIME(3) NULL,
  `lastMovementId` INT NOT NULL DEFAULT 0,
  -- Everything from before "Start" was pressed has been read.
  `caughtUpAt` DATETIME(3) NULL,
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

CREATE TABLE `repeatingcost` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  `category` VARCHAR(20) NOT NULL,
  `description` VARCHAR(200) NOT NULL,
  `netAmount` DECIMAL(20, 3) NOT NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `total` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  -- standard | zero | exempt | reverse | none
  `taxKind` VARCHAR(10) NOT NULL,
  `taxRate` DECIMAL(6, 3) NOT NULL DEFAULT 0,
  -- bank | cash | card | staff | owner
  `paidWith` VARCHAR(10) NOT NULL,
  `outletId` INT NULL,
  `labelId` INT NULL,
  `everyMonths` INT NOT NULL,
  `firstOn` DATE NOT NULL,
  `nextOn` DATE NULL,
  `endsOn` DATE NULL,
  `stoppedAt` DATETIME(3) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `repeatingcost_shopId_clientKey_key` (`shopId`, `clientKey`),
  CONSTRAINT `repeatingcost_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `repeatingcost_labelId_fkey` FOREIGN KEY (`labelId`) REFERENCES `booklabel` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `repeatingcost_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `repeatingcost_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `expense` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `number` VARCHAR(20) NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  -- saved | waiting: a repeating cost that somebody has to look at first.
  `status` VARCHAR(10) NOT NULL DEFAULT 'saved',
  `spentOn` DATE NOT NULL,
  `category` VARCHAR(20) NOT NULL,
  `description` VARCHAR(200) NOT NULL,
  `netAmount` DECIMAL(20, 3) NOT NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `total` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  -- standard | zero | exempt | reverse | none
  `taxKind` VARCHAR(10) NOT NULL,
  `taxRate` DECIMAL(6, 3) NOT NULL DEFAULT 0,
  -- bank | cash | card | staff | owner
  `paidWith` VARCHAR(10) NOT NULL,
  `outletId` INT NULL,
  `labelId` INT NULL,
  `staffUserId` INT NULL,
  `paidTo` VARCHAR(120) NULL,
  `paidToTrn` VARCHAR(20) NULL,
  `receiptNumber` VARCHAR(60) NULL,
  `paidBackOn` DATE NULL,
  `paidBackWith` VARCHAR(10) NULL,
  -- A photo of the receipt, in a private folder behind the staff sign-in.
  `fileName` VARCHAR(120) NULL,
  `fileType` VARCHAR(40) NULL,
  `repeatingId` INT NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(300) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `expense_shopId_clientKey_key` (`shopId`, `clientKey`),
  UNIQUE INDEX `expense_shopId_number_key` (`shopId`, `number`),
  UNIQUE INDEX `expense_repeating_key` (`repeatingId`, `spentOn`),
  INDEX `expense_day_idx` (`shopId`, `spentOn`),
  CONSTRAINT `expense_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expense_labelId_fkey` FOREIGN KEY (`labelId`) REFERENCES `booklabel` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expense_staffUserId_fkey` FOREIGN KEY (`staffUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expense_repeatingId_fkey` FOREIGN KEY (`repeatingId`) REFERENCES `repeatingcost` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expense_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expense_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `expense_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `spreadcost` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  `category` VARCHAR(20) NOT NULL,
  `description` VARCHAR(200) NOT NULL,
  `netAmount` DECIMAL(20, 3) NOT NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `total` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  -- standard | zero | exempt | reverse | none
  `taxKind` VARCHAR(10) NOT NULL,
  `taxRate` DECIMAL(6, 3) NOT NULL DEFAULT 0,
  -- bank | cash | card | staff | owner
  `paidWith` VARCHAR(10) NOT NULL,
  `outletId` INT NULL,
  `labelId` INT NULL,
  `paidOn` DATE NOT NULL,
  -- YYYY-MM
  `firstMonth` CHAR(7) NOT NULL,
  `months` INT NOT NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(300) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `spreadcost_shopId_clientKey_key` (`shopId`, `clientKey`),
  CONSTRAINT `spreadcost_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `spreadcost_labelId_fkey` FOREIGN KEY (`labelId`) REFERENCES `booklabel` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `spreadcost_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `spreadcost_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `spreadcost_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `asset` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `boughtOn` DATE NOT NULL,
  -- Without the tax that comes back.
  `cost` DECIMAL(20, 3) NOT NULL,
  `taxAmount` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `taxKind` VARCHAR(10) NOT NULL,
  `taxRate` DECIMAL(6, 3) NOT NULL DEFAULT 0,
  `currency` CHAR(3) NOT NULL,
  `paidWith` VARCHAR(10) NOT NULL,
  `months` INT NOT NULL,
  -- What it is still worth after the last month.
  `leftover` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `lostBefore` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `outletId` INT NULL,
  `soldOn` DATE NULL,
  `soldFor` DECIMAL(20, 3) NULL,
  `soldTaxAmount` DECIMAL(20, 3) NULL,
  `soldInto` VARCHAR(10) NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(300) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `asset_shopId_clientKey_key` (`shopId`, `clientKey`),
  CONSTRAINT `asset_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `asset_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `asset_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `asset_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `loan` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  `lender` VARCHAR(120) NOT NULL,
  `takenOn` DATE NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` CHAR(3) NOT NULL,
  `paidInto` VARCHAR(10) NOT NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(300) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `loan_shopId_clientKey_key` (`shopId`, `clientKey`),
  CONSTRAINT `loan_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `loan_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `loan_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `loanpayment` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `loanId` INT NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  `paidOn` DATE NOT NULL,
  `paidWith` VARCHAR(10) NOT NULL,
  `principal` DECIMAL(20, 3) NOT NULL,
  `interest` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `currency` CHAR(3) NOT NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(300) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `loanpayment_shopId_clientKey_key` (`shopId`, `clientKey`),
  CONSTRAINT `loanpayment_loanId_fkey` FOREIGN KEY (`loanId`) REFERENCES `loan` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `loanpayment_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `loanpayment_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `loanpayment_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `moneymove` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `clientKey` VARCHAR(64) NOT NULL,
  -- move | payout | owner_in | owner_out | tax
  `kind` VARCHAR(10) NOT NULL,
  `movedOn` DATE NOT NULL,
  -- What arrived. Of a payout the card company or the app kept fee and feeTax.
  `amount` DECIMAL(20, 3) NOT NULL,
  `fee` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `feeTax` DECIMAL(20, 3) NOT NULL DEFAULT 0,
  `currency` CHAR(3) NOT NULL,
  -- bank | safe | tills | card, or the name of a card company or app.
  `fromPlace` VARCHAR(40) NULL,
  `toPlace` VARCHAR(40) NULL,
  `outletId` INT NULL,
  `note` VARCHAR(200) NULL,
  `voidedAt` DATETIME(3) NULL,
  `voidedByUserId` INT NULL,
  `voidReason` VARCHAR(300) NULL,
  `createdByUserId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `moneymove_shopId_clientKey_key` (`shopId`, `clientKey`),
  INDEX `moneymove_day_idx` (`shopId`, `movedOn`),
  CONSTRAINT `moneymove_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `moneymove_voidedByUserId_fkey` FOREIGN KEY (`voidedByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `moneymove_createdByUserId_fkey` FOREIGN KEY (`createdByUserId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `moneymove_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- What happened to one order, without reading the whole activity log of the shop.
CREATE INDEX `AuditLog_shopId_entity_idx` ON `auditlog` (`shopId`, `entityType`, `entityId`);
