-- noon.com marketplace (FBPI). Shipped OFF: the platform flag
-- NOON_MARKETPLACE_ENABLED and the per-shop feature 'noon_marketplace' (registry
-- default false) must both be on before anything runs. Additive only: new
-- tables and planfeature rows; nothing existing is altered or backfilled.
-- See docs/integrations/noon-marketplace.md.
--
-- REUSES the channel framework for orders, like Udora: every noon warehouse
-- mapped to an outlet gets an anchor channelconnection (provider 'noon',
-- externalLocationId '<projectCode>:<warehouseCode>', so the generated routingKey
-- binds one noon warehouse to at most one Requital outlet), and orders go through
-- channelinboundevent -> channelorder -> order with stock held on arrival.

-- One per shop. The service-account key file is stored encrypted
-- (common/crypto.ts) and never returned; keyIdLast4 is what the admin shows.
-- NULL = unknown / never happened for every timestamp.
CREATE TABLE `noonconnection` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `credentialsEnc` TEXT NULL,
    `keyIdLast4` VARCHAR(8) NULL,
    `projectCode` VARCHAR(64) NULL,
    -- JSON array of lowercase noon country codes, e.g. ["ae"] or ["ae","sa"].
    `countries` JSON NULL,
    -- Path token of this shop's webhook URL (only its SHA-256 is stored) and the
    -- API key noon sends back as a header (encrypted, shown once).
    `webhookTokenHash` CHAR(64) NULL,
    `webhookApiKeyEnc` TEXT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    -- 'connected' | 'credentials_rejected' | 'rate_limited'; NULL = never tested.
    `status` VARCHAR(32) NULL,
    `statusAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `throttledUntil` DATETIME(3) NULL,
    `rejectedAlertedAt` DATETIME(3) NULL,
    -- Prices: percent added to the Requital price (NULL = 0), per country JSON
    -- {"ae": 10, "sa": 0}; stock: units held back from noon (NULL = 0).
    `priceMarkup` JSON NULL,
    `stockBuffer` INTEGER NULL,
    `lastPriceSyncAt` DATETIME(3) NULL,
    `lastStockSyncAt` DATETIME(3) NULL,
    `lastStockReconcileAt` DATETIME(3) NULL,
    `lastOrderAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `noonconnection_shopId_key`(`shopId`),
    UNIQUE INDEX `noonconnection_webhookTokenHash_key`(`webhookTokenHash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `noonconnection` ADD CONSTRAINT `noonconnection_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- A noon warehouse of this shop's project, mapped to one outlet (NULL = not
-- mapped yet: nothing is synced to it and its orders are not imported).
CREATE TABLE `noonwarehouse` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `warehouseCode` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `name` VARCHAR(191) NULL,
    `countryCode` VARCHAR(8) NULL,
    `outletId` INTEGER NULL,
    `channelConnectionId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `noonwarehouse_shopId_warehouseCode_key`(`shopId`, `warehouseCode`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `noonwarehouse` ADD CONSTRAINT `noonwarehouse_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `noonwarehouse` ADD CONSTRAINT `noonwarehouse_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- "Sell on noon" per product (and variant). partnerSku is unique per shop.
-- reviewStatus mirrors GetContent: NULL never pushed, 'pending', 'live',
-- 'rejected', 'incomplete'.
CREATE TABLE `noonproduct` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `productId` INTEGER NOT NULL,
    `variantId` INTEGER NULL,
    `partnerSku` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `categoryCode` VARCHAR(128) NULL,
    `brand` VARCHAR(191) NULL,
    `barcode` VARCHAR(64) NULL,
    `attributes` JSON NULL,
    `skuParent` VARCHAR(64) NULL,
    `reviewStatus` VARCHAR(16) NULL,
    `rejectionReasons` JSON NULL,
    `lastPushedAt` DATETIME(3) NULL,
    `lastCheckedAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    -- What was last accepted by noon, so a sync sends only changes:
    -- {"ae": {"price": "120.00", "msrp": null}} and {"<warehouseCode>": 7}.
    `lastPushedPrice` JSON NULL,
    `lastPushedStock` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    -- variantId, or 0 for the product itself (written by the code): makes "one
    -- row per product or variant" a real unique key (a NULL variantId would not
    -- be). Not a generated column: MySQL refuses a CASCADE foreign key on the
    -- base column of a stored generated column.
    `variantKey` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `noonproduct_shopId_partnerSku_key`(`shopId`, `partnerSku`),
    UNIQUE INDEX `noonproduct_productId_variantKey_key`(`productId`, `variantKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `noonproduct` ADD CONSTRAINT `noonproduct_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `noonproduct` ADD CONSTRAINT `noonproduct_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- A noon FBPI order seen by Requital. One row per (shop, orderNr): the webhook's
-- dedupe. orderId NULL until imported. ackAt is when noon got our 200.
CREATE TABLE `noonorder` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `orderNr` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `orderId` INTEGER NULL,
    `channelOrderId` INTEGER NULL,
    `warehouseCode` VARCHAR(64) NULL,
    `countryCode` VARCHAR(8) NULL,
    -- 'received' | 'imported' | 'failed' | 'ignored'
    `state` VARCHAR(16) NOT NULL DEFAULT 'received',
    `ackAt` DATETIME(3) NULL,
    `importedAt` DATETIME(3) NULL,
    `estimatedShipBy` DATETIME(3) NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `lastError` VARCHAR(500) NULL,
    `slaAlertedAt` DATETIME(3) NULL,
    -- A staff cancel in Requital asks noon to mark the open items out of stock
    -- (UpdateOrder). Requested inside the cancel's own transaction, sent by the
    -- noon sweep; NULL = not requested / not sent.
    `cancelRequestedAt` DATETIME(3) NULL,
    `cancelSentAt` DATETIME(3) NULL,
    `cancelError` VARCHAR(500) NULL,
    -- Item-level marketplace facts (mp_item_nr, partner_sku, statuses), no customer data.
    `items` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `noonorder_shopId_orderNr_key`(`shopId`, `orderNr`),
    INDEX `noonorder_orderId_idx`(`orderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `noonorder` ADD CONSTRAINT `noonorder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Shipments we created for a noon order. integrationShipmentNr is ours, unique.
-- status: 'created' | 'cancelled' | 'failed'.
CREATE TABLE `noonshipment` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `noonOrderId` INTEGER NOT NULL,
    `integrationShipmentNr` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `courier` VARCHAR(64) NULL,
    `awbNr` VARCHAR(64) NULL,
    `status` VARCHAR(16) NOT NULL,
    `invoiceNr` VARCHAR(64) NULL,
    `invoiceUploadedAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `noonshipment_integrationShipmentNr_key`(`integrationShipmentNr`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `noonshipment` ADD CONSTRAINT `noonshipment_noonOrderId_fkey` FOREIGN KEY (`noonOrderId`) REFERENCES `noonorder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- What was pushed to noon and how it went (price, stock, product, order calls).
-- No credentials, no customer data. Pruned to the last 30 days.
CREATE TABLE `noonsynclog` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `ok` BOOLEAN NOT NULL,
    `itemCount` INTEGER NULL,
    `httpStatus` SMALLINT NULL,
    `detail` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `noonsynclog_shopId_createdAt_idx`(`shopId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- PLT-1: a planfeature row for the new key on every plan (entitled; the key's
-- own default OFF and the platform override decide).
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'noon_marketplace', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'noon_marketplace'
);
