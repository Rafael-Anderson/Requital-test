-- Scan to Stock: AI document reading (Claude) with the Tesseract scanner as
-- the free fallback. Additive only.
--
-- 1. scansettings.aiScanningEnabled: the shop's own switch, default ON. A shop
--    with no scansettings row reads it as ON (the service default), so no
--    backfill is needed.
ALTER TABLE `scansettings` ADD COLUMN `aiScanningEnabled` TINYINT(1) NOT NULL DEFAULT 1;

-- 2. scanailimit: a per-shop monthly AI scan limit set by Requital staff. No
--    row = the platform default (SCAN_AI_MONTHLY_LIMIT_DEFAULT, else 100). A
--    separate table so the shop's own PATCH /scan/settings can never write it.
CREATE TABLE `scanailimit` (
    `shopId` INTEGER NOT NULL,
    `monthlyLimit` INTEGER NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedBy` INTEGER NULL,

    PRIMARY KEY (`shopId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `scanailimit` ADD CONSTRAINT `ScanAiLimit_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `scanailimit` ADD CONSTRAINT `ScanAiLimit_updatedBy_fkey` FOREIGN KEY (`updatedBy`) REFERENCES `platformadmin`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. scanaiusage: one row per scan that tried the AI reader. Holds NO document
--    content (no text, no image, no file name): only counts, the model, the
--    estimated cost and the outcome. NULL = unknown (pages of a PDF whose page
--    count could not be read, tokens of a call that never got an answer).
--    A row is written as 'pending' BEFORE the API call, under a lock on the
--    shop row, so two simultaneous scans cannot both slip under the limit.
CREATE TABLE `scanaiusage` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `userId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `model` VARCHAR(100) NOT NULL,
    `documentType` VARCHAR(16) NOT NULL,
    `pages` INTEGER NULL,
    `inputTokens` INTEGER NULL,
    `outputTokens` INTEGER NULL,
    `estimatedCostUsd` DECIMAL(12, 6) NULL,
    `outcome` VARCHAR(32) NOT NULL,
    `httpStatus` INTEGER NULL,
    `durationMs` INTEGER NULL,

    INDEX `ScanAiUsage_shopId_createdAt_idx`(`shopId`, `createdAt`),
    INDEX `ScanAiUsage_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `scanaiusage` ADD CONSTRAINT `ScanAiUsage_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `scanaiusage` ADD CONSTRAINT `ScanAiUsage_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
