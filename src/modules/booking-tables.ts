/** Which tables a booking holds. Most hold one; a company's booking can hold several, with one bill. */
import { and, eq, sql } from 'drizzle-orm';
import { schema, type Conn } from '../db/index.js';

type Res = Pick<typeof schema.reservations.$inferSelect, 'tableId' | 'extraTables'>;

/** Every table of a booking, the main one first. */
export const tablesOf = (r: Res) => [...new Set([r.tableId, ...r.extraTables].filter((t): t is string => Boolean(t)))];

/** SQL: the booking holds this table. */
export const holdsTable = (tableId: string) => sql`(${schema.reservations.tableId} = ${tableId} or ${schema.reservations.extraTables} ? ${tableId})`;

/** Where one person of a booking sits. Invited guests have a table of their own, or none yet. */
export const seatOf = (p: { rsvp: string | null; tableId: string | null }, r: Res) => (p.rsvp ? p.tableId : r.tableId);

/** The open bill at a table, also when the table is one of several on a booking. */
export async function openTabAt(c: Conn, tableId: string) {
  const [row] = await c.select({ tab: schema.tabs }).from(schema.tabs).leftJoin(schema.reservations, eq(schema.reservations.id, schema.tabs.reservationId))
    .where(and(eq(schema.tabs.status, 'open'), sql`(${schema.tabs.tableId} = ${tableId} or ${schema.reservations.extraTables} ? ${tableId})`)).limit(1);
  return row?.tab ?? null;
}
