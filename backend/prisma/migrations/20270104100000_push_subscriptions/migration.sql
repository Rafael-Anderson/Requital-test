-- A phone that asked for notifications. One row per signed-in session (a device),
-- so signing out, or being signed out, ends its notifications. `subscription` is
-- encrypted: whoever holds the address and keys can write to that phone.
CREATE TABLE `pushsubscription` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `userId` INTEGER NOT NULL,
    -- refreshtoken.familyId
    `sessionId` VARCHAR(191) NOT NULL,
    `endpointHash` CHAR(64) NOT NULL,
    `subscription` TEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `pushsubscription_endpointHash_key`(`endpointHash`),
    INDEX `pushsubscription_sessionId_idx`(`sessionId`),
    INDEX `pushsubscription_userId_idx`(`userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `pushsubscription` ADD CONSTRAINT `pushsubscription_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `pushsubscription` ADD CONSTRAINT `pushsubscription_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
