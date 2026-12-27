-- Charging merchants (docs/reference/billing.md). Additive. Nothing here charges, limits
-- or suspends anyone: the platform switch `merchant_billing` has no row, so it is off.

ALTER TABLE `plan` ADD COLUMN `description` VARCHAR(255) NULL;

ALTER TABLE `shopsubscription`
  -- When the current unpaid spell started, and when the store goes offline if nobody pays.
  ADD COLUMN `pastDueSince` DATETIME(3) NULL,
  ADD COLUMN `graceEndsAt` DATETIME(3) NULL,
  ADD COLUMN `suspendedSince` DATETIME(3) NULL,
  -- A change the owner chose that starts at `currentPeriodEnd`.
  ADD COLUMN `pendingPlanId` INT NULL,
  ADD COLUMN `pendingPlanPriceId` INT NULL,
  -- 'test' | 'live': which Stripe keys own stripeSubscriptionId.
  ADD COLUMN `stripeMode` VARCHAR(4) NULL,
  ADD COLUMN `stripeScheduleId` VARCHAR(255) NULL,
  ADD COLUMN `stripeSyncedAt` DATETIME(3) NULL,
  -- Why Requital gave this shop its plan for free, or a longer trial.
  ADD COLUMN `note` VARCHAR(500) NULL,
  ADD CONSTRAINT `shopsubscription_pendingPlanId_fkey` FOREIGN KEY (`pendingPlanId`) REFERENCES `plan` (`id`) ON DELETE RESTRICT,
  ADD CONSTRAINT `shopsubscription_pendingPlanPriceId_fkey` FOREIGN KEY (`pendingPlanPriceId`) REFERENCES `planprice` (`id`) ON DELETE RESTRICT;

-- `source` gains 'trial' (no card yet). The database itself refuses to make a legacy shop
-- anything but active and free, whatever the code does.
ALTER TABLE `shopsubscription`
  ADD CONSTRAINT `shopsubscription_legacy_is_free` CHECK (
    `source` <> 'legacy' OR (
      `status` = 'active' AND `stripeSubscriptionId` IS NULL AND `planPriceId` IS NULL
      AND `trialEndsAt` IS NULL AND `pastDueSince` IS NULL AND `graceEndsAt` IS NULL
      AND `suspendedSince` IS NULL AND `cancelledAt` IS NULL AND `cancelAtPeriodEnd` = 0
      AND `pendingPlanId` IS NULL
    )
  );

CREATE INDEX `shopsubscription_source_status_idx` ON `shopsubscription` (`source`, `status`);

