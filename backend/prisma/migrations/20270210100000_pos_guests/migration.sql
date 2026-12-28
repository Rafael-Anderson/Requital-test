-- Guests of the point of sale: a QR code per table, a kiosk screen, and booking a table on
-- the website. Everything is off until the owner chooses it.
ALTER TABLE `possetting`
  -- off | menu (look only) | ask (staff say yes first) | direct (straight to the bill)
  ADD COLUMN `guestOrders` VARCHAR(10) NOT NULL DEFAULT 'off',
  ADD COLUMN `kioskOn` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `bookingOn` TINYINT(1) NOT NULL DEFAULT 0,
  -- Say yes to a booking by itself when a table is free.
  ADD COLUMN `bookingAuto` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `bookingMinutes` INT NOT NULL DEFAULT 90,
  ADD COLUMN `bookingMaxGuests` INT NOT NULL DEFAULT 8,
  ADD COLUMN `bookingDays` INT NOT NULL DEFAULT 30,
  ADD COLUMN `bookingNoticeMinutes` INT NOT NULL DEFAULT 60;

-- The categories guests see. None chosen: all of them.
CREATE TABLE `posguestcollection` (
  `shopId` INT NOT NULL,
  `collectionId` INT NOT NULL,
  PRIMARY KEY (`shopId`, `collectionId`),
  INDEX `posguestcollection_collectionId_idx` (`collectionId`),
  CONSTRAINT `posguestcollection_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posguestcollection_collectionId_fkey` FOREIGN KEY (`collectionId`) REFERENCES `collection` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `postable`
  -- What the QR code on this table carries. NULL: no code was made yet.
  ADD COLUMN `guestToken` VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  ADD COLUMN `bookable` TINYINT(1) NOT NULL DEFAULT 1,
  ADD UNIQUE INDEX `postable_guestToken_key` (`guestToken`);

-- The address the kiosk screens of a branch open.
CREATE TABLE `poskiosk` (
  `outletId` INT NOT NULL,
  `shopId` INT NOT NULL,
  `token` VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`outletId`),
  UNIQUE INDEX `poskiosk_token_key` (`token`),
  INDEX `poskiosk_shopId_idx` (`shopId`),
  CONSTRAINT `poskiosk_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `poskiosk_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- What guests sent themselves: an order from a table or the kiosk, or a call for staff.
-- It is not a bill: once accepted its items are on a `postab`.
CREATE TABLE `posguestorder` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  `source` VARCHAR(10) NOT NULL,
  `tableId` INT NULL,
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- order | bill (they want to pay) | help
  `kind` VARCHAR(10) NOT NULL,
  -- waiting | accepted | refused | done
  `status` VARCHAR(10) NOT NULL DEFAULT 'waiting',
  `itemsJson` JSON NULL,
  -- Which of the items could not be sold any more when it was accepted.
  `leftOutJson` JSON NULL,
  `total` DECIMAL(20, 6) NULL,
  `currency` CHAR(3) NOT NULL,
  `reason` VARCHAR(255) NULL,
  `tabId` INT NULL,
  -- Kiosk: the number the guest is called by, counted per branch and day.
  `day` DATE NULL,
  `number` INT NULL,
  `place` VARCHAR(10) NULL,
  `takeAway` TINYINT(1) NOT NULL DEFAULT 0,
  `handledByUserId` INT NULL,
  `handledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `posguestorder_shopId_clientKey_key` (`shopId`, `clientKey`),
  UNIQUE INDEX `posguestorder_outletId_day_number_key` (`outletId`, `day`, `number`),
  INDEX `posguestorder_shopId_outletId_status_idx` (`shopId`, `outletId`, `status`),
  INDEX `posguestorder_tableId_createdAt_idx` (`tableId`, `createdAt`),
  INDEX `posguestorder_tabId_idx` (`tabId`),
  INDEX `posguestorder_createdAt_idx` (`createdAt`),
  CONSTRAINT `posguestorder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posguestorder_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posguestorder_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `postable` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posguestorder_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `posbooking` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `outletId` INT NOT NULL,
  -- NULL: staff took it although no table was free, and still have to find one.
  `tableId` INT NULL,
  `clientKey` VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  -- For the guest's own page about this booking.
  `token` VARCHAR(40) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `startsAt` DATETIME(3) NOT NULL,
  `endsAt` DATETIME(3) NOT NULL,
  `guests` INT NOT NULL,
  -- Cleared 90 days after the visit.
  `name` VARCHAR(80) NULL,
  `phone` VARCHAR(30) NULL,
  `note` VARCHAR(255) NULL,
  -- waiting | confirmed | refused | cancelled | seated | no_show
  `status` VARCHAR(10) NOT NULL DEFAULT 'waiting',
  `source` VARCHAR(10) NOT NULL DEFAULT 'website',
  `language` CHAR(2) NOT NULL DEFAULT 'en',
  `tabId` INT NULL,
  `createdByUserId` INT NULL,
  `handledByUserId` INT NULL,
  `handledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `posbooking_shopId_clientKey_key` (`shopId`, `clientKey`),
  UNIQUE INDEX `posbooking_token_key` (`token`),
  INDEX `posbooking_shopId_outletId_startsAt_idx` (`shopId`, `outletId`, `startsAt`),
  INDEX `posbooking_shopId_phone_idx` (`shopId`, `phone`),
  INDEX `posbooking_startsAt_idx` (`startsAt`),
  CONSTRAINT `posbooking_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posbooking_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posbooking_tableId_fkey` FOREIGN KEY (`tableId`) REFERENCES `postable` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `posbooking_tabId_fkey` FOREIGN KEY (`tabId`) REFERENCES `postab` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Days on which the website takes no bookings: a private party, a holiday.
CREATE TABLE `posbookingclosed` (
  `outletId` INT NOT NULL,
  `day` DATE NOT NULL,
  `shopId` INT NOT NULL,
  PRIMARY KEY (`outletId`, `day`),
  INDEX `posbookingclosed_shopId_idx` (`shopId`),
  CONSTRAINT `posbookingclosed_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `posbookingclosed_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
