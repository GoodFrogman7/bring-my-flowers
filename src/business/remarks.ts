import { BusinessDb } from './db';
import { remarkStamp } from './dates';

/** Append a date-stamped note to the customer's remarks, in the owner's "note (dd/mm)" format. */
export function appendRemark(db: BusinessDb, customerId: string, note: string, today: string): void {
  const stamped = `${note} ${remarkStamp(today)}`;
  db.prepare(`
    UPDATE customers SET remarks = CASE WHEN remarks = '' THEN ? ELSE remarks || ' // ' || ? END
    WHERE id = ?
  `).run(stamped, stamped, customerId);
}
