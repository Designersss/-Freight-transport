BEGIN;

CREATE TABLE service_order_templates (
  id UUID PRIMARY KEY,
  author_user_id TEXT NOT NULL,
  source order_source NOT NULL,
  company_id UUID,
  name VARCHAR(100) NOT NULL,
  snapshot JSONB NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT service_order_templates_author_fkey FOREIGN KEY (author_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_templates_company_fkey FOREIGN KEY (company_id, author_user_id)
    REFERENCES companies(id, owner_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_templates_source_check CHECK (
    (source = 'COMPANY' AND company_id IS NOT NULL)
    OR (source = 'MARKETPLACE' AND company_id IS NULL)
  ),
  CONSTRAINT service_order_templates_name_check CHECK (
    name ~ '[^[:space:]]' AND name !~ '[[:cntrl:]]'
  ),
  CONSTRAINT service_order_templates_revision_check CHECK (revision >= 0),
  CONSTRAINT service_order_templates_snapshot_check CHECK ((
    jsonb_typeof(snapshot) = 'object'
    AND snapshot->'version' = '1'::jsonb
    AND jsonb_typeof(snapshot->'lines') = 'array'
    AND jsonb_array_length(snapshot->'lines') <= 50
    AND octet_length(snapshot::text) <= 65536
    AND (source = 'COMPANY' OR (
      snapshot->>'contactName' = '' AND snapshot->>'contactPhone' = ''
      AND snapshot->>'contactComment' = ''
    ))
  ) IS TRUE),
  CONSTRAINT service_order_templates_archive_check CHECK (
    archived_at IS NULL OR (isfinite(archived_at) AND archived_at >= created_at)
  )
);

CREATE UNIQUE INDEX service_order_templates_scope_uidx
  ON service_order_templates(id, author_user_id, source);
CREATE INDEX service_order_templates_page_idx
  ON service_order_templates(author_user_id, source, archived_at, created_at, id);

ALTER TABLE service_orders
  ADD COLUMN template_id UUID,
  ADD COLUMN template_revision INTEGER,
  ADD CONSTRAINT service_orders_template_fkey
    FOREIGN KEY (template_id, author_user_id, source)
    REFERENCES service_order_templates(id, author_user_id, source)
    ON DELETE NO ACTION ON UPDATE NO ACTION,
  ADD CONSTRAINT service_orders_template_check CHECK (
    (template_id IS NULL AND template_revision IS NULL)
    OR (template_id IS NOT NULL AND template_revision IS NOT NULL
      AND template_revision >= 0 AND duplicate_source_id IS NULL)
  );
CREATE INDEX service_orders_template_idx
  ON service_orders(template_id, author_user_id, source);

COMMIT;
