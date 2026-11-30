BEGIN;

CREATE TYPE company_status AS ENUM ('ACTIVE', 'BLOCKED');

CREATE TABLE companies (
  id UUID PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  name VARCHAR(200) NOT NULL,
  status company_status NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT companies_name_check CHECK (btrim(name) <> ''),
  CONSTRAINT companies_owner_user_fkey FOREIGN KEY (owner_user_id)
    REFERENCES user_profiles(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE UNIQUE INDEX companies_owner_user_uidx ON companies(owner_user_id);
CREATE INDEX companies_status_name_idx ON companies(status, name, id);

CREATE TABLE company_regions (
  company_id UUID NOT NULL,
  region_id UUID NOT NULL,
  CONSTRAINT company_regions_pkey PRIMARY KEY (company_id, region_id),
  CONSTRAINT company_regions_company_fkey FOREIGN KEY (company_id)
    REFERENCES companies(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT company_regions_region_fkey FOREIGN KEY (region_id)
    REFERENCES regions(id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE INDEX company_regions_region_idx ON company_regions(region_id, company_id);

-- Preserve existing names and identities, including deactivated owners.
-- No regions can be inferred from a company name.
LOCK TABLE user_profiles IN SHARE ROW EXCLUSIVE MODE;
INSERT INTO companies (id, owner_user_id, name)
SELECT gen_random_uuid(), user_id, company_name
FROM user_profiles
WHERE role = 'COMPANY_OWNER';

COMMIT;
