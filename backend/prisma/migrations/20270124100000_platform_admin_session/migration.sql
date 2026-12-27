-- One row per platform admin sign-in, so sessions can be listed and ended and a
-- trusted device can stay signed in longer. stepUpAt = when this session last
-- proved a two-factor code (or, with no second factor, the password).
CREATE TABLE `platformadminsession` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `platformAdminId` INTEGER NOT NULL,
  `trusted` TINYINT(1) NOT NULL DEFAULT 0,
  `userAgent` VARCHAR(300) NULL,
  `ip` VARCHAR(45) NULL,
  `createdAt` DATETIME(3) NOT NULL,
  `lastSeenAt` DATETIME(3) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `stepUpAt` DATETIME(3) NULL,
  `revokedAt` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  INDEX `platformadminsession_adminId_idx` (`platformAdminId`, `revokedAt`),
  CONSTRAINT `platformadminsession_adminId_fkey` FOREIGN KEY (`platformAdminId`) REFERENCES `platformadmin`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- The stuck-job sweep looks for old rows still in 'processing'.
CREATE INDEX `job_status_updatedAt_idx` ON `job` (`status`, `updatedAt`);
