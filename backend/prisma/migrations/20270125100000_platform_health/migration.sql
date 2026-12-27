-- How each part of Requital is doing right now, one row per part. badStreak and
-- goodStreak count checks in a row, so one slow moment is not a problem and one
-- good moment is not the end of one.
CREATE TABLE `platformhealthpart` (
  `part` VARCHAR(80) NOT NULL,
  `badStreak` INTEGER NOT NULL DEFAULT 0,
  `goodStreak` INTEGER NOT NULL DEFAULT 0,
  `checkedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`part`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- One row per problem, open until endedAt is set. openPart is the part's name
-- while it is open and NULL afterwards: its unique key allows one open problem
-- per part. The two notified columns are claimed before an email is sent.
CREATE TABLE `platformincident` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `part` VARCHAR(80) NOT NULL,
  `openPart` VARCHAR(80) NULL,
  `title` VARCHAR(200) NOT NULL,
  `detail` VARCHAR(1000) NOT NULL,
  `startedAt` DATETIME(3) NOT NULL,
  `endedAt` DATETIME(3) NULL,
  `startNotifiedAt` DATETIME(3) NULL,
  `endNotifiedAt` DATETIME(3) NULL,
  `quiet` TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `platformincident_openPart_key` (`openPart`),
  INDEX `platformincident_part_startedAt_idx` (`part`, `startedAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- Whether a checkout, or a payment provider asked to start a payment, worked.
-- Kept for a few days, only to see that one of them keeps failing.
CREATE TABLE `healthoutcome` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `part` VARCHAR(40) NOT NULL,
  `shopId` INTEGER NOT NULL,
  `ok` TINYINT(1) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `healthoutcome_part_id_idx` (`part`, `id`),
  INDEX `healthoutcome_createdAt_idx` (`createdAt`),
  CONSTRAINT `healthoutcome_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
