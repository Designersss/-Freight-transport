BEGIN;

CREATE TABLE driver_invitations (
  id UUID PRIMARY KEY,
  company_id UUID NOT NULL,
  token_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ(6) NOT NULL,
  revoked_at TIMESTAMPTZ(6),
  accepted_at TIMESTAMPTZ(6),
  accepted_by_user_id TEXT,
  CONSTRAINT driver_invitations_company_fkey FOREIGN KEY (company_id)
    REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT driver_invitations_membership_fkey FOREIGN KEY (company_id, accepted_by_user_id)
    REFERENCES company_drivers(company_id, driver_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT driver_invitations_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT driver_invitations_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT driver_invitations_state_check CHECK (
    (accepted_at IS NULL) = (accepted_by_user_id IS NULL)
    AND (revoked_at IS NULL OR (accepted_at IS NULL AND revoked_at >= created_at))
    AND (accepted_at IS NULL OR (accepted_at >= created_at AND accepted_at < expires_at))
  )
);

CREATE UNIQUE INDEX driver_invitations_token_uidx ON driver_invitations(token_hash);
CREATE INDEX driver_invitations_company_created_idx ON driver_invitations(company_id, created_at);

CREATE TABLE driver_category_rates (
  company_id UUID NOT NULL,
  driver_user_id TEXT NOT NULL,
  category_id UUID NOT NULL,
  hourly_rate NUMERIC(12, 2) NOT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT driver_category_rates_pkey PRIMARY KEY (company_id, driver_user_id, category_id),
  CONSTRAINT driver_category_rates_membership_fkey FOREIGN KEY (company_id, driver_user_id)
    REFERENCES company_drivers(company_id, driver_user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT driver_category_rates_category_fkey FOREIGN KEY (category_id)
    REFERENCES equipment_categories(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT driver_category_rates_amount_check CHECK (hourly_rate > 0 AND hourly_rate < 10000000000)
);

CREATE INDEX driver_category_rates_category_idx ON driver_category_rates(category_id);

COMMIT;
