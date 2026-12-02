BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE equipment_occupancy_kind AS ENUM ('BOOKING', 'UNAVAILABILITY');

CREATE TABLE equipment_occupancies (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  equipment_id UUID NOT NULL,
  kind equipment_occupancy_kind NOT NULL,
  start_at TIMESTAMPTZ(6) NOT NULL,
  end_at TIMESTAMPTZ(6) NOT NULL,
  time_zone VARCHAR(100) NOT NULL,
  reason VARCHAR(200),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ(6),
  CONSTRAINT equipment_occupancies_equipment_fkey FOREIGN KEY (company_id, equipment_id)
    REFERENCES company_equipment(company_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_occupancies_interval_check CHECK (
    isfinite(start_at) AND isfinite(end_at) AND start_at < end_at
  ),
  CONSTRAINT equipment_occupancies_timezone_check CHECK (time_zone ~ '[^[:space:]]'),
  CONSTRAINT equipment_occupancies_reason_check CHECK (
    reason IS NULL OR (kind = 'UNAVAILABILITY' AND reason ~ '[^[:space:]]')
  ),
  CONSTRAINT equipment_occupancies_release_check CHECK (
    released_at IS NULL OR (isfinite(released_at) AND released_at >= created_at)
  ),
  CONSTRAINT equipment_occupancies_no_overlap EXCLUDE USING gist (
    equipment_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (released_at IS NULL)
);

CREATE INDEX equipment_occupancies_company_resource_start_idx
  ON equipment_occupancies(company_id, equipment_id, start_at);

CREATE TABLE driver_bookings (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  driver_user_id TEXT NOT NULL,
  start_at TIMESTAMPTZ(6) NOT NULL,
  end_at TIMESTAMPTZ(6) NOT NULL,
  time_zone VARCHAR(100) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  released_at TIMESTAMPTZ(6),
  CONSTRAINT driver_bookings_membership_fkey FOREIGN KEY (company_id, driver_user_id)
    REFERENCES company_drivers(company_id, driver_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT driver_bookings_interval_check CHECK (
    isfinite(start_at) AND isfinite(end_at) AND start_at < end_at
  ),
  CONSTRAINT driver_bookings_timezone_check CHECK (time_zone ~ '[^[:space:]]'),
  CONSTRAINT driver_bookings_release_check CHECK (
    released_at IS NULL OR (isfinite(released_at) AND released_at >= created_at)
  ),
  -- Deliberately omit company_id: the same driver is one global resource.
  CONSTRAINT driver_bookings_no_overlap EXCLUDE USING gist (
    driver_user_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (released_at IS NULL)
);

CREATE INDEX driver_bookings_company_resource_start_idx
  ON driver_bookings(company_id, driver_user_id, start_at);
CREATE INDEX driver_bookings_resource_start_idx
  ON driver_bookings(driver_user_id, start_at);

COMMIT;
