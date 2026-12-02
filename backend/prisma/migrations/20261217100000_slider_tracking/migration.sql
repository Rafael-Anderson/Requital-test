-- Slider delivery tracking (additive only). Every new column is NULL = unknown:
-- nothing is backfilled, because what an older delivery went through was never
-- recorded. pollFailures is a counter that starts at 0.
--
-- externaldelivery gains what Slider's webhook and GET /deliveries/{n} report,
-- kept per delivery row so the admin can show progress without calling Slider:
--   reportedStatus   the last raw status Slider sent (also an unknown one)
--   unknownStatus    set while that raw status is one this code does not know
--                    (parked and shown, never silently mapped)
--   statusChangedAt  when the stored status last changed
--   lastReportAt     the last webhook or poll that reached this row
--   lastPolledAt / nextPollAt / pollFailures   the polling fallback
--   riderAssignedAt .. failedAt   first time each stage was seen
--   failureReason / failureAlertedAt   why it failed, and the one merchant alert
--   deliveredOutcome / deliveredAppliedAt   what happened to the order when
--                    Slider reported delivered (applied exactly once)
--   codType / codAmount   what Slider was asked to collect at dispatch (AED)
--   codCollectedAt   cash recorded as collected by the Slider rider
--   driverVehicle    the rider's vehicle as Slider reports it
--   dispatchedAt     when this Slider delivery was created (a re-dispatch after a
--                    failed delivery reuses the row: one delivery per order)
--   pickupLat/Lng, dropoffLat/Lng   the points sent to Slider at dispatch
ALTER TABLE `externaldelivery`
  ADD COLUMN `reportedStatus` VARCHAR(64) NULL,
  ADD COLUMN `unknownStatus` VARCHAR(64) NULL,
  ADD COLUMN `statusChangedAt` DATETIME(3) NULL,
  ADD COLUMN `lastReportAt` DATETIME(3) NULL,
  ADD COLUMN `lastPolledAt` DATETIME(3) NULL,
  ADD COLUMN `nextPollAt` DATETIME(3) NULL,
  ADD COLUMN `pollFailures` INT NOT NULL DEFAULT 0,
  ADD COLUMN `riderAssignedAt` DATETIME(3) NULL,
  ADD COLUMN `pickedUpAt` DATETIME(3) NULL,
  ADD COLUMN `inTransitAt` DATETIME(3) NULL,
  ADD COLUMN `atDropoffAt` DATETIME(3) NULL,
  ADD COLUMN `completedAt` DATETIME(3) NULL,
  ADD COLUMN `failedAt` DATETIME(3) NULL,
  ADD COLUMN `failureReason` VARCHAR(255) NULL,
  ADD COLUMN `failureAlertedAt` DATETIME(3) NULL,
  ADD COLUMN `deliveredOutcome` VARCHAR(32) NULL,
  ADD COLUMN `deliveredAppliedAt` DATETIME(3) NULL,
  ADD COLUMN `codType` VARCHAR(8) NULL,
  ADD COLUMN `codAmount` DECIMAL(12, 3) NULL,
  ADD COLUMN `codCollectedAt` DATETIME(3) NULL,
  ADD COLUMN `driverVehicle` VARCHAR(32) NULL,
  ADD COLUMN `dispatchedAt` DATETIME(3) NULL,
  ADD COLUMN `pickupLat` DECIMAL(10, 6) NULL,
  ADD COLUMN `pickupLng` DECIMAL(10, 6) NULL,
  ADD COLUMN `dropoffLat` DECIMAL(10, 6) NULL,
  ADD COLUMN `dropoffLng` DECIMAL(10, 6) NULL;

CREATE INDEX `externaldelivery_provider_nextPollAt_idx` ON `externaldelivery`(`provider`, `nextPollAt`);
CREATE INDEX `externaldelivery_sliderOrderNumber_idx` ON `externaldelivery`(`sliderOrderNumber`);

-- One row per call to POST /slider/webhook, whatever the outcome, so "did
-- Slider reach us, and why was it refused" can be answered from the database.
-- No customer data: no name, phone, address, location or token. shopId and
-- orderId are filled only once the call matched a real Slider delivery.
--   outcome: accepted | rejected | ignored | parked
--   reason:  why (missing_token, wrong_token, token_not_configured,
--            malformed, unknown_delivery, stale, terminal, unknown_status ...)
--   tokenHeader: which header carried a valid token (a header NAME only)
CREATE TABLE `sliderwebhookcall` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `outcome` VARCHAR(16) NOT NULL,
  `reason` VARCHAR(64) NULL,
  `tokenHeader` VARCHAR(32) NULL,
  `shopId` INT NULL,
  `orderId` INT NULL,
  `sliderOrderNumber` BIGINT NULL,
  `reportedStatus` VARCHAR(64) NULL,
  PRIMARY KEY (`id`),
  INDEX `sliderwebhookcall_receivedAt_idx` (`receivedAt`),
  INDEX `sliderwebhookcall_shopId_receivedAt_idx` (`shopId`, `receivedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
