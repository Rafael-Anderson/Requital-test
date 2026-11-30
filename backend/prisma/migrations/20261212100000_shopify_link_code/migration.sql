-- Shopify App Store install flow (2026-11-30). Additive only.
--
-- A merchant now installs Requital from the Shopify App Store (Shopify managed
-- installation) and the store is LINKED to a Requital shop from the embedded
-- App Home with a one-time code that a Requital admin generated in Requital.
-- Nothing links a Shopify store to a shop without that staff-issued code.
--
-- Only the SHA-256 of the code is stored. A code is single use (usedAt, claimed
-- by a compare-and-swap in the same transaction that writes the connection) and
-- short lived (expiresAt). usedByDomain records which store consumed it.

CREATE TABLE `shopifylinkcode` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `userId` INTEGER NOT NULL,
    `outletId` INTEGER NOT NULL,
    `codeHash` CHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `usedAt` DATETIME(3) NULL,
    `usedByDomain` VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `shopifylinkcode_codeHash_key`(`codeHash`),
    INDEX `shopifylinkcode_shopId_idx`(`shopId`),
    INDEX `shopifylinkcode_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `shopifylinkcode` ADD CONSTRAINT `shopifylinkcode_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
