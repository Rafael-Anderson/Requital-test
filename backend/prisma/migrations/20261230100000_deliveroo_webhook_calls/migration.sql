-- Every call to a Deliveroo webhook address, accepted or refused, so staff can
-- tell "refused" from "never sent". Additive. No body, signature, secret or
-- customer data. The newest 1,000 of each kind are kept, 14 days at most. See
-- docs/integrations/deliveroo-retail.md.
CREATE TABLE `deliveroowebhookcall` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `accepted` TINYINT(1) NOT NULL,
    -- 'unknown' when the address names neither sandbox nor production.
    `environment` VARCHAR(16) NOT NULL,
    `address` VARCHAR(16) NOT NULL,
    `statusCode` SMALLINT NOT NULL,
    -- A fixed word from deliveroo-webhook-log.service.ts. NULL = accepted.
    `reason` VARCHAR(32) NULL,
    `payloadType` VARCHAR(64) NULL,
    `bodyBytes` INTEGER NULL,
    -- Which webhook secret matched. NULL = none was checked, or none matched.
    `secretLabel` VARCHAR(16) NULL,
    -- The same call again within a minute is counted here, not stored again.
    `repeats` INTEGER NOT NULL DEFAULT 0,
    `receivedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `deliveroowebhookcall_accepted_id_idx`(`accepted`, `id`),
    INDEX `deliveroowebhookcall_receivedAt_idx`(`receivedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
