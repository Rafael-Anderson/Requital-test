-- Search engine listing for collections and policy pages (products already have
-- metaTitle / metaDescription). Additive: nullable columns, NULL = not set, and
-- the storefront then builds the title and description from the name and text
-- exactly as before. No backfill.
ALTER TABLE `collection`
    ADD COLUMN `metaTitle` VARCHAR(255) NULL,
    ADD COLUMN `metaDescription` TEXT NULL;

ALTER TABLE `policypage`
    ADD COLUMN `metaTitle` VARCHAR(255) NULL,
    ADD COLUMN `metaDescription` TEXT NULL;
