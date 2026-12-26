-- What staff promised the buyer of a gift, kept until the draft becomes an order.
-- All 0 on every draft that is not a gift.
ALTER TABLE `draftorder`
  ADD COLUMN `isGift` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `giftHidePrices` TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN `giftHideSender` TINYINT(1) NOT NULL DEFAULT 0;

-- When Requital's own staff were last warned about a problem, so that one problem
-- is one email a day. Claimed with one UPDATE before anything is sent.
CREATE TABLE `platformalert` (
  `name` VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `sentAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`name`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
