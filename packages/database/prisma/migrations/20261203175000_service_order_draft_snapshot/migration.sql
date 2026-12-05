BEGIN;

ALTER TABLE service_orders ADD COLUMN draft_payload JSONB;

ALTER TABLE service_orders ADD CONSTRAINT service_orders_draft_payload_check CHECK (
  draft_payload IS NULL OR (
    status = 'DRAFT'
    AND jsonb_typeof(draft_payload) = 'object'
    AND draft_payload->'version' = '1'::jsonb
    AND jsonb_typeof(draft_payload->'lines') = 'array'
    AND octet_length(draft_payload::text) <= 65536
    AND contact_name IS NULL AND contact_phone IS NULL AND contact_comment IS NULL
    AND (
      source = 'COMPANY'
      OR (
        draft_payload->>'contactName' = ''
        AND draft_payload->>'contactPhone' = ''
        AND draft_payload->>'contactComment' = ''
      )
    )
  ) IS TRUE
);

COMMIT;
