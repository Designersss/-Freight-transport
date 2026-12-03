import type { DatabaseClient } from "./index.js";
import { appendOutboxEvent } from "./outbox.js";

const WARNING_DAYS = 7;

export async function scanDocumentExpiryReminders(
  database: DatabaseClient,
  limit = 25,
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Invalid document reminder batch size");
  }

  return database.$transaction(async (tx) => {
    const [clock] = await tx.$queryRaw<{ now: Date }[]>`
      SELECT clock_timestamp() AS now
    `;
    if (!clock) throw new Error("Missing database clock");
    const now = clock.now;
    // The UTC bound covers all supported offsets; exact eligibility uses
    // the document's local calendar date. Lock only the document row.
    const rows = await tx.$queryRaw<
      {
        id: string;
        companyId: string;
        recipientUserId: string;
        expired: boolean;
      }[]
    >`
      SELECT d.id, d.company_id AS "companyId",
        c.owner_user_id AS "recipientUserId",
        d.expires_on < (${now}::timestamptz AT TIME ZONE d.time_zone)::date AS expired
      FROM company_documents d
      JOIN companies c ON c.id = d.company_id
      JOIN user_profiles p ON p.user_id = c.owner_user_id
      LEFT JOIN company_equipment e
        ON e.company_id = d.company_id AND e.id = d.equipment_id
      LEFT JOIN company_drivers m
        ON m.company_id = d.company_id AND m.driver_user_id = d.driver_user_id
      LEFT JOIN user_profiles driver ON driver.user_id = m.driver_user_id
      WHERE d.kind = 'DOCUMENT' AND d.ready_at <= ${now}
        AND d.archived_at IS NULL AND d.expiry_notified_at IS NULL
        AND d.expires_on <= (${now}::timestamptz AT TIME ZONE 'UTC')::date + 8
        AND c.status = 'ACTIVE' AND p.role = 'COMPANY_OWNER' AND p.status = 'ACTIVE'
        AND (
          (e.id IS NOT NULL AND e.status <> 'ARCHIVED')
          OR (m.driver_user_id IS NOT NULL AND m.ended_at IS NULL
              AND driver.role = 'DRIVER' AND driver.status = 'ACTIVE')
        )
        AND (
          d.expires_on < (${now}::timestamptz AT TIME ZONE d.time_zone)::date
          OR (
            d.expiry_warned_at IS NULL
            AND d.expires_on <= (${now}::timestamptz AT TIME ZONE d.time_zone)::date
              + ${WARNING_DAYS}::integer
          )
        )
      ORDER BY d.expires_on, d.id
      LIMIT ${limit}
      FOR UPDATE OF d SKIP LOCKED
    `;

    for (const row of rows) {
      // Delivery must revalidate the subject and recipient; this event is
      // not an authorization grant and contains no document contents.
      await appendOutboxEvent(tx, {
        eventType: row.expired
          ? "document.expiry.expired.v1"
          : "document.expiry.upcoming.v1",
        aggregateId: row.id,
        payload: {
          companyId: row.companyId,
          recipientUserId: row.recipientUserId,
        },
      });
      await tx.companyDocument.update({
        where: { id: row.id },
        data: row.expired
          ? { expiryNotifiedAt: now }
          : { expiryWarnedAt: now },
      });
    }
    return { checked: rows.length, emitted: rows.length };
  });
}
