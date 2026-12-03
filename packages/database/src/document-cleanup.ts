import type { DatabaseClient } from "./index.js";

export type DocumentCleanupClaim = {
  id: string;
  key: string;
  attempts: number;
};

// The reservation deadline also fences publication. A claim only selects
// pending records and survives a worker crash before the storage operation.
export async function claimDocumentCleanup(
  database: DatabaseClient,
  limit: number,
): Promise<DocumentCleanupClaim[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20)
    throw new Error("Invalid document cleanup batch size");

  return database.$queryRaw<DocumentCleanupClaim[]>`
    WITH due AS (
      SELECT id FROM company_documents
      WHERE ready_at IS NULL
        AND cleanup_after <= clock_timestamp()
        AND created_at + interval '10 minutes' <= clock_timestamp()
      ORDER BY cleanup_after, id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE company_documents document
    SET cleanup_attempts = document.cleanup_attempts + 1,
        cleanup_after = clock_timestamp() + interval '10 minutes'
    FROM due
    WHERE document.id = due.id AND document.ready_at IS NULL
    RETURNING document.id, document.storage_key AS key,
              document.cleanup_attempts AS attempts
  `;
}

// Keep the reservation as a fence against reuse and reconcile delayed PUTs.
// A stale worker cannot advance the schedule of a newer claim.
export async function completeDocumentCleanup(
  database: DatabaseClient,
  claim: DocumentCleanupClaim,
): Promise<boolean> {
  const count = await database.$executeRaw`
    UPDATE company_documents
    SET cleanup_after = clock_timestamp() + CASE
          WHEN cleanup_completed_at IS NULL THEN interval '1 day'
          ELSE interval '30 days'
        END,
        cleanup_completed_at = COALESCE(cleanup_completed_at, clock_timestamp())
    WHERE id = ${claim.id}::uuid AND storage_key = ${claim.key}
      AND ready_at IS NULL AND cleanup_attempts = ${claim.attempts}
  `;
  return count === 1;
}

export async function deferDocumentCleanup(
  database: DatabaseClient,
  claim: DocumentCleanupClaim,
): Promise<boolean> {
  const delay = Math.min(3600, 30 * 2 ** Math.min(claim.attempts, 7));
  const count = await database.$executeRaw`
    UPDATE company_documents
    SET cleanup_after = clock_timestamp() + ${delay} * interval '1 second'
    WHERE id = ${claim.id}::uuid AND storage_key = ${claim.key}
      AND ready_at IS NULL AND cleanup_attempts = ${claim.attempts}
  `;
  return count === 1;
}
