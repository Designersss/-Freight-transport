BEGIN;

CREATE TABLE gar_imports (
  release_date DATE PRIMARY KEY,
  archive_sha256 TEXT NOT NULL CHECK (archive_sha256 ~ '^[0-9a-f]{64}$'),
  payload_sha256 TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  region_count INTEGER NOT NULL CHECK (region_count > 0),
  locality_count INTEGER NOT NULL CHECK (locality_count > 0),
  imported_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

COMMIT;
