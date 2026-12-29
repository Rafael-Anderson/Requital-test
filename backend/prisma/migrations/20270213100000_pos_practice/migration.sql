-- Practice mode at the point of sale. The practice of a shop is a hidden shop row of its
-- own, so every query that is scoped by shop keeps the two apart by itself: stock, orders,
-- order numbers, customers, kitchen and cash. NULL for every real shop.
ALTER TABLE `shop`
  ADD COLUMN `practiceOfShopId` INT NULL,
  ADD COLUMN `practiceKind` VARCHAR(16) NULL,
  ADD UNIQUE INDEX `Shop_practiceOfShopId_key` (`practiceOfShopId`),
  ADD CONSTRAINT `Shop_practiceOfShopId_fkey` FOREIGN KEY (`practiceOfShopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
