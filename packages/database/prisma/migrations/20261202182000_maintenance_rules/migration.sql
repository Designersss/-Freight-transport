BEGIN;

CREATE TYPE maintenance_rule_unit AS ENUM ('DAYS', 'MONTHS', 'ODOMETER', 'ENGINE_HOURS');

CREATE TABLE equipment_maintenance_rules (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  equipment_id UUID NOT NULL,
  title VARCHAR(200) NOT NULL,
  unit maintenance_rule_unit NOT NULL,
  interval NUMERIC(12, 2) NOT NULL,
  warning NUMERIC(12, 2) NOT NULL,
  due_date DATE,
  due_value NUMERIC(12, 2),
  time_zone VARCHAR(100) NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  cycle INTEGER NOT NULL DEFAULT 0,
  last_maintenance_id UUID,
  warned_at TIMESTAMPTZ(6),
  notified_due_at TIMESTAMPTZ(6),
  archived_at TIMESTAMPTZ(6),
  next_check_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT equipment_maintenance_rules_equipment_fkey FOREIGN KEY (company_id, equipment_id)
    REFERENCES company_equipment(company_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_maintenance_rules_last_work_fkey FOREIGN KEY (company_id, equipment_id, last_maintenance_id)
    REFERENCES equipment_maintenance(company_id, equipment_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT equipment_maintenance_rules_state_check CHECK (
    revision >= 0 AND cycle >= 0 AND (cycle = 0) = (last_maintenance_id IS NULL)
    AND title ~ '[^[:space:]]' AND time_zone ~ '[^[:space:]]'
    AND isfinite(next_check_at)
  ),
  CONSTRAINT equipment_maintenance_rules_threshold_check CHECK (
    interval > 0 AND interval <> 'NaN'::numeric
    AND warning >= 0 AND warning <> 'NaN'::numeric
    AND (
      (unit IN ('DAYS', 'MONTHS') AND due_date IS NOT NULL AND isfinite(due_date)
       AND due_value IS NULL AND interval = trunc(interval)
       AND interval <= CASE WHEN unit = 'MONTHS' THEN 120 ELSE 3650 END
       AND warning = trunc(warning) AND warning <= 3650)
      OR
      (unit IN ('ODOMETER', 'ENGINE_HOURS') AND due_date IS NULL
       AND due_value IS NOT NULL AND due_value >= 0 AND due_value <> 'NaN'::numeric)
    )
  )
);

CREATE INDEX equipment_maintenance_rules_resource_idx
  ON equipment_maintenance_rules(company_id, equipment_id, archived_at);
CREATE INDEX equipment_maintenance_rules_scan_idx
  ON equipment_maintenance_rules(archived_at, next_check_at, id);

COMMIT;
