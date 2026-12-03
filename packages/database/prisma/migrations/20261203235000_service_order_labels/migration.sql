BEGIN;

CREATE UNIQUE INDEX service_orders_id_author_uidx
  ON service_orders(id, author_user_id);

CREATE TABLE service_order_labels (
  id UUID PRIMARY KEY,
  author_user_id TEXT NOT NULL,
  name VARCHAR(48) NOT NULL,
  color VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  CONSTRAINT service_order_labels_author_fkey FOREIGN KEY (author_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_labels_name_check CHECK (
    name = btrim(name) AND name ~ '[^[:space:]]'
    AND name !~ '[[:cntrl:]]' AND isfinite(created_at)
  ),
  CONSTRAINT service_order_labels_color_check CHECK (
    color IN ('GRAY', 'RED', 'AMBER', 'GREEN', 'BLUE', 'PURPLE')
  )
);

CREATE UNIQUE INDEX service_order_labels_id_author_uidx
  ON service_order_labels(id, author_user_id);
CREATE UNIQUE INDEX service_order_labels_author_name_uidx
  ON service_order_labels(author_user_id, name);

CREATE TABLE service_order_label_links (
  order_id UUID NOT NULL,
  label_id UUID NOT NULL,
  author_user_id TEXT NOT NULL,
  CONSTRAINT service_order_label_links_pkey PRIMARY KEY (order_id, label_id),
  CONSTRAINT service_order_label_links_order_fkey FOREIGN KEY (order_id, author_user_id)
    REFERENCES service_orders(id, author_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_label_links_label_fkey FOREIGN KEY (label_id, author_user_id)
    REFERENCES service_order_labels(id, author_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX service_order_label_links_filter_idx
  ON service_order_label_links(label_id, author_user_id, order_id);

COMMIT;
