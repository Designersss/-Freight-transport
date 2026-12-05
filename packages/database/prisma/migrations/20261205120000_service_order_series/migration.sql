BEGIN;

CREATE TYPE order_series_frequency AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE order_series_state AS ENUM ('ACTIVE', 'PAUSED', 'STOPPED', 'FINISHED');
CREATE TYPE order_occurrence_state AS ENUM ('CREATED', 'MISSED', 'ATTENTION');

CREATE TABLE service_order_series (
  id UUID PRIMARY KEY,
  author_user_id TEXT NOT NULL,
  source order_source NOT NULL,
  company_id UUID,
  template_id UUID NOT NULL,
  template_revision INTEGER NOT NULL,
  name VARCHAR(100) NOT NULL,
  snapshot JSONB NOT NULL,
  anchor_date DATE NOT NULL,
  time_zone VARCHAR(100) NOT NULL,
  frequency order_series_frequency NOT NULL,
  weekdays INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  month_day INTEGER,
  start_date DATE NOT NULL,
  end_date DATE,
  lead_days INTEGER NOT NULL DEFAULT 1,
  state order_series_state NOT NULL DEFAULT 'ACTIVE',
  next_date DATE,
  next_check_at TIMESTAMPTZ(6),
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT service_order_series_author_fkey FOREIGN KEY (author_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_series_company_fkey FOREIGN KEY (company_id, author_user_id)
    REFERENCES companies(id, owner_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_series_template_fkey FOREIGN KEY (template_id, author_user_id, source)
    REFERENCES service_order_templates(id, author_user_id, source) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_series_source_check CHECK (
    (source = 'COMPANY' AND company_id IS NOT NULL) OR
    (source = 'MARKETPLACE' AND company_id IS NULL)
  ),
  CONSTRAINT service_order_series_name_check CHECK (name ~ '[^[:space:]]' AND name !~ '[[:cntrl:]]'),
  CONSTRAINT service_order_series_revision_check CHECK (revision >= 0 AND template_revision >= 0),
  CONSTRAINT service_order_series_snapshot_check CHECK ((
    jsonb_typeof(snapshot) = 'object' AND snapshot->'version' = '1'::jsonb
    AND jsonb_typeof(snapshot->'lines') = 'array'
    AND jsonb_array_length(snapshot->'lines') BETWEEN 1 AND 50
    AND octet_length(snapshot::text) <= 65536
    AND (source = 'COMPANY' OR (snapshot->>'contactName' = '' AND snapshot->>'contactPhone' = '' AND snapshot->>'contactComment' = ''))
  ) IS TRUE),
  CONSTRAINT service_order_series_selector_check CHECK ((
    cardinality(weekdays) <= 7 AND array_position(weekdays, NULL) IS NULL
    AND weekdays <@ ARRAY[1,2,3,4,5,6,7]
    AND weekdays = array_remove(ARRAY[CASE WHEN 1 = ANY(weekdays) THEN 1 END, CASE WHEN 2 = ANY(weekdays) THEN 2 END, CASE WHEN 3 = ANY(weekdays) THEN 3 END, CASE WHEN 4 = ANY(weekdays) THEN 4 END, CASE WHEN 5 = ANY(weekdays) THEN 5 END, CASE WHEN 6 = ANY(weekdays) THEN 6 END, CASE WHEN 7 = ANY(weekdays) THEN 7 END], NULL)
    AND ((frequency = 'DAILY' AND cardinality(weekdays) = 0 AND month_day IS NULL)
      OR (frequency = 'WEEKLY' AND cardinality(weekdays) BETWEEN 1 AND 7 AND month_day IS NULL)
      OR (frequency = 'MONTHLY' AND cardinality(weekdays) = 0 AND month_day BETWEEN 1 AND 31))
  ) IS TRUE),
  CONSTRAINT service_order_series_dates_check CHECK (
    anchor_date BETWEEN DATE '1000-01-01' AND DATE '9999-12-31'
    AND start_date BETWEEN anchor_date AND DATE '9999-12-31'
    AND (end_date IS NULL OR end_date BETWEEN start_date AND DATE '9999-12-31')
    AND (next_date IS NULL OR (next_date >= start_date AND next_date <= DATE '9999-12-31' AND (end_date IS NULL OR next_date <= end_date)))
    AND lead_days BETWEEN 0 AND 30 AND time_zone ~ '^[A-Za-z][A-Za-z0-9_+/-]*$'
  ),
  CONSTRAINT service_order_series_state_check CHECK (
    (state = 'ACTIVE' AND next_date IS NOT NULL AND next_check_at IS NOT NULL AND isfinite(next_check_at))
    OR (state = 'PAUSED' AND next_date IS NOT NULL AND next_check_at IS NULL)
    OR (state IN ('STOPPED', 'FINISHED') AND next_date IS NULL AND next_check_at IS NULL)
  )
);
CREATE UNIQUE INDEX service_order_series_scope_uidx ON service_order_series(id, author_user_id, source);
CREATE INDEX service_order_series_page_idx ON service_order_series(author_user_id, source, created_at, id);
CREATE INDEX service_order_series_due_idx ON service_order_series(state, next_check_at, id);

CREATE TABLE service_order_occurrences (
  id UUID PRIMARY KEY,
  series_id UUID NOT NULL,
  author_user_id TEXT NOT NULL,
  source order_source NOT NULL,
  occurrence_date DATE NOT NULL,
  series_revision INTEGER NOT NULL,
  state order_occurrence_state NOT NULL,
  reason VARCHAR(32),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT service_order_occurrences_series_fkey FOREIGN KEY (series_id, author_user_id, source)
    REFERENCES service_order_series(id, author_user_id, source) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT service_order_occurrences_date_check CHECK (occurrence_date BETWEEN DATE '1000-01-01' AND DATE '9999-12-31' AND series_revision >= 0),
  CONSTRAINT service_order_occurrences_state_check CHECK ((
    (state = 'CREATED' AND reason IS NULL) OR (state = 'MISSED' AND reason = 'START_PASSED')
    OR (state = 'ATTENTION' AND reason IN ('INVALID_PERIOD', 'AMBIGUOUS', 'NONEXISTENT'))
  ) IS TRUE)
);
CREATE UNIQUE INDEX service_order_occurrences_date_uidx ON service_order_occurrences(series_id, occurrence_date);
CREATE UNIQUE INDEX service_order_occurrences_scope_uidx ON service_order_occurrences(id, author_user_id, source);

ALTER TABLE service_orders ADD COLUMN occurrence_id UUID,
  ADD CONSTRAINT service_orders_occurrence_fkey FOREIGN KEY (occurrence_id, author_user_id, source)
    REFERENCES service_order_occurrences(id, author_user_id, source) ON DELETE NO ACTION ON UPDATE NO ACTION,
  ADD CONSTRAINT service_orders_occurrence_check CHECK (occurrence_id IS NULL OR (duplicate_source_id IS NULL AND template_id IS NULL));
CREATE UNIQUE INDEX service_orders_occurrence_uidx ON service_orders(occurrence_id);

COMMIT;
