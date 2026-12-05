BEGIN;

CREATE TABLE service_order_history (
  order_id UUID NOT NULL,
  revision INTEGER NOT NULL,
  kind VARCHAR(32) NOT NULL,
  actor_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT service_order_history_pkey PRIMARY KEY (order_id, revision),
  CONSTRAINT service_order_history_order_fkey FOREIGN KEY (order_id)
    REFERENCES service_orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_history_actor_fkey FOREIGN KEY (actor_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_history_kind_check CHECK (
    (kind = 'CREATED' AND revision = 0)
    OR (kind IN ('UPDATED', 'SUBMITTED') AND revision > 0)
  )
);

CREATE INDEX service_order_history_actor_idx
  ON service_order_history(actor_user_id);

COMMIT;
