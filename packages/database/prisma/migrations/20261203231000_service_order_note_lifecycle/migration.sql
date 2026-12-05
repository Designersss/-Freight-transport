BEGIN;

ALTER TABLE service_order_notes
  ADD COLUMN revision INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN edited_at TIMESTAMPTZ(3),
  ADD COLUMN deleted_at TIMESTAMPTZ(3),
  DROP CONSTRAINT service_order_notes_body_check,
  ADD CONSTRAINT service_order_notes_body_check CHECK (
    isfinite(created_at)
    AND (
      (deleted_at IS NULL AND body ~ '[^[:space:]]'
        AND replace(replace(body, chr(10), ''), chr(9), '') !~ '[[:cntrl:]]')
      OR (deleted_at IS NOT NULL AND isfinite(deleted_at) AND body = '')
    )
  ),
  ADD CONSTRAINT service_order_notes_revision_check CHECK (
    revision >= 0
    AND (edited_at IS NULL OR isfinite(edited_at))
    AND (
      (revision = 0 AND edited_at IS NULL AND deleted_at IS NULL)
      OR (revision > 0 AND (edited_at IS NOT NULL OR deleted_at IS NOT NULL))
    )
  );

COMMIT;
