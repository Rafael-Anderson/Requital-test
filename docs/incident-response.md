# Incident response policy (DRAFT)

> **DRAFT for owner review.** Nothing here is approved or in force yet. Names, phone numbers and timings marked `<owner>` must be filled in by the owner before this is published or quoted to Shopify.

This policy covers a security incident affecting Requital or the personal data Requital processes for merchants: their own staff, their customers, and data received from Shopify and other sales channels. It exists so the first hour of an incident is spent acting, not deciding who acts.

## 1. What counts as an incident

Any of these, confirmed or reasonably suspected:

- Unauthorised access to the production server, database, backups or the owner's PC copy of the backups.
- Personal data (names, phone numbers, email addresses, delivery addresses, order notes, gift messages) seen, copied, changed or deleted by someone who should not have.
- A leaked secret: a database password, an API key, an encryption key, a Shopify, Stripe or other gateway credential, the backup decryption key, a staff or platform-admin password.
- A merchant's data visible to another merchant (a tenant-isolation failure).
- Loss of the backups, or of the private key that decrypts them.
- A report from Shopify, a merchant, a customer or a researcher describing any of the above.

## 2. Detection: where an incident is noticed

- **Problem emails and the Health page**: see `docs/runbook.md`, "Knowing when something breaks".
- **Error alerts**: unhandled 5xx errors and backup failures post to the error-tracking webhook (`ERROR_TRACKING_WEBHOOK_URL`).
- **Backup log**: `FAILED:` lines in `/home/deploy/backups/backup.log`; the deploy pipeline checks it on every deploy.
- **Audit logs**: staff actions (Activity log), platform-admin actions (platform audit log), and staff access to customer personal data (Settings > Security > Customer data access, see `CLAUDE.md`).
- **Reports**: the support mailbox `info.requital.support@gmail.com`, Shopify partner notices, merchant messages.

Whoever notices a possible incident reports it to the incident lead at once, even when unsure. A false alarm costs minutes; a delay can cost the 72-hour window below.

## 3. Who is contacted

| Role | Who | How |
|---|---|---|
| Incident lead (decides, coordinates, signs off notices) | `<owner>` | `<owner phone>`, `<owner email>` |
| Technical responder (server, database, code) | `<owner or named engineer>` | `<contact>` |
| Hosting provider (Hostinger VPS) | Hostinger support | Hostinger control panel / support chat |
| Shopify | Shopify Partner support | Partner Dashboard > Support, and the app's emergency developer contact |

## 4. Containment (first hour)

Do these in order, skipping what does not apply. Record the time of each step.

1. **Stop the leak.** Revoke what was exposed: rotate the database password, `JWT_SECRET` / `CUSTOMER_JWT_SECRET` / `PLATFORM_JWT_SECRET` (logs every session out), `CSRF_SECRET`, and any gateway or Shopify credential involved. A leaked `CREDENTIAL_ENCRYPTION_KEY` means every stored shop credential must be rotated by its merchant.
2. **Cut access.** Remove unknown SSH keys from `authorized_keys` on the VPS; suspend an affected staff account or shop from Platform admin; disconnect an affected sales channel.
3. **Preserve evidence before changing more.** Copy the relevant logs (pm2 logs, `/var/log/auth.log`, Caddy logs, the audit tables) to a dated folder that is not on the affected machine. Do not delete or "clean up" anything an investigation would need.
4. **Keep the service honest.** If data integrity is in doubt, put the shop or the platform into maintenance rather than keep taking orders on bad data.
5. **Backups.** Confirm the latest encrypted backup exists off the VPS (the PC copy). Never restore over production without `docs/runbook.md`'s procedure and the owner's sign-off.

## 5. Assessment

Within 24 hours of detection, the incident lead writes down:

- What happened, when it started, when it was detected and contained.
- Which data and which merchants are affected (shop ids and counts, never the personal data itself).
- Whether Shopify data is involved (orders imported from a Shopify store).
- Whether the data was encrypted where it was exposed (backups are encrypted with a key the server does not hold; see `docs/runbook.md`).

## 6. Notification

- **Affected merchants**: without undue delay, and **within 72 hours** of becoming aware of a breach affecting their data. The notice says what happened, which of their data is involved, what Requital has done, and what they should do (for example tell their customers, rotate a credential).
- **Shopify**: when data obtained through the Shopify API is involved, notify Shopify through the Partner Dashboard **within 72 hours** of becoming aware, or sooner if the Shopify Partner Program Agreement or API Terms in force require it. `<owner: confirm the current Shopify requirement before publishing>`
- **Regulators and customers**: where UAE PDPL (or another law that applies to an affected merchant's customers) requires notifying a regulator or the data subjects, the incident lead decides with the affected merchants who notifies whom. `<owner: confirm legal advice>`
- Notices are sent from `info.requital.support@gmail.com` and copied into the incident record.

## 7. Recovery and follow-up

- Fix the cause, with a test that fails without the fix (the repository's usual standard), and deploy through the normal pipeline.
- Confirm the containment steps are still in place (rotated secrets, removed keys).
- Within 2 weeks: a short written review (what happened, what worked, what changes), shared with affected merchants on request.

## 8. Record keeping

Every incident, including false alarms, gets a record kept for **at least 5 years**: the timeline, decisions and who made them, evidence locations, notices sent and their dates. Records hold shop ids and counts, never the personal data that was exposed.

## 9. Review

This policy is reviewed by the owner at least once a year and after every real incident.
