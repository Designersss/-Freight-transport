BEGIN;

ALTER TABLE company_documents
  ADD COLUMN cleanup_after TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + interval '10 minutes'),
  ADD COLUMN cleanup_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN cleanup_completed_at TIMESTAMPTZ(6),
  ADD CONSTRAINT company_documents_cleanup_check CHECK (
    cleanup_attempts >= 0 AND isfinite(cleanup_after)
    AND (ready_at IS NULL OR (cleanup_attempts = 0 AND cleanup_completed_at IS NULL))
    AND (cleanup_completed_at IS NULL OR
      (cleanup_attempts > 0 AND isfinite(cleanup_completed_at)
       AND cleanup_completed_at >= created_at))
  );

DROP INDEX company_documents_pending_idx;
CREATE INDEX company_documents_pending_idx
  ON company_documents(ready_at, cleanup_after, id);

COMMIT;
