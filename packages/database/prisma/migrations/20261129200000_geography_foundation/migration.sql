BEGIN;

CREATE TABLE regions (
  id UUID PRIMARY KEY,
  country_code CHAR(2) NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT regions_country_code_check CHECK (country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT regions_source_check CHECK (source <> '' AND source = btrim(source)),
  CONSTRAINT regions_source_id_check CHECK (source_id <> '' AND source_id = btrim(source_id)),
  CONSTRAINT regions_name_check CHECK (name <> '' AND name = btrim(name))
);

CREATE UNIQUE INDEX regions_source_uidx ON regions(source, source_id);
CREATE INDEX regions_country_active_name_idx ON regions(country_code, active, name);

CREATE TABLE localities (
  id UUID PRIMARY KEY,
  region_id UUID NOT NULL,
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT localities_region_fkey FOREIGN KEY (region_id) REFERENCES regions(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT localities_source_check CHECK (source <> '' AND source = btrim(source)),
  CONSTRAINT localities_source_id_check CHECK (source_id <> '' AND source_id = btrim(source_id)),
  CONSTRAINT localities_name_check CHECK (name <> '' AND name = btrim(name))
);

CREATE UNIQUE INDEX localities_source_uidx ON localities(source, source_id);
CREATE INDEX localities_region_active_name_idx ON localities(region_id, active, name);

COMMIT;
