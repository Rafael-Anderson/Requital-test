-- Repair of the Deliveroo test orders whose items were doubled on 2026-12-23 (an
-- Orders API webhook lists items without ids, and its lines were added to the
-- stored ones). Test shop, sandbox orders only. Data only, no schema change.
--
-- The stored order gets back only the lines Deliveroo gave an id, which are the
-- ones in itemsJson. The backend then makes the Requital order match by itself
-- (items, stock, timeline). It waits 15 minutes so that this happens after the
-- restart, on the new code. A row that is not doubled is not matched, and a
-- repaired one no longer is, so running this twice changes nothing.
UPDATE `deliverooorder` d
   SET d.`snapshotJson` = JSON_SET(d.`snapshotJson`, '$.lines',
         (SELECT JSON_ARRAYAGG(j.line)
            FROM JSON_TABLE(d.`snapshotJson`, '$.lines[*]'
                   COLUMNS (line JSON PATH '$', itemId VARCHAR(191) PATH '$.itemId')) j
           WHERE j.itemId IS NOT NULL)),
       d.`snapshotVersion` = d.`snapshotVersion` + 1,
       d.`snapshotAt` = UTC_TIMESTAMP(3),
       d.`syncRetryAt` = UTC_TIMESTAMP(3) + INTERVAL 15 MINUTE
 WHERE d.`shopId` = 1
   AND d.`environment` = 'sandbox'
   AND JSON_LENGTH(d.`itemsJson`) > 0
   AND JSON_LENGTH(d.`snapshotJson`, '$.lines') > JSON_LENGTH(d.`itemsJson`)
   AND (SELECT COUNT(*)
          FROM JSON_TABLE(d.`snapshotJson`, '$.lines[*]'
                 COLUMNS (itemId VARCHAR(191) PATH '$.itemId')) k
         WHERE k.itemId IS NOT NULL) = JSON_LENGTH(d.`itemsJson`);
