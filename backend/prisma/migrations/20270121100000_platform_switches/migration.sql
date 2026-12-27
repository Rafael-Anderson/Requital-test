-- Switches for the whole platform, set by Requital staff in Platform admin > Settings.
-- No row means off, and no row is written here: a deploy never turns anything on.
CREATE TABLE `platformswitch` (
  `name` VARCHAR(64) NOT NULL,
  `enabled` BOOLEAN NOT NULL,
  -- platformadmin id. No foreign key, so a removed admin's change stays readable.
  `updatedBy` INT NULL,
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4;

-- Lets one shop turn Arabic on before the shopper texts are approved. Off for every
-- shop by default; the row only says that no plan takes it away.
INSERT INTO `planfeature` (`planId`, `featureKey`, `entitled`)
SELECT p.`id`, 'arabic_early_access', 1 FROM `plan` p
ON DUPLICATE KEY UPDATE `planId` = `planfeature`.`planId`;