-- Who Requital bills. A copy made for billing: editing the shop does not change it.
CREATE TABLE `billingdetails` (
  `shopId` INT NOT NULL,
  `legalName` VARCHAR(191) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `extraEmail` VARCHAR(191) NULL,
  `countryCode` CHAR(2) NOT NULL,
  `city` VARCHAR(100) NULL,
  `address` VARCHAR(255) NULL,
  `taxId` VARCHAR(32) NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`),
  CONSTRAINT `billingdetails_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4;

-- The only link from a Stripe customer to a shop. One per shop and Stripe mode, so test
-- customers never mix with real ones.
CREATE TABLE `billingcustomer` (
  `shopId` INT NOT NULL,
  `mode` VARCHAR(4) NOT NULL,
  `stripeCustomerId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- Set at the first subscription; Stripe cannot bill one customer in two currencies.
  `currency` CHAR(3) NULL,
  `checkoutSessionId` VARCHAR(255) NULL,
  -- The owner confirmed that paying ends the free legacy plan for good.
  `leavingLegacyAt` DATETIME(3) NULL,
  `leavingLegacyBy` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`shopId`, `mode`),
  UNIQUE KEY `billingcustomer_stripeCustomerId_key` (`stripeCustomerId`),
  CONSTRAINT `billingcustomer_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4;

-- What we created in Stripe, per mode: 'product' (plan id), 'price' (planprice id),
-- 'tax_rate' ('AE:5.00'), 'portal'.
CREATE TABLE `billingstripeobject` (
  `mode` VARCHAR(4) NOT NULL,
  `kind` VARCHAR(16) NOT NULL,
  `refKey` VARCHAR(64) NOT NULL,
  `stripeId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`mode`, `kind`, `refKey`),
  KEY `billingstripeobject_stripeId_idx` (`stripeId`)
) DEFAULT CHARACTER SET utf8mb4;

-- One row per Stripe event we have finished with. The key is allowed to fail.
CREATE TABLE `billingwebhookevent` (
  `stripeEventId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `type` VARCHAR(100) NOT NULL,
  `mode` VARCHAR(4) NOT NULL,
  `shopId` INT NULL,
  `result` VARCHAR(32) NOT NULL,
  `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`stripeEventId`),
  KEY `billingwebhookevent_receivedAt_idx` (`receivedAt`)
) DEFAULT CHARACTER SET utf8mb4;

-- Copy of Requital's own invoices to merchants. No foreign key to shop on purpose:
-- Requital's tax records outlive a shop.
CREATE TABLE `platforminvoice` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `mode` VARCHAR(4) NOT NULL,
  `stripeInvoiceId` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `number` VARCHAR(64) NULL,
  -- Stripe's own words: draft | open | paid | uncollectible | void
  `status` VARCHAR(16) NOT NULL,
  `billedTo` VARCHAR(191) NULL,
  `currency` CHAR(3) NOT NULL,
  `subtotal` DECIMAL(12,3) NOT NULL,
  `tax` DECIMAL(12,3) NOT NULL,
  `total` DECIMAL(12,3) NOT NULL,
  `amountPaid` DECIMAL(12,3) NOT NULL,
  `amountDue` DECIMAL(12,3) NOT NULL,
  `issuedAt` DATETIME(3) NOT NULL,
  `paidAt` DATETIME(3) NULL,
  `nextAttemptAt` DATETIME(3) NULL,
  `syncedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `platforminvoice_stripeInvoiceId_key` (`stripeInvoiceId`),
  KEY `platforminvoice_shopId_issuedAt_idx` (`shopId`, `issuedAt`)
) DEFAULT CHARACTER SET utf8mb4;

-- One row, written on the first save. No row = the defaults in billing-settings.ts.
CREATE TABLE `billingsetting` (
  `id` TINYINT NOT NULL,
  `trialPlanId` INT NULL,
  `trialDays` INT NOT NULL,
  `trialGraceDays` INT NOT NULL,
  `paymentGraceDays` INT NOT NULL,
  `cancelAfterDays` INT NOT NULL,
  `vatPercent` DECIMAL(5,2) NOT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  CONSTRAINT `billingsetting_trialPlanId_fkey` FOREIGN KEY (`trialPlanId`) REFERENCES `plan` (`id`) ON DELETE RESTRICT
) DEFAULT CHARACTER SET utf8mb4;

-- Every daily comparison with Stripe and what it found.
CREATE TABLE `billingcheck` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `mode` VARCHAR(4) NOT NULL,
  `startedAt` DATETIME(3) NOT NULL,
  `finishedAt` DATETIME(3) NULL,
  `checked` INT NOT NULL DEFAULT 0,
  `differences` JSON NULL,
  `error` VARCHAR(500) NULL,
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

-- Shops created since the first backfill are existing shops too: free for good.
INSERT INTO `shopsubscription` (`shopId`, `planId`, `status`, `source`)
SELECT s.`id`, p.`id`, 'active', 'legacy'
FROM `shop` s
JOIN `plan` p ON p.`code` = 'legacy_free'
WHERE NOT EXISTS (SELECT 1 FROM `shopsubscription` ss WHERE ss.`shopId` = s.`id`);

INSERT INTO `subscriptionevent` (`shopId`, `fromStatus`, `toStatus`, `fromPlanId`, `toPlanId`, `reason`, `actorType`)
SELECT ss.`shopId`, NULL, ss.`status`, NULL, ss.`planId`, 'backfill_legacy', 'system'
FROM `shopsubscription` ss
WHERE ss.`source` = 'legacy'
  AND NOT EXISTS (SELECT 1 FROM `subscriptionevent` e WHERE e.`shopId` = ss.`shopId`);

-- Lets one shop see billing while Stripe holds test keys. Off for every shop; the row
-- only says that no plan takes it away.
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'billing_test', 1 FROM `plan` p
ON DUPLICATE KEY UPDATE `planId` = `planfeature`.`planId`;
