BEGIN;

ALTER TABLE company_documents
  ADD COLUMN expiry_warned_at TIMESTAMPTZ(6),
  ADD COLUMN expiry_notified_at TIMESTAMPTZ(6),
  ADD CONSTRAINT company_documents_expiry_check CHECK (
    (expiry_warned_at IS NULL OR
      (kind = 'DOCUMENT' AND expires_on IS NOT NULL AND ready_at IS NOT NULL
       AND isfinite(expiry_warned_at) AND expiry_warned_at >= ready_at))
    AND (expiry_notified_at IS NULL OR
      (kind = 'DOCUMENT' AND expires_on IS NOT NULL AND ready_at IS NOT NULL
       AND isfinite(expiry_notified_at) AND expiry_notified_at >= ready_at
       AND (expiry_warned_at IS NULL OR expiry_notified_at >= expiry_warned_at)))
  );

COMMIT;
