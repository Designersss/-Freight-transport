BEGIN;

CREATE TABLE company_drivers (
  company_id UUID NOT NULL,
  driver_user_id TEXT NOT NULL,
  joined_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ(6),
  CONSTRAINT company_drivers_pkey PRIMARY KEY (company_id, driver_user_id),
  CONSTRAINT company_drivers_company_fkey FOREIGN KEY (company_id)
    REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_drivers_driver_fkey FOREIGN KEY (driver_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_drivers_dates_check CHECK (ended_at IS NULL OR ended_at >= joined_at)
);

CREATE INDEX company_drivers_driver_idx ON company_drivers(driver_user_id, company_id);

CREATE TYPE equipment_status AS ENUM ('ACTIVE', 'MAINTENANCE', 'ARCHIVED');

CREATE TABLE company_equipment (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  category_id UUID NOT NULL,
  brand VARCHAR(120) NOT NULL,
  model VARCHAR(120) NOT NULL,
  registration_number VARCHAR(40),
  status equipment_status NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT company_equipment_company_fkey FOREIGN KEY (company_id)
    REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_equipment_category_fkey FOREIGN KEY (category_id)
    REFERENCES equipment_categories(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_equipment_brand_check CHECK (btrim(brand) <> ''),
  CONSTRAINT company_equipment_model_check CHECK (btrim(model) <> ''),
  CONSTRAINT company_equipment_number_check CHECK (registration_number IS NULL OR btrim(registration_number) <> '')
);

CREATE UNIQUE INDEX company_equipment_company_id_uidx ON company_equipment(company_id, id);
CREATE INDEX company_equipment_status_category_idx ON company_equipment(company_id, status, category_id);
CREATE INDEX company_equipment_category_idx ON company_equipment(category_id);

CREATE TABLE equipment_drivers (
  company_id UUID NOT NULL,
  driver_user_id TEXT NOT NULL,
  equipment_id UUID NOT NULL,
  assigned_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ(6),
  CONSTRAINT equipment_drivers_pkey PRIMARY KEY (company_id, driver_user_id, equipment_id),
  CONSTRAINT equipment_drivers_membership_fkey FOREIGN KEY (company_id, driver_user_id)
    REFERENCES company_drivers(company_id, driver_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_drivers_equipment_fkey FOREIGN KEY (company_id, equipment_id)
    REFERENCES company_equipment(company_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_drivers_dates_check CHECK (ended_at IS NULL OR ended_at >= assigned_at)
);

CREATE INDEX equipment_drivers_equipment_idx ON equipment_drivers(company_id, equipment_id);

COMMIT;
