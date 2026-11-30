// Public legal and support details for the Requital Shopify app listing (and
// Requital generally). DRAFT: every value here and the page texts that use them
// must be reviewed by the owner before the Shopify App Store submission. Change
// a value here, not in the pages.

// The mailbox merchants and Shopify reviewers write to. Must exist and be read.
export const SUPPORT_EMAIL = "info.requital.support@gmail.com";

// Shown as "last updated" on the privacy page. Update with every change.
export const PRIVACY_LAST_UPDATED = "30 November 2026";

// How long nightly database backups are kept (tools/backup-cron.sh: 14 daily,
// 8 weekly), so deleted data can remain in a backup for up to this long.
export const BACKUP_RETENTION_TEXT = "up to 8 weeks";

// Webhook payloads kept for troubleshooting (channels PAYLOAD_RETENTION_DAYS).
export const RAW_PAYLOAD_RETENTION_DAYS = 30;
