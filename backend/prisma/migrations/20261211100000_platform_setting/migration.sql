-- Platform keys editable in Platform admin > Settings (additive).
-- One row per managed key name (the registry in src/platform-config). The value
-- is encrypted with CREDENTIAL_ENCRYPTION_KEY exactly like per-shop credentials
-- and is never returned by any API. valueEnc NULL = no platform value (cleared),
-- so the server .env value, if any, applies. updatedBy NULL = unknown (the
-- platform admin row was deleted).
CREATE TABLE platformsetting (
  name VARCHAR(64) NOT NULL,
  valueEnc TEXT NULL,
  updatedAt DATETIME(3) NOT NULL,
  updatedBy INT NULL,
  PRIMARY KEY (name),
  KEY platformsetting_updatedBy_idx (updatedBy),
  CONSTRAINT platformsetting_updatedBy_fkey FOREIGN KEY (updatedBy)
    REFERENCES platformadmin (id) ON DELETE SET NULL ON UPDATE CASCADE
);
