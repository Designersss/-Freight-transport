BEGIN;

ALTER TABLE service_orders
  ADD COLUMN archived_at TIMESTAMPTZ(6),
  ADD CONSTRAINT service_orders_archive_check CHECK (
    archived_at IS NULL
    OR (isfinite(archived_at) AND archived_at >= created_at AND revision > 0)
  );

CREATE INDEX service_orders_author_archive_idx
  ON service_orders(author_user_id, archived_at, created_at, id);

ALTER TABLE service_order_history
  DROP CONSTRAINT service_order_history_kind_check,
  ADD CONSTRAINT service_order_history_kind_check CHECK (
    (kind = 'CREATED' AND revision = 0)
    OR (kind IN ('UPDATED', 'SUBMITTED', 'ARCHIVED', 'RESTORED') AND revision > 0)
  );

COMMIT;
