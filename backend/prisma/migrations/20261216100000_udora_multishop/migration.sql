-- Udora: several Udora shops per Requital shop, plus the read-only fixes of the
-- 2026-12 theory review. Additive: two new tables, two new nullable columns and
-- an index on udoraorderinfo, the existing connection copied into the new
-- tables, and two data corrections for read-only orders (below). `udorastore`
-- is left exactly as it was (no longer read or written by the code; kept so a
-- code rollback to the previous release still finds its rows, dropped later in
-- a contract migration). NULL = unknown everywhere.
--
-- udoraconnection  one row per Udora API token (= one Udora holding): the token
--                  and the optional webhook signing secret, encrypted (the SAME
--                  ciphertext format as channelconnection.credentials /
--                  webhookSecret, copied verbatim, so nobody re-enters anything);
--                  the webhook URL token (SHA-256 for routing, encrypted copy for
--                  display; Udora configures ONE webhook URL per holding, docs:
--                  "the configured holding webhook URL"); credential health (one
--                  401/403 = rejected = every call for this token stops until the
--                  token is replaced or Test connection succeeds); 429 back-off
--                  (`throttledUntil`); the number of shops the token sees, which
--                  sets Udora's per-method rate limit (60 + 15 per shop, max 300).
-- udorashoplink    one row per Udora shop linked under a connection: the Requital
--                  outlet its orders go to, a display name (NULL = Udora's own
--                  shop name), the per-shop write-back switch (default OFF), the
--                  import horizon (`importFrom`), polling state. A Udora shop is
--                  linked to at most ONE Requital shop on the platform: the
--                  generated `linkedUdoraShopKey` is the shop id while linked and
--                  NULL otherwise, and it is UNIQUE.
--
-- The orders, inbox rows and item mappings stay on the shop's existing Udora
-- channelconnection row (the "anchor": channelconnection is UNIQUE per outlet and
-- provider, so it cannot be one row per Udora shop); the link row says which
-- Udora shop and which outlet an order belongs to.

CREATE TABLE `udoraconnection` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `channelConnectionId` INTEGER NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `credentialsEnc` TEXT NULL,
    `webhookSecretEnc` TEXT NULL,
    `webhookTokenHash` CHAR(64) NULL,
    `webhookTokenEnc` TEXT NULL,
    `holdingShopCount` INTEGER NULL,
    `credentialStatus` VARCHAR(16) NULL,
    `credentialStatusAt` DATETIME(3) NULL,
    `credentialAlertedAt` DATETIME(3) NULL,
    `throttledUntil` DATETIME(3) NULL,
    `connectedAt` DATETIME(3) NULL,
    `disconnectedAt` DATETIME(3) NULL,
    `lastWebhookAt` DATETIME(3) NULL,
    `lastError` VARCHAR(500) NULL,
    `legacyStoreId` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `udoraconnection_webhookTokenHash_key`(`webhookTokenHash`),
    UNIQUE INDEX `udoraconnection_legacyStoreId_key`(`legacyStoreId`),
    INDEX `udoraconnection_shopId_idx`(`shopId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `udoraconnection` ADD CONSTRAINT `udoraconnection_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `udoraconnection` ADD CONSTRAINT `udoraconnection_channelConnectionId_fkey` FOREIGN KEY (`channelConnectionId`) REFERENCES `channelconnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `udorashoplink` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    `udoraConnectionId` INTEGER NOT NULL,
    `udoraShopId` INTEGER NOT NULL,
    `udoraShopName` VARCHAR(255) NULL,
    `displayName` VARCHAR(100) NULL,
    `currency` CHAR(3) NULL,
    `outletId` INTEGER NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'linked',
    `writeBackEnabled` BOOLEAN NOT NULL DEFAULT false,
    `importFrom` DATETIME(3) NULL,
    `linkedAt` DATETIME(3) NULL,
    `unlinkedAt` DATETIME(3) NULL,
    `lastSyncAt` DATETIME(3) NULL,
    `nextPollAt` DATETIME(3) NULL,
    `pollFailures` INTEGER NOT NULL DEFAULT 0,
    `lastError` VARCHAR(500) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `linkedUdoraShopKey` INTEGER GENERATED ALWAYS AS (IF(`status` = 'linked', `udoraShopId`, NULL)) STORED,

    UNIQUE INDEX `udorashoplink_linkedUdoraShopKey_key`(`linkedUdoraShopKey`),
    INDEX `udorashoplink_shopId_udoraShopId_idx`(`shopId`, `udoraShopId`),
    INDEX `udorashoplink_udoraConnectionId_idx`(`udoraConnectionId`),
    INDEX `udorashoplink_status_nextPollAt_idx`(`status`, `nextPollAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4;

ALTER TABLE `udorashoplink` ADD CONSTRAINT `udorashoplink_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `udorashoplink` ADD CONSTRAINT `udorashoplink_udoraConnectionId_fkey` FOREIGN KEY (`udoraConnectionId`) REFERENCES `udoraconnection`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `udorashoplink` ADD CONSTRAINT `udorashoplink_outletId_fkey` FOREIGN KEY (`outletId`) REFERENCES `outlet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- When the status sweep last re-read this order with /orders/view (NULL = never).
ALTER TABLE `udoraorderinfo` ADD COLUMN `lastCheckedAt` DATETIME(3) NULL;
CREATE INDEX `udoraorderinfo_shopId_udoraShopId_idx` ON `udoraorderinfo`(`shopId`, `udoraShopId`);

-- The existing connections (in production: one, Dubai Fresh Flowers) become the
-- first connection of their shop, with the SAME token, secret and webhook URL
-- token (ciphertexts copied, nothing decrypted here).
INSERT INTO `udoraconnection` (`shopId`, `channelConnectionId`, `status`, `credentialsEnc`, `webhookSecretEnc`,
    `webhookTokenHash`, `webhookTokenEnc`, `credentialStatus`, `credentialStatusAt`, `credentialAlertedAt`,
    `connectedAt`, `lastWebhookAt`, `lastError`, `legacyStoreId`, `createdAt`, `updatedAt`)
SELECT s.`shopId`, c.`id`, 'active', c.`credentials`, c.`webhookSecret`,
       s.`webhookTokenHash`, s.`webhookTokenEnc`, s.`credentialStatus`, s.`credentialStatusAt`, s.`credentialAlertedAt`,
       s.`connectedAt`, s.`lastWebhookAt`, s.`lastError`, s.`id`, s.`createdAt`, CURRENT_TIMESTAMP(3)
  FROM `udorastore` s
  JOIN `channelconnection` c ON c.`id` = s.`connectionId` AND c.`shopId` = s.`shopId` AND c.`provider` = 'udora'
 WHERE s.`status` IN ('connected', 'needs_shop') AND c.`credentials` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `udoraconnection` x WHERE x.`legacyStoreId` = s.`id`);

