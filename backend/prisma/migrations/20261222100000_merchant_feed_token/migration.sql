-- Google Merchant Center feed: an optional secret for the feed URL. NULL = the
-- feed is public (the default, like the sitemap); a value = the feed answers
-- only with ?token=<value>. Additive.
ALTER TABLE `shop` ADD COLUMN `merchantFeedToken` VARCHAR(64) NULL;
