-- Special price lists for the point of sale, such as VIP: a percent off, and own prices for
-- some products. A shop has none until its owner makes one.
CREATE TABLE `pospricelist` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `name` VARCHAR(60) NOT NULL,
  -- Taken off the normal price of everything without a price of its own.
  `percentOff` DECIMAL(5, 2) NOT NULL DEFAULT 0,
  -- May a cashier choose it, or only a manager?
  `cashierMayChoose` TINYINT(1) NOT NULL DEFAULT 0,
  `sortOrder` INT NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `pospricelist_shopId_name_key` (`shopId`, `name`),
  CONSTRAINT `pospricelist_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- In the shop's currency. No variant: every variant of the product.
CREATE TABLE `pospricelistprice` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `priceListId` INT NOT NULL,
  `productId` INT NOT NULL,
  `variantId` INT NULL,
  `price` DECIMAL(20, 6) NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `pospricelistprice_priceListId_productId_idx` (`priceListId`, `productId`),
  INDEX `pospricelistprice_productId_idx` (`productId`),
  INDEX `pospricelistprice_variantId_idx` (`variantId`),
  CONSTRAINT `pospricelistprice_priceListId_fkey` FOREIGN KEY (`priceListId`) REFERENCES `pospricelist` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pospricelistprice_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `product` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pospricelistprice_variantId_fkey` FOREIGN KEY (`variantId`) REFERENCES `productvariant` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Who always gets these prices. One list for a customer.
CREATE TABLE `pospricelistcustomer` (
  `customerId` INT NOT NULL,
  `priceListId` INT NOT NULL,
  `shopId` INT NOT NULL,
  PRIMARY KEY (`customerId`),
  INDEX `pospricelistcustomer_priceListId_idx` (`priceListId`),
  INDEX `pospricelistcustomer_shopId_idx` (`shopId`),
  CONSTRAINT `pospricelistcustomer_customerId_fkey` FOREIGN KEY (`customerId`) REFERENCES `customer` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pospricelistcustomer_priceListId_fkey` FOREIGN KEY (`priceListId`) REFERENCES `pospricelist` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `pospricelistcustomer_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `postab`
  ADD COLUMN `priceListId` INT NULL,
  -- customer (came with them) | staff (chosen by hand, stays when the customer changes)
  ADD COLUMN `priceListBy` VARCHAR(10) NULL,
  ADD INDEX `postab_priceListId_idx` (`priceListId`),
  ADD CONSTRAINT `postab_priceListId_fkey` FOREIGN KEY (`priceListId`) REFERENCES `pospricelist` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
