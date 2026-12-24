-- Where a rider is while a picked up delivery is under way. One row per rider and only
-- the newest place: no route and no history. The row goes when the delivery ends and is
-- never kept for more than an hour (rider-location.service.ts).
CREATE TABLE `driverlocation` (
    `driverId` INTEGER NOT NULL,
    `shopId` INTEGER NOT NULL,
    -- The rider's signed-in session: signing out ends it.
    `sessionId` VARCHAR(191) NOT NULL,
    -- SHA-256 of the key the phone reports with. It opens nothing else.
    `keyHash` CHAR(64) NOT NULL,
    `lat` DECIMAL(9, 6) NULL,
    `lng` DECIMAL(9, 6) NULL,
    `accuracy` INTEGER NULL,
    `at` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `driverlocation_keyHash_key`(`keyHash`),
    INDEX `driverlocation_shopId_idx`(`shopId`),
    PRIMARY KEY (`driverId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `driverlocation` ADD CONSTRAINT `driverlocation_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `driver`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `driverlocation` ADD CONSTRAINT `driverlocation_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
