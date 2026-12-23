-- A failed gateway refund that somebody made by hand in the gateway's own dashboard:
-- what they wrote, who and when. NULL on every existing row: nobody has said so.
-- refundRetryAt is when the last retry started. A retry whose server died leaves the
-- row on 'retrying'; its age is what lets a person take it back. NULL on a row that is
-- 'retrying' today means it started before this column, so it is old.
ALTER TABLE `orderreturn`
  ADD COLUMN `manualRefundNote` VARCHAR(500) NULL,
  ADD COLUMN `manualRefundBy` VARCHAR(191) NULL,
  ADD COLUMN `manualRefundAt` DATETIME(3) NULL,
  ADD COLUMN `refundRetryAt` DATETIME(3) NULL;