-- ... and its picked Udora shop becomes the first linked shop: same outlet, same
-- write-back switch, the Udora shop name as display name (displayName NULL).
-- importFrom = when it was first connected (orders before that were never
-- imported and are not now).
INSERT INTO `udorashoplink` (`shopId`, `udoraConnectionId`, `udoraShopId`, `udoraShopName`, `displayName`, `currency`,
    `outletId`, `status`, `writeBackEnabled`, `importFrom`, `linkedAt`, `lastSyncAt`, `nextPollAt`, `pollFailures`, `updatedAt`)
SELECT s.`shopId`, uc.`id`, s.`udoraShopId`, s.`udoraShopName`, NULL, s.`currency`,
       c.`outletId`, 'linked', s.`writeBackEnabled`, s.`connectedAt`, s.`connectedAt`, s.`lastSyncAt`, s.`nextPollAt`, 0,
       CURRENT_TIMESTAMP(3)
  FROM `udorastore` s
  JOIN `udoraconnection` uc ON uc.`legacyStoreId` = s.`id`
  JOIN `channelconnection` c ON c.`id` = uc.`channelConnectionId`
 WHERE s.`status` = 'connected' AND s.`udoraShopId` IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM `udorashoplink` x WHERE x.`udoraConnectionId` = uc.`id` AND x.`udoraShopId` = s.`udoraShopId`);

-- Read-only correction 1 (theory review A1): while write-back is OFF Requital
-- does not drive acceptance, so a Udora order must not sit in the marketplace
-- sweep's 'pending_acceptance' state (which sends "waiting to be accepted"
-- alerts). Such links become 'imported' (the state the sweeps never select).
UPDATE `channelorder` co
  JOIN `udorastore` s ON s.`shopId` = co.`shopId`
   SET co.`state` = 'imported', co.`updatedAt` = CURRENT_TIMESTAMP(3)
 WHERE co.`provider` = 'udora' AND co.`state` = 'pending_acceptance' AND s.`writeBackEnabled` = 0;

-- Read-only correction 2: any "waiting to be accepted" / "still waiting" alert for
-- a read-only Udora order that has NOT been sent yet (job still pending) is
-- dismissed. Sent alerts are history and stay as they are.
UPDATE `job` j
  JOIN `channelorder` co ON co.`provider` = 'udora'
                        AND j.`idempotencyKey` IN (CONCAT('udora:co:', co.`id`, ':new'), CONCAT('channelorder:', co.`id`, ':stale-alert'))
  JOIN `udorastore` s ON s.`shopId` = co.`shopId` AND s.`writeBackEnabled` = 0
   SET j.`status` = 'dismissed', j.`lastError` = 'Udora write-back is off: the order is managed in Udora', j.`updatedAt` = CURRENT_TIMESTAMP(3)
 WHERE j.`status` = 'pending' AND j.`type` = 'send_merchant_whatsapp_alert';
