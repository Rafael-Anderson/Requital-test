-- An online order that is not paid yet is not an order. 0 for every order that
-- already exists: nothing about them changes.
ALTER TABLE `order`
  ADD COLUMN `awaitingPayment` TINYINT(1) NOT NULL DEFAULT 0,
  -- When its payment turned it into an order. NULL for every other order.
  ADD COLUMN `onlinePaidAt` DATETIME(3) NULL;
CREATE INDEX `order_shopId_onlinePaidAt_idx` ON `order` (`shopId`, `onlinePaidAt`);

-- What one unpaid attempt holds, and what the payment company last said about it.
CREATE TABLE `unpaidorder` (
  `orderId` INT NOT NULL,
  `shopId` INT NOT NULL,
  -- Stock, time slot, discount use and balances are kept until then.
  `holdUntil` DATETIME(3) NOT NULL,
  `lastCheckedAt` DATETIME(3) NULL,
  `releasedAt` DATETIME(3) NULL,
  -- The shopper started again: an old approval must not be collected.
  `replacedAt` DATETIME(3) NULL,
  -- It can never be paid any more: stop asking.
  `settledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`orderId`),
  INDEX `unpaidorder_settledAt_holdUntil_idx` (`settledAt`, `holdUntil`),
  INDEX `unpaidorder_shopId_idx` (`shopId`),
  CONSTRAINT `unpaidorder_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `unpaidorder_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `abandonedcart`
  -- The unpaid order this cart was last sent to pay for.
  ADD COLUMN `unpaidOrderId` INT NULL,
  ADD COLUMN `unpaidAt` DATETIME(3) NULL,
  ADD COLUMN `whatsappOpenedAt` DATETIME(3) NULL;
CREATE INDEX `abandonedcart_unpaidOrderId_idx` ON `abandonedcart` (`unpaidOrderId`);
ALTER TABLE `abandonedcart` ADD CONSTRAINT `abandonedcart_unpaidOrderId_fkey` FOREIGN KEY (`unpaidOrderId`) REFERENCES `order` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
-- One order can end more than one cart of the same person (two devices).
CREATE INDEX `abandonedcart_recoveredOrderId_idx` ON `abandonedcart` (`recoveredOrderId`);
DROP INDEX `AbandonedCart_recoveredOrderId_key` ON `abandonedcart`;
