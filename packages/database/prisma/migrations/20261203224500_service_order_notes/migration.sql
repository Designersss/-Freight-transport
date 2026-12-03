BEGIN;

CREATE TABLE service_order_notes (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL,
  author_user_id TEXT NOT NULL,
  request_id UUID NOT NULL,
  body VARCHAR(2000) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT service_order_notes_order_fkey FOREIGN KEY (order_id)
    REFERENCES service_orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_notes_author_fkey FOREIGN KEY (author_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_notes_body_check CHECK (
    body ~ '[^[:space:]]'
    AND replace(replace(body, chr(10), ''), chr(9), '') !~ '[[:cntrl:]]'
    AND isfinite(created_at)
  )
);

CREATE UNIQUE INDEX service_order_notes_request_uidx
  ON service_order_notes(order_id, author_user_id, request_id);
CREATE INDEX service_order_notes_page_idx
  ON service_order_notes(order_id, author_user_id, created_at, id);
CREATE INDEX service_order_notes_author_idx
  ON service_order_notes(author_user_id);

COMMIT;
