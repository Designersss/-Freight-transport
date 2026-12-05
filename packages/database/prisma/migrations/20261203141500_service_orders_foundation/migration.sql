BEGIN;

CREATE TYPE order_source AS ENUM ('MARKETPLACE', 'COMPANY');
CREATE TYPE order_status AS ENUM ('DRAFT', 'SUBMITTED');
CREATE TYPE order_tariff_unit AS ENUM ('HOUR', 'SHIFT', 'DAY', 'TRIP', 'FIXED');

CREATE UNIQUE INDEX companies_id_owner_uidx ON companies(id, owner_user_id);

CREATE TABLE service_orders (
  id UUID PRIMARY KEY,
  source order_source NOT NULL,
  status order_status NOT NULL DEFAULT 'DRAFT',
  author_user_id TEXT NOT NULL,
  company_id UUID,
  region_id UUID,
  address VARCHAR(500),
  shared_schedule BOOLEAN NOT NULL DEFAULT true,
  contact_name VARCHAR(200),
  contact_phone VARCHAR(40),
  contact_comment VARCHAR(1000),
  revision INTEGER NOT NULL DEFAULT 0,
  planned_total_rub NUMERIC(24, 2),
  submitted_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT service_orders_author_fkey FOREIGN KEY (author_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_orders_company_owner_fkey FOREIGN KEY (company_id, author_user_id)
    REFERENCES companies(id, owner_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_orders_region_fkey FOREIGN KEY (region_id)
    REFERENCES regions(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_orders_source_check CHECK (
    (source = 'COMPANY' AND company_id IS NOT NULL)
    OR (source = 'MARKETPLACE' AND company_id IS NULL
      AND contact_name IS NULL AND contact_phone IS NULL AND contact_comment IS NULL)
  ),
  CONSTRAINT service_orders_revision_check CHECK (revision >= 0),
  CONSTRAINT service_orders_state_check CHECK (
    (status = 'DRAFT' AND submitted_at IS NULL AND planned_total_rub IS NULL)
    OR (status = 'SUBMITTED' AND submitted_at IS NOT NULL
      AND isfinite(submitted_at) AND submitted_at >= created_at
      AND region_id IS NOT NULL AND address IS NOT NULL
      AND planned_total_rub IS NOT NULL)
  ),
  CONSTRAINT service_orders_metadata_check CHECK (
    (address IS NULL OR (address ~ '[^[:space:]]' AND address !~ '[[:cntrl:]]'))
    AND (contact_name IS NULL OR (contact_name ~ '[^[:space:]]' AND contact_name !~ '[[:cntrl:]]'))
    AND (contact_phone IS NULL OR (contact_phone ~ '[^[:space:]]' AND contact_phone !~ '[[:cntrl:]]'))
    AND (contact_comment IS NULL OR contact_comment ~ '[^[:space:]]')
  ),
  CONSTRAINT service_orders_amount_check CHECK (
    planned_total_rub IS NULL OR (planned_total_rub >= 0 AND planned_total_rub <> 'NaN'::numeric)
  )
);

CREATE INDEX service_orders_author_status_idx
  ON service_orders(author_user_id, status, created_at, id);
CREATE INDEX service_orders_company_status_idx
  ON service_orders(company_id, status, created_at, id);
CREATE INDEX service_orders_marketplace_idx
  ON service_orders(source, status, region_id, created_at, id);

CREATE TABLE service_order_lines (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL,
  position INTEGER NOT NULL,
  category_id UUID NOT NULL,
  quantity INTEGER NOT NULL,
  start_at TIMESTAMPTZ(6) NOT NULL,
  end_at TIMESTAMPTZ(6) NOT NULL,
  time_zone VARCHAR(100) NOT NULL,
  unit order_tariff_unit NOT NULL,
  rate_rub NUMERIC(12, 2) NOT NULL,
  minimum_minutes INTEGER,
  shift_minutes INTEGER,
  trips_per_unit INTEGER,
  delivery_rub NUMERIC(12, 2) NOT NULL DEFAULT 0,
  idle_hourly_rub NUMERIC(12, 2),
  overtime_hourly_rub NUMERIC(12, 2),
  planned_total_rub NUMERIC(24, 2) NOT NULL,
  CONSTRAINT service_order_lines_order_fkey FOREIGN KEY (order_id)
    REFERENCES service_orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_lines_category_fkey FOREIGN KEY (category_id)
    REFERENCES equipment_categories(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_lines_quantity_check CHECK (
    position BETWEEN 0 AND 49 AND quantity BETWEEN 1 AND 1000
  ),
  CONSTRAINT service_order_lines_interval_check CHECK (
    isfinite(start_at) AND isfinite(end_at) AND end_at > start_at
    AND end_at - start_at <= interval '8784 hours'
    AND time_zone ~ '^[A-Za-z][A-Za-z0-9_+/-]*$'
  ),
  CONSTRAINT service_order_lines_tariff_check CHECK (
    (unit IN ('HOUR', 'DAY') AND minimum_minutes IS NOT NULL
      AND minimum_minutes BETWEEN 0 AND 527040
      AND shift_minutes IS NULL AND trips_per_unit IS NULL)
    OR (unit = 'SHIFT' AND minimum_minutes IS NOT NULL
      AND minimum_minutes BETWEEN 0 AND 527040
      AND shift_minutes IS NOT NULL AND shift_minutes BETWEEN 1 AND 1440
      AND trips_per_unit IS NULL)
    OR (unit = 'TRIP' AND trips_per_unit IS NOT NULL
      AND trips_per_unit BETWEEN 1 AND 100000
      AND minimum_minutes IS NULL AND shift_minutes IS NULL)
    OR (unit = 'FIXED' AND minimum_minutes IS NULL
      AND shift_minutes IS NULL AND trips_per_unit IS NULL)
  ),
  CONSTRAINT service_order_lines_amount_check CHECK (
    rate_rub >= 0 AND rate_rub <> 'NaN'::numeric
    AND delivery_rub >= 0 AND delivery_rub <> 'NaN'::numeric
    AND planned_total_rub >= 0 AND planned_total_rub <> 'NaN'::numeric
    AND (idle_hourly_rub IS NULL OR (idle_hourly_rub >= 0 AND idle_hourly_rub <> 'NaN'::numeric))
    AND (overtime_hourly_rub IS NULL OR (overtime_hourly_rub >= 0 AND overtime_hourly_rub <> 'NaN'::numeric))
  )
);

CREATE UNIQUE INDEX service_order_lines_position_uidx
  ON service_order_lines(order_id, position);
CREATE INDEX service_order_lines_category_idx ON service_order_lines(category_id);

COMMIT;
