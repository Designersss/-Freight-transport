BEGIN;

CREATE TABLE service_order_attachments (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL,
  author_user_id TEXT NOT NULL,
  file_name VARCHAR(200) NOT NULL,
  storage_key VARCHAR(100) NOT NULL,
  content_type VARCHAR(50) NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  ready_at TIMESTAMPTZ(6),
  removed_at TIMESTAMPTZ(6),
  cleanup_after TIMESTAMPTZ(6) NOT NULL DEFAULT (now() + '00:10:00'::interval),
  cleanup_attempts INTEGER NOT NULL DEFAULT 0,
  cleanup_completed_at TIMESTAMPTZ(6),
  CONSTRAINT service_order_attachments_order_fkey FOREIGN KEY (order_id, author_user_id)
    REFERENCES service_orders(id, author_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_attachments_file_check CHECK (
    file_name ~ '[^[:space:]]' AND file_name !~ '[[:cntrl:]]'
    AND storage_key ~ '^files/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND content_type IN ('application/pdf', 'image/jpeg', 'image/png')
    AND byte_size BETWEEN 1 AND 10485760
  ),
  CONSTRAINT service_order_attachments_state_check CHECK (
    isfinite(created_at) AND isfinite(cleanup_after)
    AND cleanup_after >= created_at AND cleanup_attempts >= 0
    AND (ready_at IS NULL OR (isfinite(ready_at) AND ready_at >= created_at))
    AND (removed_at IS NULL OR (
      isfinite(removed_at) AND removed_at >= COALESCE(ready_at, created_at)
    ))
    AND (cleanup_completed_at IS NULL OR (
      removed_at IS NOT NULL AND isfinite(cleanup_completed_at)
      AND cleanup_completed_at >= removed_at
    ))
  )
);

CREATE UNIQUE INDEX service_order_attachments_storage_key_uidx
  ON service_order_attachments(storage_key);
CREATE INDEX service_order_attachments_order_idx
  ON service_order_attachments(order_id, author_user_id, created_at, id);
CREATE INDEX service_order_attachments_cleanup_idx
  ON service_order_attachments(cleanup_completed_at, cleanup_after, id);

COMMIT;
