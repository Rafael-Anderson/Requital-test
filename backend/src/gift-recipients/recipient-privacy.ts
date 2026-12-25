import type { DatabaseService } from '../database/database.service';

// What a customer's deletion does to the people they sent gifts to.
//
// Saved recipients go at once. The recipient's name, phone, address and card
// message also sit on the orders: those are cleared as soon as an order is
// finished. An order still on its way keeps them until then (the rider needs
// them), and the nightly sweep below clears it afterwards.

const FINISHED = `o.status IN ('delivered', 'cancelled')`;
const HAS_RECIPIENT = `(o.receiverName IS NOT NULL OR o.receiverPhone IS NOT NULL)`;

export async function deleteSavedRecipients(
  db: DatabaseService,
  shopId: number,
  customerId: number,
) {
  for (const table of ['giftrecipient', 'giftreminderconsent']) {
    await db.execute(
      `DELETE FROM ${table} WHERE customerId = ? AND shopId = ?`,
      [customerId, shopId],
    );
  }
}

// One customer, or (null) every deleted customer: the sweep.
export async function clearRecipientsOnOrders(
  db: DatabaseService,
  who: { shopId: number; customerId: number } | null,
): Promise<number> {
  const where = who
    ? `o.customerId = ? AND o.shopId = ?`
    : `c.email LIKE 'deleted-%@deleted.requital'`;
  const params = who ? [who.customerId, who.shopId] : [];
  const from = `\`order\` o JOIN customer c ON c.id = o.customerId AND c.shopId = o.shopId`;
  for (const table of ['invoice', 'creditnote']) {
    await db.execute(
      `UPDATE ${table} d JOIN ${from} ON o.id = d.orderId AND o.shopId = d.shopId
          SET d.snapshotJson = JSON_SET(d.snapshotJson, '$.customerAddress', '', '$.area', NULL,
                '$.receiverName', NULL, '$.receiverPhone', NULL)
        WHERE ${where} AND ${FINISHED} AND ${HAS_RECIPIENT} AND d.snapshotJson IS NOT NULL`,
      params,
    );
  }
  const res = await db.execute(
    `UPDATE ${from}
        SET o.receiverName = NULL, o.receiverPhone = NULL, o.receiverMessage = NULL,
            o.customerAddress = '', o.area = NULL, o.deliveryNotes = NULL
      WHERE ${where} AND ${FINISHED} AND ${HAS_RECIPIENT}`,
    params,
  );
  // A card message on an order without a separate recipient.
  await db.execute(
    `UPDATE ${from} SET o.receiverMessage = NULL
      WHERE ${where} AND ${FINISHED} AND o.receiverMessage IS NOT NULL`,
    params,
  );
  return res.affectedRows;
}
