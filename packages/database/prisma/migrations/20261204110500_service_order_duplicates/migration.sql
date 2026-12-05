BEGIN;

ALTER TABLE service_orders
  ADD COLUMN duplicate_source_id UUID,
  ADD COLUMN duplicate_source_revision INTEGER,
  ADD CONSTRAINT service_orders_duplicate_source_fkey
    FOREIGN KEY (duplicate_source_id, author_user_id)
    REFERENCES service_orders(id, author_user_id)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  ADD CONSTRAINT service_orders_duplicate_source_check CHECK (
    (duplicate_source_id IS NULL AND duplicate_source_revision IS NULL)
    OR (
      duplicate_source_id IS NOT NULL AND duplicate_source_id <> id
      AND duplicate_source_revision IS NOT NULL AND duplicate_source_revision >= 0
    )
  );

CREATE INDEX service_orders_duplicate_source_idx
  ON service_orders(duplicate_source_id, author_user_id);

COMMIT;
