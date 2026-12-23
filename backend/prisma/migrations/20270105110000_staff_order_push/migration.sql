-- When the shop's staff were told about a new order on their phones. Set once per
-- order. NULL on every existing order: they are too old to be announced.
ALTER TABLE `order` ADD COLUMN `staffPushedAt` DATETIME(3) NULL;
