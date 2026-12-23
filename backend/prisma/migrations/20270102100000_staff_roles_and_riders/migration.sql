-- Staff accounts: Owner, switch off, phone login, riders. Additive. See
-- docs/reference/staff-accounts.md.

-- One Owner per shop: 1 or NULL (never 0), so the unique key allows exactly one.
ALTER TABLE `user` ADD COLUMN `isOwner` TINYINT NULL;
-- The first admin of each shop becomes its Owner. Nobody's access changes.
UPDATE `user` u
  JOIN (SELECT `shopId`, MIN(`id`) AS `id` FROM `user` WHERE `role` = 'admin' GROUP BY `shopId`) f
    ON f.`id` = u.`id`
   SET u.`isOwner` = 1;
CREATE UNIQUE INDEX `User_shopId_isOwner_key` ON `user`(`shopId`, `isOwner`);

-- Switched off: cannot log in, every session ends. NULL = on.
ALTER TABLE `user` ADD COLUMN `disabledAt` DATETIME(3) NULL;
-- Invited and has not set a password yet.
ALTER TABLE `user` ADD COLUMN `invitePending` BOOLEAN NOT NULL DEFAULT false;
UPDATE `user` u
   SET u.`invitePending` = true
 WHERE u.`emailVerified` = false
   AND EXISTS (SELECT 1 FROM `authtoken` a WHERE a.`userId` = u.`id` AND a.`purpose` = 'staff_invite')
   AND NOT EXISTS (SELECT 1 FROM `refreshtoken` r WHERE r.`userId` = u.`id`);
-- A staff member who also delivers (the rider role always can).
ALTER TABLE `user` ADD COLUMN `canDeliver` BOOLEAN NOT NULL DEFAULT false;

-- A rider may have no email; they log in with the phone.
ALTER TABLE `user` MODIFY COLUMN `email` VARCHAR(191) NULL;
CREATE INDEX `User_phone_idx` ON `user`(`phone`);
CREATE UNIQUE INDEX `User_shopId_phone_key` ON `user`(`shopId`, `phone`);

-- The existing driver record, linked to a login. History stays on the driver.
ALTER TABLE `driver` ADD COLUMN `userId` INTEGER NULL;
CREATE UNIQUE INDEX `Driver_userId_key` ON `driver`(`userId`);
ALTER TABLE `driver` ADD CONSTRAINT `Driver_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- Every branch a driver works at (driver.outletId stays the first one).
CREATE TABLE `driveroutlet` (
    `driverId` INTEGER NOT NULL,
    `outletId` INTEGER NOT NULL,

    INDEX `driveroutlet_outletId_idx`(`outletId`),
    PRIMARY KEY (`driverId`, `outletId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `driveroutlet` ADD CONSTRAINT `driveroutlet_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `driver`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `driveroutlet` ADD CONSTRAINT `driveroutlet_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
INSERT INTO `driveroutlet` (`driverId`, `outletId`) SELECT `id`, `outletId` FROM `driver`;

-- The areas a driver covers. No rows in either table = every area.
CREATE TABLE `driverregion` (
    `driverId` INTEGER NOT NULL,
    `regionId` INTEGER NOT NULL,

    INDEX `driverregion_regionId_idx`(`regionId`),
    PRIMARY KEY (`driverId`, `regionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `driverregion` ADD CONSTRAINT `driverregion_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `driver`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `driverregion` ADD CONSTRAINT `driverregion_regionId_fkey` FOREIGN KEY (`regionId`) REFERENCES `region`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `driverzone` (
    `driverId` INTEGER NOT NULL,
    `zoneId` INTEGER NOT NULL,

    INDEX `driverzone_zoneId_idx`(`zoneId`),
    PRIMARY KEY (`driverId`, `zoneId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `driverzone` ADD CONSTRAINT `driverzone_driverId_fkey` FOREIGN KEY (`driverId`) REFERENCES `driver`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `driverzone` ADD CONSTRAINT `driverzone_zoneId_fkey` FOREIGN KEY (`zoneId`) REFERENCES `deliveryzone`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- The rider feature: off everywhere, on for the test shop only.
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'rider_accounts', 1 FROM `plan` p
WHERE NOT EXISTS (
  SELECT 1 FROM `planfeature` pf WHERE pf.`planId` = p.`id` AND pf.`featureKey` = 'rider_accounts'
);
INSERT IGNORE INTO `shopfeatureoverride` (`shopId`, `featureKey`, `enabled`, `note`)
SELECT s.`id`, 'rider_accounts', 1, 'Test shop: rider accounts and order offers' FROM `shop` s
WHERE s.`id` = 1 AND s.`subdomain` = 'testadmin';
