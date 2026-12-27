-- One GUEST record per phone number per shop, and any number of accounts.
-- `guestSlot` is computed (1 for a record without a login, NULL for an account) and
-- a UNIQUE key ignores NULLs, so accounts no longer compete for a phone number with
-- each other or with the guest record. No existing row changes: every current pair
-- (shopId, phone) is already unique.
ALTER TABLE `customer`
  ADD COLUMN `guestSlot` TINYINT GENERATED ALWAYS AS (IF(`passwordHash` IS NULL, 1, NULL)) VIRTUAL;

CREATE UNIQUE INDEX `customer_shopId_phone_guestSlot_key` ON `customer` (`shopId`, `phone`, `guestSlot`);

DROP INDEX `Customer_shopId_phone_key` ON `customer`;
