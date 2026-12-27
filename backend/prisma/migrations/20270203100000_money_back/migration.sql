-- What was really received for an order (card or cash, without gift card and store credit),
-- written once, when the payment lands or just before the first edit or cancel after it.
-- NULL means it was never recorded: such an order shows nothing owed back.
-- paymentSessionAmount is what the customer was asked to pay at the gateway.
ALTER TABLE `order`
  ADD COLUMN `paidAmount` DECIMAL(20, 3) NULL,
  ADD COLUMN `paymentSessionAmount` DECIMAL(20, 3) NULL;

-- Money given back because the order now costs less than was paid (edited down or cancelled).
-- A return keeps its own row in orderreturn. status: sending, pending, completed, failed, manual.
CREATE TABLE `ordermoneyback` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `orderId` INT NOT NULL,
  `amount` DECIMAL(20, 3) NOT NULL,
  `currency` VARCHAR(3) NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `refundKey` VARCHAR(64) NOT NULL,
  `providerReference` VARCHAR(191) NULL,
  `note` VARCHAR(500) NULL,
  `staffUserId` INT NOT NULL,
  `staffName` VARCHAR(191) NOT NULL,
  `triedAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `ordermoneyback_refundKey_key` (`refundKey`),
  KEY `ordermoneyback_orderId_idx` (`orderId`),
  KEY `ordermoneyback_shopId_idx` (`shopId`),
  CONSTRAINT `ordermoneyback_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `ordermoneyback_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Can this discount be used together with another one? 1 for every discount that exists, which
-- is how they have always worked (an automatic discount and a typed code both apply).
ALTER TABLE `discount`
  ADD COLUMN `combinable` BOOLEAN NOT NULL DEFAULT true;
