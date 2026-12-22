-- Deliveroo Picking: just-in-time orders, picking progress, "need more time",
-- and who collects a marketplace order. Additive. See
-- docs/integrations/deliveroo-retail.md.

-- STANDARD or JUST_IN_TIME, as Deliveroo sends it. NULL = it did not say.
ALTER TABLE `deliverooorder` ADD COLUMN `riderFlow` VARCHAR(16) NULL;
ALTER TABLE `deliverooorder` ADD COLUMN `prepareFor` DATETIME(3) NULL;
ALTER TABLE `deliverooorder` ADD COLUMN `riderEta` DATETIME(3) NULL;
-- Every rider has left with the order. Deliveroo then accepts it by itself.
ALTER TABLE `deliverooorder` ADD COLUMN `riderCollectedAt` DATETIME(3) NULL;
-- Minutes granted; Deliveroo allows one request per order.
ALTER TABLE `deliverooorder` ADD COLUMN `moreTimeMinutes` INTEGER NULL;
-- {"<Deliveroo item id>": true} for each item marked as picked.
ALTER TABLE `deliverooorder` ADD COLUMN `pickedJson` JSON NULL;

-- marketplace_courier, merchant_delivery or customer_pickup. NULL for orders
-- that arrived before this column (never recorded, so not guessed).
ALTER TABLE `channelorder` ADD COLUMN `handover` VARCHAR(24) NULL;
