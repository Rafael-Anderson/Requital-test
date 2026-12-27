import 'dotenv/config';
import { createConnection, type RowDataPacket } from 'mysql2/promise';

// The billing switch and the plan list are one per platform, and two spec files run at
// once on one database: billing specs take turns.
export async function takeBillingTurn(): Promise<() => Promise<void>> {
  const conn = await createConnection({ uri: process.env.DATABASE_URL });
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT GET_LOCK('requital-billing-e2e', 280) AS ok`,
  );
  if (rows[0].ok !== 1)
    throw new Error('another billing spec is still running');
  return () => conn.end();
}
