BEGIN;

CREATE TYPE maintenance_kind AS ENUM ('SERVICE', 'REPAIR');
CREATE TYPE maintenance_status AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

CREATE TABLE equipment_maintenance (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  equipment_id UUID NOT NULL,
  kind maintenance_kind NOT NULL,
  status maintenance_status NOT NULL DEFAULT 'PLANNED',
  revision INTEGER NOT NULL DEFAULT 0,
  title VARCHAR(200) NOT NULL,
  description VARCHAR(2000),
  actual_start_at TIMESTAMPTZ(6),
  actual_end_at TIMESTAMPTZ(6),
  time_zone VARCHAR(100) NOT NULL,
  cancelled_at TIMESTAMPTZ(6),
  cancellation_reason VARCHAR(200),
  cost_rub NUMERIC(12, 2),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT equipment_maintenance_equipment_fkey FOREIGN KEY (company_id, equipment_id)
    REFERENCES company_equipment(company_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_maintenance_revision_check CHECK (revision >= 0),
  CONSTRAINT equipment_maintenance_title_check CHECK (title ~ '[^[:space:]]'),
  CONSTRAINT equipment_maintenance_timezone_check CHECK (time_zone ~ '[^[:space:]]'),
  CONSTRAINT equipment_maintenance_amount_check CHECK (
    cost_rub IS NULL OR (cost_rub >= 0 AND cost_rub <> 'NaN'::numeric)
  ),
  CONSTRAINT equipment_maintenance_actual_check CHECK (
    (actual_start_at IS NULL OR isfinite(actual_start_at))
    AND (actual_end_at IS NULL OR (
      isfinite(actual_end_at) AND actual_start_at IS NOT NULL AND actual_end_at >= actual_start_at
    ))
    AND (cancelled_at IS NULL OR (
      isfinite(cancelled_at) AND cancelled_at >= created_at
      AND (actual_start_at IS NULL OR cancelled_at >= actual_start_at)
      AND (actual_end_at IS NULL OR cancelled_at >= actual_end_at)
    ))
  ),
  CONSTRAINT equipment_maintenance_state_check CHECK (
    (status = 'PLANNED' AND actual_start_at IS NULL AND actual_end_at IS NULL
      AND cancelled_at IS NULL AND cancellation_reason IS NULL)
    OR (status = 'IN_PROGRESS' AND actual_start_at IS NOT NULL AND actual_end_at IS NULL
      AND cancelled_at IS NULL AND cancellation_reason IS NULL)
    OR (status = 'COMPLETED' AND actual_start_at IS NOT NULL AND actual_end_at IS NOT NULL
      AND cancelled_at IS NULL AND cancellation_reason IS NULL)
    OR (status = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancellation_reason IS NOT NULL
      AND cancellation_reason ~ '[^[:space:]]'
      AND ((actual_start_at IS NULL AND actual_end_at IS NULL)
        OR (actual_start_at IS NOT NULL AND actual_end_at IS NOT NULL)))
  )
);

CREATE UNIQUE INDEX equipment_maintenance_company_resource_uidx
  ON equipment_maintenance(company_id, equipment_id, id);
CREATE INDEX equipment_maintenance_resource_status_idx
  ON equipment_maintenance(company_id, equipment_id, status, created_at);

-- Reuse the existing exclusion constraint for all planned maintenance.
-- A maintenance record may have only one occupancy, and never a BOOKING.
ALTER TABLE equipment_occupancies ADD COLUMN maintenance_id UUID;
ALTER TABLE equipment_occupancies
  ADD CONSTRAINT equipment_occupancies_maintenance_fkey
    FOREIGN KEY (company_id, equipment_id, maintenance_id)
    REFERENCES equipment_maintenance(company_id, equipment_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT equipment_occupancies_maintenance_kind_check
    CHECK (maintenance_id IS NULL OR kind = 'UNAVAILABILITY');
CREATE UNIQUE INDEX equipment_occupancies_maintenance_uidx
  ON equipment_occupancies(maintenance_id);

CREATE TABLE equipment_meter_readings (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  equipment_id UUID NOT NULL,
  maintenance_id UUID,
  odometer_km NUMERIC(12, 2),
  engine_hours NUMERIC(12, 2),
  measured_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT equipment_meter_readings_equipment_fkey FOREIGN KEY (company_id, equipment_id)
    REFERENCES company_equipment(company_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_meter_readings_maintenance_fkey FOREIGN KEY (company_id, equipment_id, maintenance_id)
    REFERENCES equipment_maintenance(company_id, equipment_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_meter_readings_values_check CHECK (
    (odometer_km IS NOT NULL OR engine_hours IS NOT NULL)
    AND (odometer_km IS NULL OR (odometer_km >= 0 AND odometer_km <> 'NaN'::numeric))
    AND (engine_hours IS NULL OR (engine_hours >= 0 AND engine_hours <> 'NaN'::numeric))
    AND isfinite(measured_at) AND measured_at <= created_at
  )
);

CREATE UNIQUE INDEX equipment_meter_readings_maintenance_uidx
  ON equipment_meter_readings(maintenance_id);
CREATE INDEX equipment_meter_readings_resource_time_idx
  ON equipment_meter_readings(company_id, equipment_id, measured_at);

COMMIT;
