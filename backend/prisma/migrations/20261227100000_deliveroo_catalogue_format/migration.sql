-- Deliveroo catalogue format fixes and the start_picking retry. Additive, plus
-- one corrected value: the catalogue id. See docs/integrations/deliveroo-retail.md.

-- Deliveroo allows only letters, digits, spaces and underscores in a catalogue
-- id. Every id with a hyphen was refused, so no accepted catalogue is lost.
-- The hash is cleared so the next sync sends the corrected document.
UPDATE `deliveroocatalogue`
   SET `catalogueId` = CONCAT('requital_', `shopId`), `lastCatalogueHash` = NULL
 WHERE `catalogueId` = CONCAT('requital-', `shopId`);

-- What the last upload held, in order (Deliveroo names an item by its position),
-- what was left out and why, and Deliveroo's last answer in plain language.
ALTER TABLE `deliveroocatalogue` ADD COLUMN `sentItemsJson` JSON NULL;
ALTER TABLE `deliveroocatalogue` ADD COLUMN `skippedItemsJson` JSON NULL;
ALTER TABLE `deliveroocatalogue` ADD COLUMN `problemsJson` JSON NULL;
-- The listing request (which items a site shows) is asynchronous too.
ALTER TABLE `deliveroocatalogue` ADD COLUMN `lastListingHash` CHAR(64) NULL;
ALTER TABLE `deliveroocatalogue` ADD COLUMN `lastListingId` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL;
ALTER TABLE `deliveroocatalogue` ADD COLUMN `lastListingStatus` VARCHAR(32) NULL;
CREATE INDEX `deliveroocatalogue_lastListingId_idx` ON `deliveroocatalogue`(`lastListingId`);

-- When to call start_picking again. NULL = nothing to retry.
ALTER TABLE `deliverooorder` ADD COLUMN `startPickingRetryAt` DATETIME(3) NULL;
ALTER TABLE `deliverooorder` ADD COLUMN `startPickingAttempts` INTEGER NOT NULL DEFAULT 0;
CREATE INDEX `deliverooorder_startPickingRetryAt_idx` ON `deliverooorder`(`startPickingRetryAt`);

-- The merchant's own Deliveroo cover image. No row or NULL = the one Requital
-- makes from the shop's branding.
CREATE TABLE `deliveroosetting` (
    `shopId` INTEGER NOT NULL,
    `coverImageUrl` VARCHAR(500) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`shopId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `deliveroosetting` ADD CONSTRAINT `deliveroosetting_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
