BEGIN;

-- This order module is still unreleased. An unexpected populated table
-- must fail the migration, not be reset or silently assigned new identities.
ALTER TABLE service_orders ADD COLUMN creation_request_id UUID NOT NULL;

CREATE UNIQUE INDEX service_orders_creation_request_uidx
  ON service_orders(author_user_id, creation_request_id);

COMMIT;
