-- Shopify integration (feature key `shopify_integration`, default OFF). Additive:
-- new tables only plus planfeature rows; nothing existing is altered or backfilled.
--
-- The integration REUSES the marketplace channel framework: one channelconnection
-- row per Requital shop (provider 'shopify', externalLocationId = the store's
-- myshopify domain, tokens encrypted in `credentials`), channelinboundevent as the
-- durable webhook inbox and the X-Shopify-Webhook-Id dedupe (UNIQUE connectionId,
-- eventId), channelorder as the order link (state 'imported'), channelitemmapping
-- and channelunmappeditem for products. The tables below hold only what is
-- Shopify-specific.
--
-- shopifystore        one row per Requital shop: the store, its status, granted
--                     scopes, token expiries (tokens themselves live encrypted in
--                     channelconnection.credentials), the merchant setting, the
--                     backfill progress and the once-per-24h re-auth alert CAS.
-- shopifyoauthstate   single-use OAuth state, stored as a SHA-256 of the nonce,
--                     bound to the shop, the staff user and the store domain.
-- shopifyorderinfo    per imported order: Shopify's own ids, name, financial
--                     status, note attributes, per-line details (Shopify line id,
--                     item id, image, the orderitem it became) and the "updated
--                     in Shopify" marker. NULL = unknown.
-- shopifycustomer     which Requital customer a Shopify customer resolved to, and
--                     whether the import created it (customers/redact).
-- shopifywriteback    fulfilment and cancel write-backs: state, attempts, error.
CREATE TABLE `shopifystore` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `connectionId` INTEGER NULL,
    `shopDomain` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `shopName` VARCHAR(255) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'disconnected',
    `scopes` VARCHAR(500) NULL,
    `accessTokenExpiresAt` DATETIME(3) NULL,
    `refreshTokenExpiresAt` DATETIME(3) NULL,
    `refreshClaimedAt` DATETIME(3) NULL,
    `refreshClaimToken` CHAR(32) NULL,
    `connectedAt` DATETIME(3) NULL,
    `disconnectedAt` DATETIME(3) NULL,
    `lastSyncAt` DATETIME(3) NULL,
    `notifyCustomerOnFulfil` BOOLEAN NOT NULL DEFAULT false,
    `backfillStatus` VARCHAR(16) NULL,
    `backfillCursor` VARCHAR(1000) NULL,
    `backfillSince` DATETIME(3) NULL,
    `backfillImported` INTEGER NOT NULL DEFAULT 0,
    `backfillSkipped` INTEGER NOT NULL DEFAULT 0,
    `backfillFailed` INTEGER NOT NULL DEFAULT 0,
    `backfillStartedAt` DATETIME(3) NULL,
    `backfillFinishedAt` DATETIME(3) NULL,
    `backfillNextAt` DATETIME(3) NULL,
    `backfillError` VARCHAR(500) NULL,
    `reauthAlertedAt` DATETIME(3) NULL,
    `redactedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shopifystore_shopId_key`(`shopId`),
    INDEX `shopifystore_shopDomain_idx`(`shopDomain`),
    INDEX `shopifystore_backfillStatus_idx`(`backfillStatus`, `backfillNextAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `shopifystore` ADD CONSTRAINT `shopifystore_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `shopifystore` ADD CONSTRAINT `shopifystore_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `channelconnection`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `shopifyoauthstate` (
    `stateHash` CHAR(64) NOT NULL,
    `shopId` INTEGER NOT NULL,
    `userId` INTEGER NOT NULL,
    `outletId` INTEGER NOT NULL,
    `shopDomain` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `shopifyoauthstate_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`stateHash`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `shopifyoauthstate` ADD CONSTRAINT `shopifyoauthstate_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `shopifyorderinfo` (
    `channelOrderId` INTEGER NOT NULL,
    `shopId` INTEGER NOT NULL,
    `orderId` INTEGER NULL,
    `shopifyOrderGid` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `orderName` VARCHAR(64) NULL,
    `financialStatus` VARCHAR(32) NULL,
    `fulfillmentStatus` VARCHAR(32) NULL,
    `gatewayNames` VARCHAR(500) NULL,
    `noteAttributes` JSON NULL,
    `lineDetails` JSON NULL,
    `shopifyCustomerId` VARCHAR(64) NULL,
    `contentHash` CHAR(64) NULL,
    `shopifyUpdatedAt` DATETIME(3) NULL,
    `updatedInShopifyAt` DATETIME(3) NULL,
    `cancelledInShopifyAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shopifyorderinfo_orderId_key`(`orderId`),
    INDEX `shopifyorderinfo_shopId_customer_idx`(`shopId`, `shopifyCustomerId`),
    PRIMARY KEY (`channelOrderId`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `shopifyorderinfo` ADD CONSTRAINT `shopifyorderinfo_channelOrderId_fkey` FOREIGN KEY (`channelOrderId`) REFERENCES `channelorder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `shopifyorderinfo` ADD CONSTRAINT `shopifyorderinfo_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `shopifycustomer` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `connectionId` INTEGER NOT NULL,
    `shopifyCustomerId` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `customerId` INTEGER NOT NULL,
    `createdByImport` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shopifycustomer_connection_customer_key`(`connectionId`, `shopifyCustomerId`),
    INDEX `shopifycustomer_customerId_idx`(`customerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `shopifycustomer` ADD CONSTRAINT `shopifycustomer_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `shopifycustomer` ADD CONSTRAINT `shopifycustomer_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `channelconnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `shopifycustomer` ADD CONSTRAINT `shopifycustomer_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `shopifywriteback` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `orderId` INTEGER NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `options` JSON NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAttemptAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lockedAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `syncedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shopifywriteback_orderId_kind_key`(`orderId`, `kind`),
    INDEX `shopifywriteback_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
    INDEX `shopifywriteback_shopId_idx`(`shopId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `shopifywriteback` ADD CONSTRAINT `shopifywriteback_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `shopifywriteback` ADD CONSTRAINT `shopifywriteback_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- PLT-1: every plan carries a planfeature row for every registered key. Entitled
-- on every plan; the key's own default (OFF) and the platform override decide.
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'shopify_integration', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'shopify_integration'
);
