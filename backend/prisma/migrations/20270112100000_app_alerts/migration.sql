-- Alerts in the phone app. A row is still one signed-in device: a browser ('web'),
-- or the app on Android or iPhone, where `subscription` holds Google's or Apple's
-- address of that app instead of a browser's.
ALTER TABLE `pushsubscription` ADD COLUMN `kind` VARCHAR(10) NOT NULL DEFAULT 'web';

-- What each person wants to hear. No row = everything.
CREATE TABLE `alertchoice` (
    `userId` INTEGER NOT NULL,
    `shopId` INTEGER NOT NULL,
    -- Topics they turned off, comma separated (alert-topics.ts).
    `off` VARCHAR(191) NOT NULL DEFAULT '',
    `mutedUntil` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `alertchoice_shopId_idx`(`shopId`),
    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `alertchoice` ADD CONSTRAINT `alertchoice_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `alertchoice` ADD CONSTRAINT `alertchoice_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- When staff were told about a marketplace order whose items still have to be matched
-- (it has no order of ours yet). NULL on every existing row: too old to announce.
ALTER TABLE `channelorder` ADD COLUMN `staffPushedAt` DATETIME(3) NULL;
