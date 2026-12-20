-- Deliveroo Retail Platform Suite (Picking, Catalogue, rider status) and the
-- sandbox / production split. Additive only. Nothing here turns Deliveroo on:
-- the per-shop features 'marketplace_channels' and 'deliveroo_sandbox' (both
-- default OFF) and the platform setting DELIVEROO_ENVIRONMENT (default sandbox)
-- decide. See docs/integrations/deliveroo-retail.md.

-- Which Deliveroo API suite a connection uses. NULL = the original Partner
-- Platform Order API flow (kept for connections made before this); 'retail' =
-- Picking API orders and the Catalogue API.
ALTER TABLE `channelconnection` ADD COLUMN `apiSuite` VARCHAR(16) NULL;

-- One row per Deliveroo order Requital has seen through the Picking webhook:
-- what the generic channel tables do not keep. itemsJson holds only Deliveroo's
-- own order-item ids, our PLU, quantity and name (needed to remove or substitute
-- an item); no customer data. Rider first name only.
CREATE TABLE `deliverooorder` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `connectionId` INTEGER NOT NULL,
    `environment` VARCHAR(16) NOT NULL,
    `externalOrderId` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `displayId` VARCHAR(64) NULL,
    `status` VARCHAR(32) NULL,
    `itemsJson` JSON NULL,
    `remakeParentId` VARCHAR(191) NULL,
    `startPickingAt` DATETIME(3) NULL,
    `startPickingError` VARCHAR(255) NULL,
    `riderStatus` VARCHAR(48) NULL,
    `riderFirstName` VARCHAR(64) NULL,
    `riderUpdatedAt` DATETIME(3) NULL,
    `lastEventAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `deliverooorder_connectionId_externalOrderId_key`(`connectionId`, `externalOrderId`),
    INDEX `deliverooorder_environment_externalOrderId_idx`(`environment`, `externalOrderId`),
    INDEX `deliverooorder_shopId_idx`(`shopId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `deliverooorder` ADD CONSTRAINT `deliverooorder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `deliverooorder` ADD CONSTRAINT `deliverooorder_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `channelconnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Rider, menu and catalogue webhooks (these carry no location id, so they do
-- not go through the channel inbox). One row per verified delivery: the
-- dedupe key and a minimal summary (no customer data, no rider contact data).
-- shopId NULL = verified but matched to no shop (ignored).
CREATE TABLE `deliverooevent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `environment` VARCHAR(16) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `eventId` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
    `eventType` VARCHAR(64) NULL,
    `shopId` INTEGER NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'received',
    `reason` VARCHAR(191) NULL,
    `summaryJson` JSON NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `processedAt` DATETIME(3) NULL,

    UNIQUE INDEX `deliverooevent_environment_kind_eventId_key`(`environment`, `kind`, `eventId`),
    INDEX `deliverooevent_status_receivedAt_idx`(`status`, `receivedAt`),
    INDEX `deliverooevent_shopId_receivedAt_idx`(`shopId`, `receivedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `deliverooevent` ADD CONSTRAINT `deliverooevent_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Catalogue sync state per connection: the stable catalogue id, what was last
-- pushed (hashes, so only changes are sent), the open upload and the last error.
CREATE TABLE `deliveroocatalogue` (
    `connectionId` INTEGER NOT NULL,
    `shopId` INTEGER NOT NULL,
    `environment` VARCHAR(16) NOT NULL,
    `catalogueId` VARCHAR(64) NOT NULL,
    `itemCount` INTEGER NULL,
    `lastCatalogueHash` CHAR(64) NULL,
    `lastUploadId` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    `lastUploadStatus` VARCHAR(32) NULL,
    `lastUploadAt` DATETIME(3) NULL,
    `lastListingsAt` DATETIME(3) NULL,
    `lastAvailabilityHash` CHAR(64) NULL,
    `lastAvailabilityAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `lastErrorAt` DATETIME(3) NULL,
    `syncRequestedAt` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `deliveroocatalogue_environment_lastUploadId_key`(`environment`, `lastUploadId`),
    INDEX `deliveroocatalogue_shopId_idx`(`shopId`),
    PRIMARY KEY (`connectionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `deliveroocatalogue` ADD CONSTRAINT `deliveroocatalogue_connectionId_fkey` FOREIGN KEY (`connectionId`) REFERENCES `channelconnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `deliveroocatalogue` ADD CONSTRAINT `deliveroocatalogue_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- PLT-1: a planfeature row for the new key on every plan (entitled; the key's
-- own default OFF and the platform override decide).
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'deliveroo_sandbox', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'deliveroo_sandbox'
);
