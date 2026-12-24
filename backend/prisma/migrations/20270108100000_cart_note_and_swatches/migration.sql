-- The note a shopper writes in the cart. NULL = no note (every order so far).
ALTER TABLE `order` ADD COLUMN `cartNote` VARCHAR(500) NULL;

-- The colour a merchant picks for an option value ("Red"), as #rrggbb, for the
-- product page's colour circles. NULL = no colour chosen.
ALTER TABLE `productoptionvalue` ADD COLUMN `color` CHAR(7) NULL;
