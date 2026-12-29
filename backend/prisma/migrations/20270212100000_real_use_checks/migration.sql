-- The web addresses of a shop where a shopper's browser drew the Google map without an
-- error. One row per address, told by the shop front (POST /public/:slug/maps-ok).
CREATE TABLE `mapsworking` (
  `shopId` INT NOT NULL,
  `host` VARCHAR(255) NOT NULL,
  `lastOkAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`shopId`, `host`),
  CONSTRAINT `mapsworking_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- An order that should have been paid online and was not, which somebody chose to go on
-- with. One row per order: who, when and why.
CREATE TABLE `orderunpaidok` (
  `orderId` INT NOT NULL,
  `shopId` INT NOT NULL,
  `reason` VARCHAR(300) NOT NULL,
  `userId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`),
  INDEX `orderunpaidok_shopId_idx` (`shopId`),
  INDEX `orderunpaidok_userId_idx` (`userId`),
  CONSTRAINT `orderunpaidok_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `orderunpaidok_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `orderunpaidok_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
