-- Sending an order to the shop's own riders. Additive. See
-- docs/reference/order-offers.md.

-- Online / offline is the rider's own switch.
ALTER TABLE `driver` ADD COLUMN `isOnline` BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE `driver` ADD COLUMN `onlineChangedAt` DATETIME(3) NULL;
ALTER TABLE `driver` ADD COLUMN `lastSeenAt` DATETIME(3) NULL;

-- "Ready to leave": set by staff on an order in preparation. Not a status.
ALTER TABLE `order` ADD COLUMN `readyAt` DATETIME(3) NULL;

-- Shop-wide row: scopeKey 0. Branch override: scopeKey = outletId, a NULL column
-- means "same as the shop". No row = the defaults in riders/rider-settings.ts.
CREATE TABLE `ridersetting` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `outletId` INTEGER NULL,
    `scopeKey` INTEGER NOT NULL DEFAULT 0,
    `defaultMode` VARCHAR(10) NULL,
    `acceptEnabled` BOOLEAN NULL,
    `sendAutomatically` BOOLEAN NULL,
    `acceptSeconds` INTEGER NULL,
    `ifNobody` VARCHAR(10) NULL,
    `maxRounds` INTEGER NULL,
    `maxActiveOrders` INTEGER NULL,
    `declineReasonRequired` BOOLEAN NULL,
    `canHandBack` BOOLEAN NULL,
    `proof` VARCHAR(20) NULL,
    `scheduledLeadMinutes` INTEGER NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ridersetting_shopId_scopeKey_key`(`shopId`, `scopeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `ridersetting` ADD CONSTRAINT `ridersetting_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `ridersetting` ADD CONSTRAINT `ridersetting_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- One row per time staff (or the shop's automatic sending) sends an order.
-- status: waiting (sends itself at sendAt), open, accepted, expired, cancelled.
-- activeOrderId = orderId while waiting or open, else NULL: UNIQUE, so an order
-- is never on offer twice.
CREATE TABLE `orderoffer` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `outletId` INTEGER NOT NULL,
    `orderId` INTEGER NOT NULL,
    `activeOrderId` INTEGER NULL,
    `mode` VARCHAR(10) NOT NULL,
    `status` VARCHAR(10) NOT NULL,
    `round` INTEGER NOT NULL DEFAULT 1,
    `maxRounds` INTEGER NOT NULL DEFAULT 1,
    `ifNobody` VARCHAR(10) NOT NULL,
    `acceptSeconds` INTEGER NOT NULL,
    `proof` VARCHAR(20) NOT NULL,
    `sendAt` DATETIME(3) NULL,
    `expiresAt` DATETIME(3) NULL,
    `acceptedDriverId` INTEGER NULL,
    `acceptedAt` DATETIME(3) NULL,
    `runId` INTEGER NULL,
    -- Why staff should look: nobody | handed_back | failed. NULL = nothing to do.
    `attention` VARCHAR(20) NULL,
    `createdByUserId` INTEGER NULL,
    `closedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `orderoffer_activeOrderId_key`(`activeOrderId`),
    INDEX `orderoffer_orderId_idx`(`orderId`),
    INDEX `orderoffer_runId_idx`(`runId`),
    INDEX `orderoffer_shopId_attention_idx`(`shopId`, `attention`),
    INDEX `orderoffer_status_expiresAt_idx`(`status`, `expiresAt`),
    INDEX `orderoffer_status_sendAt_idx`(`status`, `sendAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `orderoffer` ADD CONSTRAINT `orderoffer_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `orderoffer` ADD CONSTRAINT `orderoffer_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Who was asked. status: offered, declined, accepted, missed.
CREATE TABLE `orderofferdriver` (
    `offerId` INTEGER NOT NULL,
    `driverId` INTEGER NOT NULL,
    `status` VARCHAR(10) NOT NULL DEFAULT 'offered',
    `reason` VARCHAR(255) NULL,
    `respondedAt` DATETIME(3) NULL,

    INDEX `orderofferdriver_driverId_status_idx`(`driverId`, `status`),
    PRIMARY KEY (`offerId`, `driverId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `orderofferdriver` ADD CONSTRAINT `orderofferdriver_offerId_fkey` FOREIGN KEY (`offerId`) REFERENCES `orderoffer`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `orderofferdriver` ADD CONSTRAINT `orderofferdriver_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `driver`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Cash a driver handed in. expected = what the closed deliveries say.
CREATE TABLE `drivercashhandover` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `driverId` INTEGER NOT NULL,
    `outletId` INTEGER NULL,
    `currency` VARCHAR(3) NOT NULL,
    `expected` DECIMAL(12, 3) NOT NULL,
    `received` DECIMAL(12, 3) NOT NULL,
    `note` VARCHAR(255) NULL,
    `receivedByUserId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `drivercashhandover_shopId_driverId_idx`(`shopId`, `driverId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `drivercashhandover` ADD CONSTRAINT `drivercashhandover_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `drivercashhandover` ADD CONSTRAINT `drivercashhandover_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `driver`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- 1 = the driver still has this stop's cash, 0 = handed in, NULL = no cash, or
-- delivered before this was recorded (unknown, never counted as held).
ALTER TABLE `deliveryrunstop` ADD COLUMN `cashHeld` BOOLEAN NULL;
ALTER TABLE `deliveryrunstop` ADD COLUMN `cashHandoverId` INTEGER NULL;
CREATE INDEX `deliveryrunstop_shopId_cashHeld_idx` ON `deliveryrunstop`(`shopId`, `cashHeld`);
