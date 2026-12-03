BEGIN;

CREATE TYPE company_document_kind AS ENUM ('DOCUMENT', 'PHOTO', 'RECEIPT');

CREATE TABLE company_documents (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  equipment_id UUID,
  driver_user_id TEXT,
  maintenance_id UUID,
  kind company_document_kind NOT NULL,
  title VARCHAR(200) NOT NULL,
  document_number VARCHAR(120),
  issued_on DATE,
  expires_on DATE,
  time_zone VARCHAR(100) NOT NULL,
  storage_key VARCHAR(100) NOT NULL,
  content_type VARCHAR(50) NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  ready_at TIMESTAMPTZ(6),
  archived_at TIMESTAMPTZ(6),
  CONSTRAINT company_documents_equipment_fkey FOREIGN KEY (company_id, equipment_id)
    REFERENCES company_equipment(company_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_documents_membership_fkey FOREIGN KEY (company_id, driver_user_id)
    REFERENCES company_drivers(company_id, driver_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_documents_maintenance_fkey FOREIGN KEY (company_id, equipment_id, maintenance_id)
    REFERENCES equipment_maintenance(company_id, equipment_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_documents_subject_check CHECK (
    (equipment_id IS NOT NULL AND driver_user_id IS NULL)
    OR (equipment_id IS NULL AND driver_user_id IS NOT NULL AND maintenance_id IS NULL)
  ),
  CONSTRAINT company_documents_metadata_check CHECK (
    title ~ '[^[:space:]]' AND title !~ '[[:cntrl:]]'
    AND time_zone ~ '[^[:space:]]'
    AND (
      (kind = 'DOCUMENT' AND maintenance_id IS NULL
       AND document_number IS NOT NULL AND document_number ~ '[^[:space:]]'
       AND document_number !~ '[[:cntrl:]]'
       AND issued_on IS NOT NULL AND isfinite(issued_on)
       AND (expires_on IS NULL OR (isfinite(expires_on) AND expires_on >= issued_on)))
      OR
      (kind = 'PHOTO' AND equipment_id IS NOT NULL
       AND document_number IS NULL AND issued_on IS NULL AND expires_on IS NULL)
      OR
      (kind = 'RECEIPT' AND maintenance_id IS NOT NULL
       AND document_number IS NULL AND issued_on IS NULL AND expires_on IS NULL)
    )
  ),
  CONSTRAINT company_documents_file_check CHECK (
    storage_key ~ '^files/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND content_type IN ('application/pdf', 'image/jpeg', 'image/png')
    AND (kind <> 'PHOTO' OR content_type IN ('image/jpeg', 'image/png'))
    AND byte_size BETWEEN 1 AND 10485760
  ),
  CONSTRAINT company_documents_state_check CHECK (
    isfinite(created_at)
    AND (ready_at IS NULL OR (isfinite(ready_at) AND ready_at >= created_at))
    AND (archived_at IS NULL OR
      (ready_at IS NOT NULL AND isfinite(archived_at) AND archived_at >= ready_at))
  )
);

CREATE UNIQUE INDEX company_documents_storage_key_uidx
  ON company_documents(storage_key);
CREATE INDEX company_documents_equipment_idx
  ON company_documents(company_id, equipment_id, maintenance_id, created_at);
CREATE INDEX company_documents_membership_idx
  ON company_documents(company_id, driver_user_id, created_at);
CREATE INDEX company_documents_pending_idx
  ON company_documents(ready_at, created_at, id);
CREATE INDEX company_documents_expiry_idx
  ON company_documents(archived_at, expires_on, id);

COMMIT;
