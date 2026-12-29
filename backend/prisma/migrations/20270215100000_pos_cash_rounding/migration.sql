-- The smallest coin the shop gives and takes. NULL: cash is not rounded.
ALTER TABLE `possetting`
  ADD COLUMN `cashRounding` DECIMAL(6, 3) NULL;

-- What rounding added to (or took off) the cash that changed hands. `amount` stays the
-- part of the bill that was settled, so cash in the drawer is amount + roundingAmount.
-- NULL: not rounded.
ALTER TABLE `pospayment`
  ADD COLUMN `roundingAmount` DECIMAL(20, 3) NULL AFTER `changeGiven`;
