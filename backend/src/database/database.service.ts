import { Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  createPool,
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from 'mysql2/promise';
import type { TypeCastField, TypeCastNext } from 'mysql2';
import { trimDecimal } from './decimal.util';

// mysql2's own ExecuteValues type, minus the Blob/nested-array/object
// variants this codebase never needs to pass as a bound parameter.
export type QueryParam = string | number | bigint | boolean | Date | null | Buffer;

// MySQL has no native boolean type: Boolean columns are TINYINT(1), and
// mysql2 returns those as raw 0/1 numbers by default (unlike Prisma, which
// mapped them to real JS booleans). Cast TINYINT(1) specifically, not every
// TINYINT, so a genuine small-integer column isn't silently turned into a
// boolean.
//
// DECIMAL columns stay strings (decimalNumbers: false, so no lossy floats),
// but every money column is DECIMAL(65,30) and mysql2 returns its full scale:
// 499 arrives as "499.000000000000000000000000000000". Trimming here, once,
// is the API boundary for every reader (responses, emails, invoices, feeds,
// exports); a reader that forgot trimDecimal() used to send the 30-digit
// string to the storefront search dropdown. Only trailing zeros go, so
// the value and any arithmetic on it are unchanged.
const FULL_SCALE = /\.\d{20,}$/;

export function castColumn(field: TypeCastField, next: TypeCastNext): unknown {
  if (field.type === 'TINY' && field.length === 1) {
    const value = field.string();
    return value === null ? null : value === '1';
  }
  if (field.type === 'NEWDECIMAL' || field.type === 'DECIMAL') {
    const value = field.string();
    if (value === null) return null;
    // Only the full-scale DECIMAL(65,30) shape (and SUMs of it); a column
    // with a declared scale, such as taxclass.rate DECIMAL(5,2) or a
    // DECIMAL(20,10) exchange rate, keeps its declared form.
    return FULL_SCALE.test(value) ? trimDecimal(value) : value;
  }
  return next();
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly pool: Pool;

  constructor() {
    this.pool = createPool({
      uri: process.env.DATABASE_URL,
      waitForConnections: true,
      // Deliberately small — this migration exists because Hostinger's
      // shared-hosting thread cap crashed Prisma's engine. Don't recreate a
      // similar ceiling problem with an oversized pool.
      connectionLimit: Number(process.env.DB_POOL_SIZE ?? 5),
      // DECIMAL columns come back as JS strings rather than lossy floats/BigInt.
      decimalNumbers: false,
      // TINYINT(1) to booleans and DECIMAL trimmed: see castColumn above.
      typeCast: castColumn,
    });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  // Deliberately pool.query(), not pool.execute() — mysql2's prepared-
  // statement (execute) protocol rejects bound LIMIT/OFFSET parameters on
  // this MySQL setup ("Incorrect arguments to mysqld_stmt_execute"), which
  // is fatal for essentially every paginated list query in this codebase.
  // .query() does client-side parameter escaping instead of the binary
  // prepared-statement protocol — still fully injection-safe via the same
  // `?` placeholder syntax, just without that LIMIT/OFFSET restriction.
  async query<T extends RowDataPacket[]>(
    sql: string,
    params: QueryParam[] = [],
  ): Promise<T> {
    const [rows] = await this.pool.query<T>(sql, params);
    return rows;
  }

  async execute(sql: string, params: QueryParam[] = []): Promise<ResultSetHeader> {
    const [result] = await this.pool.query<ResultSetHeader>(sql, params);
    return result;
  }

  async transaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }
}
