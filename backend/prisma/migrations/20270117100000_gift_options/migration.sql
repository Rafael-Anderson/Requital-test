-- Gifts at checkout, saved recipients and occasion reminders. Both switches start
-- off, so no shop changes until its owner turns one on.
ALTER TABLE `shop`
  ADD COLUMN `giftOptionsEnabled` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `occasionRemindersEnabled` TINYINT(1) NOT NULL DEFAULT 0;

-- What the buyer asked for. All 0 on every order that is not a gift.
ALTER TABLE `order`
  ADD COLUMN `isGift` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `giftHidePrices` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `giftHideSender` TINYINT(1) NOT NULL DEFAULT 0;

-- A person a signed-in customer sends to. They did not sign up themselves: only
-- what a delivery needs is kept, only the customer who saved them sees it.
CREATE TABLE `giftrecipient` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `customerId` INT NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `phone` VARCHAR(50) NOT NULL,
  `address` VARCHAR(500) NULL,
  `regionId` INT NULL,
  `area` VARCHAR(191) NULL,
  `latitude` DOUBLE NULL,
  `longitude` DOUBLE NULL,
  -- The last order sent to them, for "order again". May point at nothing.
  `lastOrderId` INT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `giftrecipient_customerId_shopId_idx` (`customerId`, `shopId`),
  KEY `giftrecipient_shopId_idx` (`shopId`),
  CONSTRAINT `giftrecipient_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE,
  CONSTRAINT `giftrecipient_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- A yearly date of a recipient. No year is asked for or kept.
CREATE TABLE `giftoccasion` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `recipientId` INT NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  `month` TINYINT NOT NULL,
  `day` TINYINT NOT NULL,
  `remind` TINYINT(1) NOT NULL DEFAULT 0,
  `remindDaysBefore` TINYINT NOT NULL DEFAULT 7,
  -- The year already written for. Claimed with one UPDATE, so nobody gets two.
  `remindedYear` SMALLINT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `giftoccasion_recipientId_idx` (`recipientId`),
  KEY `giftoccasion_shopId_remind_idx` (`shopId`, `remind`),
  CONSTRAINT `giftoccasion_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE,
  CONSTRAINT `giftoccasion_recipientId_fkey` FOREIGN KEY (`recipientId`) REFERENCES `giftrecipient` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- When a customer asked for reminders, and the token of the unsubscribe link. The
-- token can only stop reminders, and has to be sent again in every one of them.
CREATE TABLE `giftreminderconsent` (
  `customerId` INT NOT NULL,
  `shopId` INT NOT NULL,
  `token` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `wording` VARCHAR(255) NOT NULL,
  `grantedAt` DATETIME(3) NOT NULL,
  `withdrawnAt` DATETIME(3) NULL,
  PRIMARY KEY (`customerId`),
  UNIQUE KEY `giftreminderconsent_token_key` (`token`),
  KEY `giftreminderconsent_shopId_idx` (`shopId`),
  CONSTRAINT `giftreminderconsent_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE,
  CONSTRAINT `giftreminderconsent_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer` (`id`) ON DELETE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
