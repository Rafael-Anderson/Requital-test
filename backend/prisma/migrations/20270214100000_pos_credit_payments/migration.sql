-- Gift cards and store credit as payment at the till. The card a payment was taken from,
-- so it can be put back or written on the order.
ALTER TABLE `pospayment`
  ADD COLUMN `giftCardId` INT NULL,
  ADD CONSTRAINT `pospayment_giftCardId_fkey` FOREIGN KEY (`giftCardId`) REFERENCES `giftcard` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
-- One refund can go back in parts: to the drawer, to the gift card and to store credit.
ALTER TABLE `pospayment` ADD UNIQUE INDEX `pospayment_returnId_method_key` (`returnId`, `method`);
ALTER TABLE `pospayment` DROP INDEX `pospayment_returnId_key`;
