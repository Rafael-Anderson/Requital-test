-- The "Get ready to open" list on Home. getReadySince is written when a shop signs up, so it
-- stays NULL for every shop that existed before and they never see the list. getReadyDoneAt is
-- written once, when the list is complete or the owner hides it, and the list never comes back.
ALTER TABLE `shop`
  ADD COLUMN `getReadySince` DATETIME(3) NULL,
  ADD COLUMN `getReadyDoneAt` DATETIME(3) NULL;
