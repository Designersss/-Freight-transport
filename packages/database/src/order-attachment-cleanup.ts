import type { DatabaseClient } from "./index.js";

export type OrderAttachmentCleanupClaim = {
  id: string;
  key: string;
  attempts: number;
};

// Close publication before releasing the row lock. Retain the tombstone
// and recheck delayed writes, as with company document reservations.
export async function claimOrderAttachmentCleanup(
  database: DatabaseClient,
  limit: number,
): Promise<OrderAttachmentCleanupClaim[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20)
    throw new Error("Invalid attachment cleanup batch size");

  return database.$queryRaw<OrderAttachmentCleanupClaim[]>`
    WITH due AS (
      SELECT id FROM service_order_attachments
      WHERE cleanup_after <= clock_timestamp()
        AND (removed_at IS NOT NULL OR ready_at IS NULL)
      ORDER BY cleanup_after, id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE service_order_attachments attachment
    SET removed_at = COALESCE(attachment.removed_at, clock_timestamp()),
        cleanup_attempts = attachment.cleanup_attempts + 1,
        cleanup_after = clock_timestamp() + interval '10 minutes'
    FROM due
    WHERE attachment.id = due.id
      AND (attachment.removed_at IS NOT NULL OR attachment.ready_at IS NULL)
    RETURNING attachment.id, attachment.storage_key AS key,
              attachment.cleanup_attempts AS attempts
  `;
}

export async function completeOrderAttachmentCleanup(
  database: DatabaseClient,
  claim: OrderAttachmentCleanupClaim,
): Promise<boolean> {
  const count = await database.$executeRaw`
    UPDATE service_order_attachments
    SET cleanup_after = clock_timestamp() + CASE
          WHEN cleanup_completed_at IS NULL THEN interval '1 day'
          ELSE interval '30 days'
        END,
        cleanup_completed_at = COALESCE(cleanup_completed_at, clock_timestamp())
    WHERE id = ${claim.id}::uuid AND storage_key = ${claim.key}
      AND removed_at IS NOT NULL AND cleanup_attempts = ${claim.attempts}
  `;
  return count === 1;
}

export async function deferOrderAttachmentCleanup(
  database: DatabaseClient,
  claim: OrderAttachmentCleanupClaim,
): Promise<boolean> {
  const delay = Math.min(3600, 30 * 2 ** Math.min(claim.attempts, 7));
  const count = await database.$executeRaw`
    UPDATE service_order_attachments
    SET cleanup_after = clock_timestamp() + ${delay} * interval '1 second'
    WHERE id = ${claim.id}::uuid AND storage_key = ${claim.key}
      AND removed_at IS NOT NULL AND cleanup_attempts = ${claim.attempts}
  `;
  return count === 1;
}
