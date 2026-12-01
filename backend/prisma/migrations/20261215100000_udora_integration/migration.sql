-- Udora (Flowwow seller API) integration, feature key `udora_integration`, default
-- OFF for every shop. Additive: new tables only plus planfeature rows; nothing
-- existing is altered or backfilled.
--
-- REUSES the marketplace channel framework, exactly as Shopify does: one
-- channelconnection row per Requital shop (provider 'udora', externalLocationId =
-- the Udora shopId once the merchant picked it, so routingKey 'udora:<id>' binds a
-- Udora shop to at most one Requital shop; the API token encrypted in
-- `credentials`, the optional webhook signing secret encrypted in `webhookSecret`),
-- channelinboundevent as the durable webhook inbox with the webhook `uuid` as the
-- dedupe key (UNIQUE connectionId, eventId), channelorder as the order link,
-- channelitemmapping / channelunmappeditem for products. The tables below hold only
-- what is Udora specific. NULL = unknown everywhere.
--
-- udorastore       one row per Requital shop: which Udora shop, its currency, the
--                  per-shop webhook URL token (SHA-256 for routing, encrypted copy
--                  so the merchant can copy the URL again), the write-back switch
--                  (default OFF: read-only import), credential health and the
--                  once-per-24h rejected-credentials alert CAS, polling state.
-- udoraorderinfo   per imported order: Udora's ids and status, the delivery type,
--                  time type and window, courier info, per-line details (offerId,
--                  productId, price, discount %, the orderitem it became), the
--                  recipient name while Udora withholds the phone, photo URLs.
-- udorawriteback   accept / refuse / courierLeft / finish / photo write-backs:
--                  state, attempts, error ("Not synced to Udora" + Retry).
CREATE TABLE `udorastore` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `connectionId` INTEGER NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'disconnected',
    `udoraShopId` INTEGER NULL,
    `udoraShopName` VARCHAR(255) NULL,
    `currency` CHAR(3) NULL,
    `webhookTokenHash` CHAR(64) NULL,
    `webhookTokenEnc` TEXT NULL,
    `writeBackEnabled` BOOLEAN NOT NULL DEFAULT false,
    `credentialStatus` VARCHAR(16) NULL,
    `credentialStatusAt` DATETIME(3) NULL,
    `credentialAlertedAt` DATETIME(3) NULL,
    `connectedAt` DATETIME(3) NULL,
    `disconnectedAt` DATETIME(3) NULL,
    `lastSyncAt` DATETIME(3) NULL,
    `lastWebhookAt` DATETIME(3) NULL,
    `nextPollAt` DATETIME(3) NULL,
    `pollFailures` INTEGER NOT NULL DEFAULT 0,
    `lastError` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `udorastore_shopId_key`(`shopId`),
    UNIQUE INDEX `udorastore_webhookTokenHash_key`(`webhookTokenHash`),
    INDEX `udorastore_status_nextPollAt_idx`(`status`, `nextPollAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `udorastore` ADD CONSTRAINT `udorastore_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `udorastore` ADD CONSTRAINT `udorastore_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `channelconnection`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE `udoraorderinfo` (
    `channelOrderId` INTEGER NOT NULL,
    `shopId` INTEGER NOT NULL,
    `orderId` INTEGER NULL,
    `udoraOrderId` BIGINT NOT NULL,
    `udoraShopId` INTEGER NOT NULL,
    `udoraStatus` INTEGER NULL,
    `deliveryType` INTEGER NULL,
    `deliveryTimeType` INTEGER NULL,
    `deliveryFrom` DATETIME(3) NULL,
    `deliveryTo` DATETIME(3) NULL,
    `courierInfo` TEXT NULL,
    `recipientName` VARCHAR(191) NULL,
    `photoBeforeUrl` VARCHAR(1000) NULL,
    `photoAfterUrl` VARCHAR(1000) NULL,
    `sourceHost` VARCHAR(64) NULL,
    `lineDetails` JSON NULL,
    `contentHash` CHAR(64) NULL,
    `createdOnUdoraAt` DATETIME(3) NULL,
    `cancelledOnUdoraAt` DATETIME(3) NULL,
    `finishedOnUdoraAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `udoraorderinfo_orderId_key`(`orderId`),
    INDEX `udoraorderinfo_shopId_udoraOrderId_idx`(`shopId`, `udoraOrderId`),
    PRIMARY KEY (`channelOrderId`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `udoraorderinfo` ADD CONSTRAINT `udoraorderinfo_channelOrderId_fkey` FOREIGN KEY (`channelOrderId`) REFERENCES `channelorder`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `udoraorderinfo` ADD CONSTRAINT `udoraorderinfo_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `udorawriteback` (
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

    UNIQUE INDEX `udorawriteback_orderId_kind_key`(`orderId`, `kind`),
    INDEX `udorawriteback_status_nextAttemptAt_idx`(`status`, `nextAttemptAt`),
    INDEX `udorawriteback_shopId_idx`(`shopId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `udorawriteback` ADD CONSTRAINT `udorawriteback_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `udorawriteback` ADD CONSTRAINT `udorawriteback_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- PLT-1: every plan carries a planfeature row for every registered key. Entitled
-- on every plan; the key's own default (OFF) and the platform override decide.
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'udora_integration', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'udora_integration'
);
