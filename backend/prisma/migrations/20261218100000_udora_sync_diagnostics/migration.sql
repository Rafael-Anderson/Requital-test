-- Why a linked Udora shop's last poll did what it did. All NULL = unknown (a
-- poll has not run since this migration); nothing is backfilled, because the
-- old code recorded only a generic "Could not reach Udora".
--   lastAttemptAt   when the last poll ran (lastSyncAt stays "last success")
--   lastOutcome     ok | ok_not_found | http_error | network_error | timeout |
--                   throttled | token_refused | internal_error
--   lastHttpStatus  Udora's HTTP status on the failing (or 404) call
--   lastCallPath    which call: orders/list or orders/view (no query string)
--   lastErrorDetail Udora's own error text, or the network error class; never a
--                   token or customer data, at most 300 characters
ALTER TABLE `udorashoplink`
    ADD COLUMN `lastAttemptAt` DATETIME(3) NULL,
    ADD COLUMN `lastOutcome` VARCHAR(32) NULL,
    ADD COLUMN `lastHttpStatus` SMALLINT NULL,
    ADD COLUMN `lastCallPath` VARCHAR(64) NULL,
    ADD COLUMN `lastErrorDetail` VARCHAR(300) NULL;
