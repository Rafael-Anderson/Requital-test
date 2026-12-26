-- Whether the shop promises a delivery time at all. The three estimatedDeliveryTime
-- columns are NOT NULL DEFAULT 30/60/minutes, so a shop that never set them looked as
-- if it promised half an hour.
ALTER TABLE `shop`
  ADD COLUMN `showDeliveryTime` TINYINT(1) NOT NULL DEFAULT 0;

-- Only a person can have made these differ from the default, so that promise is theirs.
UPDATE `shop` SET `showDeliveryTime` = 1
 WHERE NOT (`estimatedDeliveryTimeFrom` = 30 AND `estimatedDeliveryTimeTo` = 60 AND `estimatedDeliveryTimeUnit` = 'minutes');
