-- Item changes Deliveroo confirmed (a removed, reduced or replaced item) are
-- applied to the Requital order. Additive. See
-- docs/integrations/deliveroo-retail.md, "Item changes".

-- The order's lines and total as Deliveroo last sent them (no customer data).
-- NULL = nothing recorded since this migration.
ALTER TABLE `deliverooorder` ADD COLUMN `snapshotJson` JSON NULL;
-- Goes up by one each time the snapshot changes; appliedVersion is the one the
-- Requital order matches. Different = a change still has to be applied.
ALTER TABLE `deliverooorder` ADD COLUMN `snapshotVersion` INTEGER NOT NULL DEFAULT 0;
ALTER TABLE `deliverooorder` ADD COLUMN `appliedVersion` INTEGER NOT NULL DEFAULT 0;
ALTER TABLE `deliverooorder` ADD COLUMN `snapshotAt` DATETIME(3) NULL;
-- Deliveroo gives a changed item a new id. A payload naming one of these old
-- ids is older than what is stored and is ignored.
ALTER TABLE `deliverooorder` ADD COLUMN `retiredIdsJson` JSON NULL;
-- Deliveroo's own updated_at of the stored snapshot, when it sent one.
ALTER TABLE `deliverooorder` ADD COLUMN `upstreamUpdatedMs` BIGINT NULL;
-- Deliveroo's answer to a change was lost: read the order back.
ALTER TABLE `deliverooorder` ADD COLUMN `readBack` BOOLEAN NOT NULL DEFAULT false;
-- When to try again (NULL = nothing to do), and why the last try did not work.
ALTER TABLE `deliverooorder` ADD COLUMN `syncRetryAt` DATETIME(3) NULL;
ALTER TABLE `deliverooorder` ADD COLUMN `syncError` VARCHAR(255) NULL;
CREATE INDEX `deliverooorder_syncRetryAt_idx` ON `deliverooorder`(`syncRetryAt`);

-- TRUE when the order's captured VAT is contained in its prices, whatever the
-- shop's own setting (Deliveroo prices always include it). NULL = not captured.
ALTER TABLE `channelorder` ADD COLUMN `taxInclusive` BOOLEAN NULL;
