-- WhatsApp order confirmation to the CUSTOMER (template message), per shop.
-- Additive only. waConfirmEnabled defaults OFF; NULL template name / language
-- means the default ("order_confirmation" / "en"); the Arabic pair is optional.
ALTER TABLE `shop`
  ADD COLUMN `waConfirmEnabled` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `waConfirmTemplateName` VARCHAR(191) NULL,
  ADD COLUMN `waConfirmTemplateLanguage` VARCHAR(16) NULL,
  ADD COLUMN `waConfirmTemplateNameAr` VARCHAR(191) NULL,
  ADD COLUMN `waConfirmTemplateLanguageAr` VARCHAR(16) NULL;

-- The last send of each WhatsApp message kind per order (shown on the order's
-- timeline). No customer data: no phone, no message text, only the outcome.
CREATE TABLE `orderwhatsappmessage` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `shopId` INT NOT NULL,
  `orderId` INT NOT NULL,
  `kind` VARCHAR(32) NOT NULL,
  `status` VARCHAR(16) NOT NULL,
  `reason` VARCHAR(64) NULL,
  `message` VARCHAR(1000) NULL,
  `templateName` VARCHAR(191) NULL,
  `templateLanguage` VARCHAR(16) NULL,
  `providerReference` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `orderwhatsappmessage_orderId_kind_key` (`orderId`, `kind`),
  KEY `orderwhatsappmessage_shopId_idx` (`shopId`),
  CONSTRAINT `orderwhatsappmessage_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `orderwhatsappmessage_orderId_fkey` FOREIGN KEY (`orderId`) REFERENCES `order` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
