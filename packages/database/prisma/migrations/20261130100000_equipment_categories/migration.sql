BEGIN;

CREATE TABLE equipment_categories (
  id UUID PRIMARY KEY,
  name_ru VARCHAR(120) NOT NULL,
  name_en VARCHAR(120) NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT equipment_categories_name_ru_check CHECK (
    name_ru <> '' AND name_ru = btrim(name_ru) AND name_ru !~ '[[:cntrl:]]'
  ),
  CONSTRAINT equipment_categories_name_en_check CHECK (
    name_en <> '' AND name_en = btrim(name_en) AND name_en !~ '[[:cntrl:]]'
  )
);

-- Expression indexes enforce uniqueness regardless of case, including inactive rows.
CREATE UNIQUE INDEX equipment_categories_name_ru_uidx ON equipment_categories(lower(name_ru));
CREATE UNIQUE INDEX equipment_categories_name_en_uidx ON equipment_categories(lower(name_en));

COMMIT;
