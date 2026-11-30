-- Staff access to customer personal data (protected customer data level 2,
-- 2026-11-30). One row per access to a DETAIL view or an EXPORT that shows
-- customer personal data: an order's detail, a customer's profile, a
-- customer/order/subscriber export, the Shopify App Home order list.
-- List and kanban views are not logged. The personal data itself is never
-- stored here: only which record (or which export) was opened, by whom, when,
-- and from which address. Append-only in code (only INSERT, plus the purge of
-- rows older than 12 months). Additive: a new table, nothing else changes.
CREATE TABLE `customerdataaccess` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `shopId` INTEGER NOT NULL,
    -- 'staff' (a shop user, possibly impersonated) or 'shopify_app' (the
    -- embedded App Home, authenticated by a Shopify session token).
    `actorType` VARCHAR(16) NOT NULL,
    -- The staff user; NULL for shopify_app.
    `userId` INTEGER NULL,
    -- Set when a Requital platform admin was impersonating the user.
    `impersonatedByPlatformAdminId` INTEGER NULL,
    -- The Shopify user id from the session token (shopify_app only); NULL = unknown.
    `externalUserId` VARCHAR(64) NULL,
    -- order | customer | export | shopify_app_orders
    `resourceType` VARCHAR(32) NOT NULL,
    -- The order or customer id; NULL for an export or a list.
    `resourceId` INTEGER NULL,
    -- The export kind (customers, orders, ...); NULL otherwise.
    `detail` VARCHAR(64) NULL,
    -- req.ip as seen by the backend (TRUST_PROXY=loopback in production);
    -- NULL = unknown.
    `ip` VARCHAR(64) NULL,
    `accessedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `customerdataaccess_shopId_accessedAt_idx`(`shopId`, `accessedAt`),
    INDEX `customerdataaccess_accessedAt_idx`(`accessedAt`),
    PRIMARY KEY (`id`),
    CONSTRAINT `customerdataaccess_shopId_fkey` FOREIGN KEY (`shopId`) REFERENCES `shop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
